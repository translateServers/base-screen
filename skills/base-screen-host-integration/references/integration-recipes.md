# 宿主接入配方

这些配方面向使用已发布 `base-screen` 依赖的宿主项目。所有导入均来自公开入口；签名以用户当前安装版本的 `dist/*.d.ts` 为准。

## 1. 只读 Viewer：最小可运行结构

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import { defineBaseScreenTextMaterial } from 'base-screen/material';
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';

export async function mountPreview(container: HTMLElement, documentJson: unknown) {
  const parsed = parseScreenDocument(documentJson);
  if (!parsed.ok) {
    return { ok: false as const, diagnostics: parsed.diagnostics };
  }

  const text = defineBaseScreenTextMaterial();
  if (!text.ok) {
    return { ok: false as const, diagnostics: text.diagnostics };
  }

  const runtimeResult = await createBaseScreenViewerRuntime({
    instanceId: 'preview-runtime',
    materials: [text.value],
  });
  if (!runtimeResult.ok) {
    return { ok: false as const, diagnostics: runtimeResult.diagnostics };
  }

  const mounted = await runtimeResult.value.mountViewer(container, {
    document: parsed.value,
  });
  if (!mounted.ok) {
    await runtimeResult.value.dispose();
    return { ok: false as const, diagnostics: mounted.diagnostics };
  }

  return {
    ok: true as const,
    runtime: runtimeResult.value,
    handle: mounted.value,
    async dispose() {
      await mounted.value.dispose();
      await runtimeResult.value.dispose();
    },
  };
}
```

选择物料时遵循最小集合原则。只读入口不会自动注册全部官方物料，也不会引入 Designer。

## 2. 把外部智能体输出逐帧送到 Viewer

宿主负责把智能体的结构化增量编译成**完整 Screen Document 快照**。每个快照都要能独立通过文档契约校验；不要把尚未闭合的 JSON token 交给 Viewer。Viewer 的 `updateDocumentFrame()` 会校验快照并原位更新，保留仍然存在且类型未变的物料、相同身份的数据请求和可保留的运行时变量。目录不支持或属性不兼容的组件沿用 Viewer 的 `skip` 策略，返回并派发诊断，同时显示其他有效组件。

```ts
import type { BaseScreenMountHandle } from 'base-screen';
import type { BaseScreenViewerElement } from 'base-screen/viewer';

async function previewAgentStream(
  handle: BaseScreenMountHandle<BaseScreenViewerElement>,
  frames: AsyncIterable<unknown>,
) {
  for await (const frame of frames) {
    if (handle.disposed) return;
    const result = handle.element.updateDocumentFrame(frame);
    if (result.diagnostics.length > 0) showDiagnostics(result.diagnostics);
    if (!result.ok) {
      continue;
    }
  }
}
```

每个帧都携带完整快照，适合由结构化增量（例如 item 事件）累积后编译。宿主可以按帧节流以控制编译和渲染频率。Viewer 只负责校验与预览，不负责模型调用、SSE/WebSocket 传输、取消、重连、保存或最终候选审核。流中断时，Viewer 保留最后一个成功显示的帧。

## 3. 项目会话 Designer

```ts
import { createBaseScreenRuntime } from 'base-screen';
import { createHttpProjectAdapter, createRestDatasetPort } from 'base-screen/host-kit';

const apiBase = 'https://api.example.com';

const projectAdapter = createHttpProjectAdapter({ baseUrl: apiBase });
const datasetPort = createRestDatasetPort({ baseUrl: apiBase });

const runtimeResult = await createBaseScreenRuntime({
  instanceId: 'admin-runtime',
  plugins: [],
  grantedCapabilities: {},
});

if (!runtimeResult.ok) {
  throw new Error(runtimeResult.diagnostics[0]?.message ?? '初始化失败');
}

const mounted = await runtimeResult.value.mountDesigner(stage, {
  projectId: screenId,
  projectAdapter,
  datasetPort,
  backButton: true,
});

if (!mounted.ok) {
  throw new Error(mounted.diagnostics[0]?.message ?? 'Designer 挂载失败');
}

