import type { ScreenJsonValue, ScreenParseResult } from 'base-screen/contracts';
import type { BaseScreenPluginRuntime } from 'base-screen/plugin-core';
import { definePlugin } from 'base-screen/plugins';

/**
 * 宿主资产包插件：只声明文件菜单与命令面板入口，并把执行转发给当前编辑器。
 *
 * zip 读写、预览、后端导入与路由跳转全部留在宿主（ScreenEditor / screen-bundle），
 * 插件命令因此不依赖设计器内部状态，也不会把宿主业务带进引擎。
 */
export const HOST_ASSET_BUNDLE_PLUGIN_ID = 'host-app.asset-bundle';
export const HOST_ASSET_BUNDLE_IMPORT_COMMAND = 'host.asset-bundle.load';
export const HOST_ASSET_BUNDLE_EXPORT_COMMAND = 'host.asset-bundle.save';

export interface HostAssetBundleBridge {
  /** 打开宿主的资产包文件选择器。 */
  readonly openImport: () => void;
  /** 导出当前大屏；是否允许（如未保存）由宿主判断。 */
  readonly export: () => void;
}

let activeBridge: HostAssetBundleBridge | undefined;

/**
 * 绑定当前编辑器。返回的清理函数带 token：路由切换时旧组件晚于新组件卸载，
 * 也不会清掉新编辑器刚绑定的 bridge。
 */
export function bindHostAssetBundleBridge(bridge: HostAssetBundleBridge): () => void {
  activeBridge = bridge;
  return () => {
    if (activeBridge === bridge) activeBridge = undefined;
  };
}

function failure(message: string): ScreenParseResult<ScreenJsonValue> {
  return {
    ok: false,
    diagnostics: [
      {
        severity: 'error',
        code: 'PROJECT_UNAVAILABLE',
        path: [],
        message,
      },
    ],
  };
}

function run(kind: 'import' | 'export'): ScreenParseResult<ScreenJsonValue> | undefined {
  const bridge = activeBridge;
  if (bridge === undefined) {
    return failure('资产包命令只能在设计器编辑页中使用。');
  }
  if (kind === 'import') bridge.openImport();
  else bridge.export();
  return undefined;
}

export function createHostAssetBundleRuntime(): BaseScreenPluginRuntime {
  const defined = definePlugin({
    manifest: {
      id: HOST_ASSET_BUNDLE_PLUGIN_ID,
      dependencies: [],
      capabilities: ['command.execute'],
      contributions: [
        {
          kind: 'command',
          id: HOST_ASSET_BUNDLE_IMPORT_COMMAND,
          name: '导入资产包',
          requiredCapability: 'command.execute',
          menus: ['menu.file', 'commandPalette'],
          icon: 'download',
        },
        {
          kind: 'command',
          id: HOST_ASSET_BUNDLE_EXPORT_COMMAND,
          name: '导出资产包',
          requiredCapability: 'command.execute',
          menus: ['menu.file', 'commandPalette'],
          icon: 'upload',
        },
      ],
    },
    commands: {
      [HOST_ASSET_BUNDLE_IMPORT_COMMAND]: () => run('import'),
      [HOST_ASSET_BUNDLE_EXPORT_COMMAND]: () => run('export'),
    },
    activate() {},
    deactivate() {},
    dispose() {},
  });
  if (!defined.ok) {
    throw new Error(
      `HOST_ASSET_BUNDLE_PLUGIN_INVALID:${defined.diagnostics
        .map((diagnostic) => `${diagnostic.code}@${diagnostic.path.join('.')}`)
        .join(',')}`,
    );
  }
  return defined.value;
}
