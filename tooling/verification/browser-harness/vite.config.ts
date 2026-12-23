import { cpSync, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { defineConfig } from 'vite';

// monorepo 开发工作流：harness 直接编辑 packages/* 的源码并在 dev server 里热更新。
// 两个必要条件：
// 1. resolve.alias 把 `@base-screen/*` 指向各包 `src/index.ts`，否则包内互相导入会按
//    package.json exports 解析到 dist 构建产物，改 src 不生效、也不在 vite 模块图里。
// 2. watcher.add(packages)：vite 默认只 watch 根目录（tooling/verification/browser-harness），
//    不改配置则 packages 下的文件变更不会触发 HMR/整页刷新。
const MONOREPO_PACKAGES = [
  'contracts',
  'core',
  'renderer',
  'engine',
  'material',
  'plugin-core',
  'plugin-manager',
  'plugin-sdk',
  'react',
  'vue',
  'sdk',
] as const;

// 产品包 `base-screen` 的裸导入与子路径：React/Vue 桥接源码仍以 `base-screen/*`
// 引用契约与插件包，dev server 下同样要落到源码，否则会去找尚未构建的 dist。
const PRODUCT_ALIASES = [
  ['base-screen/contracts', 'contracts'],
  ['base-screen/plugin-core', 'plugin-core'],
  ['base-screen/engine', 'engine'],
  ['base-screen/plugin-sdk', 'plugin-sdk'],
  ['base-screen', 'sdk'],
] as const;

// 静态站点导出的全部 HTML 入口。dev server 只服务单个根地址，这份列表只在
// `vite build` 时生效：GitHub Pages 工作流用它把所有演示页一起发布。
const HARNESS_PAGES = [
  'index.html',
  'designer.html',
  'cases.html',
  'system.html',
  'loading-states.html',
  'push.html',
  'templates.html',
  'l3-isolation.html',
  'agent-stream-preview.html',
] as const;

const harnessRoot = resolve(import.meta.dirname);
const docsScreenshots = resolve(harnessRoot, '../../../docs/screenshots');
let resolvedOutDir = '';

export default defineConfig({
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  resolve: {
    alias: [
      // 组件工坊复用三端示例的共享实现，它按产品包子路径导入插件 SDK。
      {
        find: /^base-screen\/plugins$/,
        replacement: resolve(import.meta.dirname, '../../../packages/sdk/src/plugins.ts'),
      },
      // 子路径必须先于裸包匹配；用精确正则避免 `base-screen` 吞掉子路径。
      ...PRODUCT_ALIASES.map(([specifier, packageName]) => ({
        find: new RegExp(`^${specifier}$`),
        replacement: resolve(import.meta.dirname, `../../../packages/${packageName}/src/index.ts`),
      })),
      ...MONOREPO_PACKAGES.map((name) => ({
        find: new RegExp(`^@base-screen/${name}$`),
        replacement: resolve(import.meta.dirname, `../../../packages/${name}/src/index.ts`),
      })),
    ],
  },
  // L3 网络导航验收走真实 shared-backend；harness 不再自带临时沙箱路由。
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'baseline-widely-available',
    rolldownOptions: {
      input: Object.fromEntries(
        HARNESS_PAGES.map((page) => [page.replace(/\.html$/, ''), resolve(harnessRoot, page)]),
      ),
    },
  },
  plugins: [
    {
      name: 'watch-monorepo-packages',
      configureServer(server) {
        server.watcher.add(resolve(import.meta.dirname, '../../../packages'));
      },
    },
    {
      // 同一个根地址承载三类入口：
      // - 带查询参数（`?designer`、`?designer&verify`、`?campaign=browser-harness`）时
      //   继续交给 designer.html 的设计器 harness，不让 Playwright 链路被截断；
      // - 无查询参数的 `/` 返回公开落地页 index.html；
      // - `/designer` 同样映射到设计器 harness。
      name: 'harness-root-routing',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === undefined) return next();
          const [pathname] = req.url.split('?');
          if (pathname === '/' && req.url === '/') {
            req.url = '/index.html';
            return next();
          }
          if (pathname === '/' && req.url.includes('?')) {
            req.url = `/designer.html${req.url.slice(1)}`;
            return next();
          }
          if (pathname === '/designer') {
            req.url = `/designer.html${req.url.slice('/designer'.length)}`;
            return next();
          }
          next();
        });
      },
    },
    {
      // README 与公开落地页共用 docs/screenshots 下的真实产品截图：
      // dev server 按 /screenshots/* 提供，静态构建时复制进产物目录。
      name: 'docs-screenshots',
      configResolved(config) {
        resolvedOutDir = config.build.outDir;
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === undefined || !req.url.startsWith('/screenshots/')) return next();
          const fileName = decodeURIComponent(
            (req.url.slice('/screenshots/'.length).split('?')[0] ?? '').trim(),
          );
          if (!/^[a-z0-9-]+\.(png|jpe?g|gif|svg|webp)$/i.test(fileName)) return next();
          const filePath = resolve(docsScreenshots, fileName);
          if (!existsSync(filePath) || !statSync(filePath).isFile()) return next();
          const extension = extname(fileName).toLowerCase();
          const contentType =
            extension === '.png'
              ? 'image/png'
              : extension === '.gif'
                ? 'image/gif'
                : extension === '.svg'
                  ? 'image/svg+xml'
                  : extension === '.webp'
                    ? 'image/webp'
                    : 'image/jpeg';
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.end(readFileSync(filePath));
        });
      },
      writeBundle(options) {
        const outDir = options.dir ?? resolvedOutDir;
        if (outDir === undefined || outDir.length === 0 || !existsSync(docsScreenshots)) return;
        cpSync(docsScreenshots, resolve(outDir, 'screenshots'), { recursive: true });
      },
    },
  ],
});