const handle = mounted.value;
handle.on('base-screen-project-conflict', () => {
  showConflictActions();
});
handle.on('base-screen-diagnostic', (event) => {
  reportDiagnostic((event as CustomEvent).detail);
});
```

项目适配器负责把宿主 API 映射为 Base Screen 信封。默认 HTTP helper 对接示例 REST 协议；真实后端路径或响应不同时，使用 `createHostProjectAdapter()` 注入业务函数和 `response` 映射。

保存语义：

- 引擎顶栏保存或 `Ctrl+S` 调用 `projectAdapter.save()`。
- 宿主服务端使用 revision 乐观锁；冲突返回冲突结果，由引擎进入冲突流程。
- 不在离开页面时隐式保存。若产品要求自动保存，宿主必须显式实现防抖、重试、冲突合并和卸载异步任务管理。

## 4. 直接文档 Designer

适合宿主自己管理文档、只需要编辑 UI 的场景：

```ts
const mounted = await runtime.mountDesigner(stage, {
  document: parsed.value,
  backButton: true,
});
```

宿主监听公开变更事件或读取元素文档，通过自己的保存入口持久化。不要把直接文档模式与 `projectAdapter` 混用；需要项目生命周期、revision 和冲突语义时改用项目会话模式。

## 5. React 宿主

```tsx
import { BaseScreenDesigner, BaseScreenViewer } from '@base-screen/react';

export function ScreenPage({ runtime, screenId, projectAdapter, document }) {
  return (
    <>
      <BaseScreenDesigner
        runtime={runtime}
        remountKey={screenId}
        mountOptions={{
          projectId: screenId,
          projectAdapter,
          backButton: true,
        }}
        onMounted={(handle) => {
          const off = handle.on('base-screen-project-conflict', () => {
            showConflictActions();
          });
          return () => {
            off();
            assetLibrary.dispose();
          };
        }}
        onDiagnostics={(diagnostics, context) => report(diagnostics, context)}
      />
      <BaseScreenViewer
        runtime={runtime}
        remountKey={`${screenId}:${document.revision}`}
        mountOptions={{ document }}
      />
    </>
  );
}
```

React 宿主不要在 `StrictMode` 下重复注册自定义元素或重复创建共享 runtime。把 runtime 放在应用级 store、context 或模块单例中，页面组件只持有挂载句柄。

`mountOptions` 中的端口、项目适配器和 children 必须在挂载时准备完成。异步装配未完成时传 `null`：

```tsx
<BaseScreenDesigner
  runtime={runtimeResult.ok ? runtimeResult.value : null}
  mountOptions={projectAdapter && datasetPort ? { projectId: screenId, projectAdapter, datasetPort } : null}
/>
```

## 5. Vue 宿主

```vue
<script setup lang="ts">
import { computed } from 'vue';
import type { BaseScreenMountHandle, BaseScreenRuntime } from 'base-screen';
import type { ScreenHostDatasetPort, ScreenProjectAdapter } from 'base-screen/contracts';
import { BaseScreenDesigner } from '@base-screen/vue';

const props = defineProps<{
  runtime: BaseScreenRuntime | null
  screenId: string
  projectAdapter: ScreenProjectAdapter | null
  datasetPort: ScreenHostDatasetPort | null
}>()

const mountOptions = computed(() => {
  if (!props.projectAdapter || !props.datasetPort) return null
  return {
    projectId: props.screenId,
    projectAdapter: props.projectAdapter,
    datasetPort: props.datasetPort,
    backButton: true,
  }
})

function onMounted(handle: BaseScreenMountHandle) {
  handle.on('base-screen-project-conflict', showConflictActions)
  handle.onDispose(() => assetLibrary.dispose())
}
</script>

<template>
  <BaseScreenDesigner
    :runtime="runtime"
    :remount-key="screenId"
    :mount-options="mountOptions"
    :on-mounted="onMounted"
    :on-diagnostics="reportDiagnostics"
  />
</template>
```

Vite 需要把 `base-screen-` 与宿主自定义元素前缀交给 Vue 的编译器配置处理，避免被当成 Vue 组件编译。全局宿主样式不会自动穿透 Designer Shadow DOM；宿主面板使用 light DOM slot 或显式样式传播。

## 6. 宿主数据集端口

```ts
import { createHostDatasetPort } from 'base-screen/host-kit';

