# 参与贡献

感谢你考虑为 Base Screen 做贡献。本文覆盖从环境搭建到提交 PR 的完整流程。项目定位与职责边界见 [README.md](./README.md)，领域词汇与唯一实现落点见 [CONTEXT.md](./CONTEXT.md)。

## 环境要求

- Node.js 22（CI 使用 22.23.2，`engines` 要求 ≥22.20.0）
- pnpm 11.18.0（通过 `packageManager` 固定）

```bash
pnpm install --frozen-lockfile
pnpm build
```

`.npmrc` 启用了严格 peer 依赖且禁用自动安装——这是刻意设置，不要为让安装通过而放宽。依赖全部来自公共 npm registry，无需私有源。

想先看看项目能做什么，可以启动浏览器验证矩阵：

```bash
pnpm dev:browser-harness
```

打开终端给出的本地地址，`/` 是专项案例导航（直链 `/cases.html` 同样可用），`?designer` 与 `?designer&verify` 是设计器演示。

## 开发验证

日常改动至少跑：

```bash
pnpm verify:fast
```

它串联格式化检查、lint、类型检查、测试，以及包清单、宿主令牌、API 报告、分层门禁。只改了局部时，可以只跑受影响的检查（例如 `pnpm --filter @base-screen/engine typecheck`），但提交前请确保完整验证通过。

格式化与 lint 统一用 Biome，不要引入 ESLint 或 Prettier：

```bash
pnpm format        # 自动修复
pnpm format:check  # 只检查
```

测试可以缩小范围，避免每次全量：

```bash
pnpm test:scope                                  # 查看受影响的测试范围
pnpm exec vitest run tests/browser/dom/change/   # 只跑相关目录
```

## 代码组织约定

仓库是 pnpm monorepo，包清单与依赖白名单由 `tooling/checks/packages.mjs` 和 `tooling/checks/boundaries.mjs` 强制。几个容易踩的边界：

- 跨包只能导入已声明的 `@base-screen/*` 公共导出；不要从 `examples/` 或 `tooling/` 反向导入到 `packages/`。
- 发布面只有单包 `base-screen`，内部依赖在构建期内联，宿主安装后不应出现任何 `@base-screen/*`。
- 宿主面板设计令牌只有一份公共面 `--bs-host-*`，由构建脚本从设计器令牌派生；不要自抄调色板或引用内部令牌名。
- 源码目录只放发布物；测试与 fixture 放同包 `tests/`，镜像 `src/` 子目录。
- 用户可见字符串集中到 `common/ui-text/designer-ui-text.ts`，不要在浏览器代码里内联硬编码中文。

产品边界：Base Screen 是轻量、可嵌入、跨框架的可视化设计器与运行时基座，**不是**业务应用、数据平台或后端。需要凭证、租户状态、持久化队列或长任务的能力属于宿主，不要在 Engine 里补建。新增功能若能通过既有宿主边界完成，就不要新增内部工作流或包。

## 提交与变更记录

提交信息遵循 Conventional Commits（`feat:` / `fix:` / `docs:` / `refactor:` 等）。

影响公共 API 的改动需要一份 changeset：

```bash
pnpm changeset
```

按提示选择受影响的包与版本级别，生成的 Markdown 文件随 PR 一起提交。发布前可用 `pnpm release:check` 做完整校验。

## 提交 PR

1. Fork 仓库并基于 `master` 建分支。
2. 保持改动聚焦；一个 PR 解决一个问题。
3. 按 `.github/PULL_REQUEST_TEMPLATE.md` 填写变更说明与自查项。
4. 确认 `pnpm verify:fast` 通过；CI 会在 PR 上跑完整验证。
5. 涉及公共 API 时附上 changeset，并在说明里写清对宿主的影响。

CI 使用 Node 22.23.2 与 pnpm 11.18.0，与本地要求一致。PR 遇到失败时，先看 Actions 日志里的具体门禁名，再对照上文的验证命令本地复现。

## 报告问题

用 [Issues](https://github.com/translateServers/base-screen/issues) 提交，模板包含 bug 报告与功能建议。接入或宿主端口相关的问题，请附上 Base Screen 版本、宿主框架、复现步骤与期望行为。安全问题不要发公开 issue，请直接联系维护者私下报告。

## 许可证

本项目采用 [MIT License](./LICENSE)。提交代码即表示你同意其条款。
