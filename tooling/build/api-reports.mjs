import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Extractor, ExtractorConfig, ExtractorMessageCategory } from '@microsoft/api-extractor';
import { PACKAGE_DEFINITIONS } from '../checks/packages.mjs';

const API_REPORT_EXTENSION = '.api.md';

/**
 * 增量缓存：Extractor 每个入口要建一遍 TypeScript program，全量约 30 秒。
 * 日常改动通常只让一两个包的 `dist` 变化，其余入口的输入（自身 dist + 工作区依赖闭包 +
 * package.json + 已提交报告）逐字节一致，重跑只会得到同样的结论。
 *
 * 指纹覆盖全部输入，任一文件变化都会失配；`update`（api:report）与 `--no-cache` 一律全量，
 * CI 是干净环境、没有缓存文件，行为与全量一致。
 */
const API_REPORT_CACHE_VERSION = 1;
const API_REPORT_CACHE_PATH = resolve('.base-screen/local/cache/api-reports.json');

/**
 * 每次 Extractor.invoke 都要独立建一遍 TypeScript program（实测约 2s），入口串行时 31 个入口就是 60 多秒。
 * 这些入口彼此独立，因此在 worker 线程池里并行执行。上限同时受核数与内存约束——每个 worker 都会加载
 * TypeScript 与 API Extractor，开太多会换来换页而不是吞吐。
 */
const MAX_EXTRACTION_WORKERS = 6;

function fail(code, detail) {
  throw new Error(`${code}: ${detail}`);
}

function resolveTypesTarget(target) {
  if (typeof target === 'string') {
    return target.endsWith('.d.ts') ? target : undefined;
  }
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    return undefined;
  }
  if (typeof target.types === 'string') {
    return target.types;
  }
  for (const value of Object.values(target)) {
    const resolved = resolveTypesTarget(value);
    if (resolved !== undefined) return resolved;
  }
  return undefined;
}

