### 变更说明

<!-- 做了什么、为什么。涉及契约或包边界变更时，说明约束依据与验证方式。 -->

### 变更类型

- [ ] 新功能（feat）
- [ ] 缺陷修复（fix）
- [ ] 文档（docs）
- [ ] 重构 / 构建 / 测试（refactor / build / test）

### 自查清单

- [ ] `pnpm verify:fast` 通过（CI 会跑完整验证）
- [ ] 影响公共 API 时已补充 Changeset（`pnpm changeset`）
- [ ] 涉及包边界或宿主职责变化时已在变更说明中写明取舍与验证方式
- [ ] 已在 browser-harness 中查看受影响的专项案例

环境搭建、验证命令与代码组织约定见 [CONTRIBUTING.md](../CONTRIBUTING.md)。