const datasetPort = createHostDatasetPort({
  list: {
    execute: (request, signal) => businessApi.listDatasets(request, signal),
    response: (payload) => ({
      items: payload.entries,
      ...(payload.cursor === undefined ? {} : { nextCursor: payload.cursor }),
    }),
  },
  describe: {
    execute: (request, signal) => businessApi.describeDataset(request.datasetId, signal),
  },
  query: {
    execute: (request, signal) =>
      businessApi.queryDataset(request.datasetId, request.params, signal),
  },
  onQueryResult: ({ request, result, error }) => {
    updateHostStatus(request.datasetId, result.ok, error?.code);
  },
});
```

约束：

- `groups` 是可选能力；`list`、`describe`、`query` 是核心能力。
- `execute(request, signal)` 必须把取消信号传给宿主请求层；即使业务函数不支持中断，helper 也会丢弃取消后的迟到响应。
- 数据集目录使用 `nextCursor`，每页 50 条；不要用一次性全量数组模拟游标。
- `componentId` 属于引擎审计上下文，不是数据集协议字段，不要下发给业务 API。
- 查询错误保留宿主错误码，由引擎映射为可读状态；不要全部改写成同一个泛化错误。

## 7. 宿主资源与推送

资源端口负责把资源身份与参数解析为 JSON-safe 数据。推送订阅必须首个发送连接状态或 snapshot，退订统一通过 `AbortSignal`。

```ts
import { createSseSubscribe, createSubscriptionHub } from 'base-screen/host-kit';

const hub = createSubscriptionHub({
  keyOf: (request) =>
    `${request.resourceType}:${request.resourceId}:${JSON.stringify(request.params)}`,
  open: createSseSubscribe({
    url: (request) => `${apiBase}/resources/${encodeURIComponent(request.resourceId)}/stream`,
    fetchSnapshot: (request, signal) => fetchResourceSnapshot(request, signal),
  }),
  lingerMs: 2000,
});

const resourcePort = {
  resolve(request, options) {
    return businessApi.resolveResource(request, options.signal);
  },
  subscribe: hub.subscribe,
};
```

复用键只由资源身份与参数派生，不混入会话 token。多个组件共享同一资源时复用连接；最后一个订阅者离开后延迟关闭。业务权限、凭证刷新、WebSocket/MQTT  Transport 和降级策略由宿主实现。

## 8. 自定义物料

原生自定义元素：

1. 定义稳定 `type` 与合法 `tagName`。
2. 写 Manifest，声明 `propsSchema`、`styleSchema`、默认值、数据能力、绑定角色、事件与编辑器描述符。
3. 实现元素渲染；只消费 `model`，不写宿主几何。
4. 通过 `createMaterialDefinition()` 或物料包辅助注册，再把 catalog 条目传给 runtime。

React/Vue 物料：

1. 使用 `createReactMaterialDefinition()` 或 `createVueMaterialDefinition()`。
2. 在 `mapModel` 中把 `model.props`、`model.style`、`model.dataState` 映射为组件 props。
3. 表格物料提供 `tabularDataAdapter`，保持字段顺序与角色语义。
4. Provider、第三方组件库和样式注入留在桥接层。

物料事件必须先在 Manifest 中声明；运行时只派发声明过的事件。不要在物料里直接调用蓝图或改写其他组件。

## 9. 插件与 Blueprint 能力

```ts
const runtimeResult = await createBaseScreenRuntime({
  instanceId: 'host-runtime',
  plugins: [hostPlugin],
  grantedCapabilities: {
    [hostPlugin.id]: ['command.execute'],
  },
  blueprintCapabilities: ['host.navigate'],
});
```

上面是结构示意；实际能力 id 必须来自插件 Manifest 和 `SCREEN_BLUEPRINT_CAPABILITY_IDS`，不要复制示例占位值。

插件可以贡献物料、命令、面板、检查器控件、数据资源类型、Blueprint 动作、数据处理器和组合分片。未声明或未授权的贡献不会进入可执行集合。宿主业务实现通过窄端口暴露给插件，不要把内部 Store、凭证或整个设计器实例交给插件。

## 10. 已有 runtime 的适配

```ts
import { adoptBaseScreenRuntime } from 'base-screen';

const hostRuntime = await loadHostRuntime();
const runtime = adoptBaseScreenRuntime(hostRuntime);
```

适配器复用宿主已有 manager、catalog、在线物料和插件贡献，只补挂载句柄、目录替换与销毁编排。不要再调用 `createBaseScreenRuntime()`，否则会产生第二套 manager 和元素注册身份。