export function apiReportBaseName(directory, exportPath) {
  if (exportPath === '.') return directory;
  const subpath = exportPath.replace(/^\.\//, '').replaceAll('/', '-');
  return `${directory}--${subpath}`;
}

export function collectApiEntrypoints(directory, manifest) {
  const packageFolder = resolve('packages', directory);
  const entries = [];
  for (const [exportPath, target] of Object.entries(manifest.exports ?? {})) {
    const typesTarget = resolveTypesTarget(target);
    if (typesTarget === undefined) continue;
    entries.push({
      directory,
      entryPointFilePath: resolve(packageFolder, typesTarget),
      exportPath,
      packageFolder,
      packageName: manifest.name,
      reportBaseName: apiReportBaseName(directory, exportPath),
    });
  }
  return entries;
}

function readManifest(directory) {
  const packageJsonPath = resolve('packages', directory, 'package.json');
  return {
    manifest: JSON.parse(readFileSync(packageJsonPath, 'utf8')),
    packageJsonPath,
  };
}

function hashFileContent(file) {
  return createHash('sha1').update(readFileSync(file)).digest('hex');
}

function collectDeclarationFiles(
  directory,
  folder = resolve('packages', directory, 'dist'),
  out = [],
) {
  if (!existsSync(folder)) return out;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) collectDeclarationFiles(directory, full, out);
    else if (entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

/** 工作区依赖目录（只算本仓内的包）：依赖包的声明变了一样会让本包的 API 报告变化。 */
function workspaceDependencyDirectories(directory) {
  const { manifest } = readManifest(directory);
  const names = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  return Object.entries(PACKAGE_DEFINITIONS)
    .filter(([key, definition]) => key !== directory && names.has(definition.name))
    .map(([key]) => key);
}

function reportFolderFingerprint(directory) {
  const reportFolder = resolve('packages', directory, 'etc');
  if (!existsSync(reportFolder)) return 'absent';
  return readdirSync(reportFolder)
    .filter((name) => name.endsWith(API_REPORT_EXTENSION))
    .sort()
    .map((name) => `${name}:${hashFileContent(join(reportFolder, name))}`)
    .join('|');
}

/**
 * 逐包指纹：自身 dist 的全部 `.d.ts` + `package.json` + 已提交报告 + 工作区依赖闭包的指纹。
 * 依赖闭包递归展开，任一上游声明变化都会让下游失配。
 */
function createFingerprintResolver() {
  const memo = new Map();
  const visiting = new Set();
  const resolveFingerprint = (directory) => {
    const cached = memo.get(directory);
    if (cached !== undefined) return cached;
    if (visiting.has(directory)) return 'cycle';
    visiting.add(directory);
    const distRoot = resolve('packages', directory, 'dist');
    const parts = collectDeclarationFiles(directory)
      .map((file) => `${relative(distRoot, file).replaceAll('\\', '/')}:${hashFileContent(file)}`)
      .sort();
    parts.push(`package:${hashFileContent(resolve('packages', directory, 'package.json'))}`);
    parts.push(`report:${reportFolderFingerprint(directory)}`);
    for (const dependency of workspaceDependencyDirectories(directory)) {
      parts.push(`dep:${resolveFingerprint(dependency)}`);
    }
    visiting.delete(directory);
    const fingerprint = createHash('sha1').update(parts.join('\n')).digest('hex');
    memo.set(directory, fingerprint);
    return fingerprint;
  };
  return resolveFingerprint;
}

function readApiReportCache() {
  if (process.env.BASE_SCREEN_API_REPORT_NO_CACHE === '1') return undefined;
  if (!existsSync(API_REPORT_CACHE_PATH)) return undefined;
  try {
    const cache = JSON.parse(readFileSync(API_REPORT_CACHE_PATH, 'utf8'));
    const entries = cache?.entries;
    if (cache?.version !== API_REPORT_CACHE_VERSION) return undefined;
    if (entries === null || typeof entries !== 'object') return undefined;
    return entries;
  } catch {
    return undefined;
  }
}

function writeApiReportCache(entries) {
  const folder = resolve('.base-screen/local/cache');
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    API_REPORT_CACHE_PATH,
    `${JSON.stringify({ version: API_REPORT_CACHE_VERSION, entries }, null, 2)}\n`,
  );
}

function createExtractorConfig(entry, packageJsonPath, reportTempFolder) {
  return ExtractorConfig.prepare({
    configObject: {
      projectFolder: entry.packageFolder,
      mainEntryPointFilePath: entry.entryPointFilePath,
      compiler: {
        // 单包把内部实现内联后，自身也是被内联方的依赖来源：构建期指向 src，
        // 而 API 分析必须分析产物声明，因此这类包用 tsconfig.api.json 覆盖 paths。
        tsconfigFilePath: join(
          entry.packageFolder,
          existsSync(join(entry.packageFolder, 'tsconfig.api.json'))
            ? 'tsconfig.api.json'
            : 'tsconfig.build.json',
        ),
        // The regular package typecheck remains strict; Vue's peer types require newer TS than AE bundles.
        skipLibCheck: entry.directory === 'vue' || entry.exportPath === './vue',
      },
      apiReport: {
        enabled: true,
        includeForgottenExports: true,
        reportFileName: entry.reportBaseName,
        reportFolder: join(entry.packageFolder, 'etc'),
        reportTempFolder,
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      newlineKind: 'lf',
      messages: {
        compilerMessageReporting: {
          default: { logLevel: 'error' },
        },
        extractorMessageReporting: {
          default: { logLevel: 'warning' },
          'ae-forgotten-export': { logLevel: 'none' },
          'ae-missing-getter': { logLevel: 'none' },
          'ae-missing-release-tag': { logLevel: 'none' },
          'ae-setter-with-docs': { logLevel: 'none' },
          'ae-undocumented': { logLevel: 'none' },
        },
        tsdocMessageReporting: {
          default: { logLevel: 'none' },
        },
      },
    },
    configObjectFullPath: undefined,
    packageJsonFullPath: packageJsonPath,
  });
}

function reconcileReportFiles(directory, expectedFileNames, update) {
  const reportFolder = resolve('packages', directory, 'etc');
  if (!existsSync(reportFolder)) {
    if (!update) fail('API_REPORT_FOLDER_MISSING', directory);
    return;
  }
  const stale = readdirSync(reportFolder)
    .filter((fileName) => fileName.endsWith(API_REPORT_EXTENSION))
    .filter((fileName) => !expectedFileNames.has(fileName));
  if (stale.length === 0) return;
  if (!update) fail('API_REPORT_STALE', `${directory} -> ${stale.join(', ')}`);
  for (const fileName of stale) {
    rmSync(join(reportFolder, fileName));
  }
}

export function extractApiReport({ entry, packageJsonPath, reportTempFolder, update }) {
  const extractorConfig = createExtractorConfig(entry, packageJsonPath, reportTempFolder);
  const result = Extractor.invoke(extractorConfig, {
    localBuild: update,
    messageCallback: (message) => {
      if (message.category === ExtractorMessageCategory.Console) message.handled = true;
    },
    printApiReportDiff: !update,
    showVerboseMessages: false,
  });
  return {
    apiReportChanged: result.apiReportChanged === true,
    errorCount: result.errorCount,
    succeeded: result.succeeded,
  };
}

function runWorker(shard) {
  return new Promise((settle) => {
    const worker = new Worker(new URL('./api-report-worker.mjs', import.meta.url), {
      workerData: { shard },
    });
    const outcomes = new Map();
    const finish = () => {
      worker.terminate();
      settle(outcomes);
    };
    worker.on('message', (message) => {
      if (message?.done === true) return finish();
      outcomes.set(message.index, message.outcome);
    });
    worker.once('error', (error) => {
      for (const { index } of shard) {
        if (!outcomes.has(index)) {
          outcomes.set(index, {
            detail: error instanceof Error ? error.message : String(error),
            failed: true,
          });
        }
      }
      finish();
    });
  });
}

export async function verifyApiReports({ update = false } = {}) {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'base-screen-api-reports-'));
  try {
    const tasks = [];
    const packages = [];
    // 增量只看「输入是否逐字节相同」：命中即跳过 Extractor，但仍会走下面的报告文件对账。
    // 没有缓存文件时按空表处理（全量跑一遍并写回），而不是关掉缓存。
    const cacheDisabled = update || process.env.BASE_SCREEN_API_REPORT_NO_CACHE === '1';
    const cachedEntries = cacheDisabled ? undefined : (readApiReportCache() ?? {});
    const fingerprintOf = cachedEntries === undefined ? undefined : createFingerprintResolver();
    for (const directory of Object.keys(PACKAGE_DEFINITIONS)) {
      const { manifest, packageJsonPath } = readManifest(directory);
      const entries = collectApiEntrypoints(directory, manifest);
      if (entries.length === 0) fail('API_ENTRY_MISSING', directory);
      const reportFolder = resolve('packages', directory, 'etc');
      if (update) mkdirSync(reportFolder, { recursive: true });
      for (const entry of entries) {
        if (!existsSync(entry.entryPointFilePath)) {
          fail('API_ENTRY_MISSING', `${entry.packageName}${entry.exportPath}`);
        }
        const cacheKey = `${directory}::${entry.exportPath}`;
        const fingerprint = fingerprintOf?.(directory);
        tasks.push({
          entry,
          index: tasks.length,
          packageJsonPath,
          // 按入口而非按包分配临时目录：同包的多个入口并发时不能共享同一个临时报告路径
          reportTempFolder: join(temporaryRoot, directory, entry.reportBaseName),
          update,
          cacheKey,
          fingerprint,
          cached: fingerprint !== undefined && cachedEntries?.[cacheKey] === fingerprint,
        });
      }
      packages.push({ directory, entries });
    }

    const pending = tasks.filter((task) => task.cached !== true);
    const outcomes = new Map();
    if (pending.length > 0) {
      const workerCount = Math.max(
        1,
        Math.min(pending.length, MAX_EXTRACTION_WORKERS, availableParallelism() - 1),
      );
      // 轮转分配：每个入口的成本相近（都是一次 program 构建），因此分片天然均衡，
      // 且每个 worker 只加载一次 TypeScript 与 API Extractor。
      const shards = Array.from({ length: workerCount }, () => []);
      for (const task of pending) shards[task.index % workerCount].push(task);

      for (const collected of await Promise.all(shards.map(runWorker))) {
        for (const [index, outcome] of collected) outcomes.set(index, outcome);
      }
    }

    // 不中断其余任务，全部结束后按入口顺序报出第一个失败：错误码与报告内容保持确定性
    for (const task of tasks) {
      if (task.cached === true) continue;
      const outcome = outcomes.get(task.index);
      if (outcome?.failed === true) fail('API_EXTRACTOR_FAILED', outcome.detail);
      if (outcome?.succeeded === true) continue;
      const reason =
        outcome?.errorCount === 0 && outcome?.apiReportChanged
          ? 'API_REPORT_CHANGED'
          : 'API_EXTRACTOR_FAILED';
      fail(reason, `${task.entry.packageName}${task.entry.exportPath}`);
    }

    for (const { directory, entries } of packages) {
      const expectedFileNames = new Set(
        entries.map((entry) => `${entry.reportBaseName}${API_REPORT_EXTENSION}`),
      );
      reconcileReportFiles(directory, expectedFileNames, update);
    }

    if (fingerprintOf !== undefined) {
      const nextEntries = {};
      for (const task of tasks) {
        if (task.fingerprint !== undefined) nextEntries[task.cacheKey] = task.fingerprint;
      }
      writeApiReportCache(nextEntries);
    }
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
}

if (import.meta.main) {
  await verifyApiReports({ update: process.argv.includes('--update') });
}
