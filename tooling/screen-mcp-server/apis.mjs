import * as contracts from 'base-screen/contracts';
import * as core from 'base-screen/core';
import * as hostKit from 'base-screen/host-kit';
import * as pluginSdk from 'base-screen/plugin-sdk';

const CONTRACTS_EXPORTS = [
  'diagnoseDataSourceCycles',
  'migrateScreenDocument',
  'parseScreenDocument',
  'SCREEN_DOCUMENT_JSON_SCHEMA',
  'serializeScreenDocument',
  'sortScreenDiagnostics',
  'screenJsonEquals',
];

const CORE_EXPORTS = [
  'applyScreenDocumentTransaction',
  'buildComponentIndex',
  'calculateScreenAlignment',
  'calculateScreenDistribution',
  'getAncestorIds',
  'getScreenComponentBounds',
  'validateScreenDocumentSemantics',
  'parseCssColor',
  'contrastRatio',
  'minimumContrastRatio',
  'suggestReadableColor',
  'formatCssColor',
  'diffScreenDocuments',
  'auditScreenLayout',
  'resolveScreenFontFloorPx',
  // 从数据出发：字段画像与候选枚举，纯函数。
  'profileScreenDataset',
  'enumerateScreenDataCandidates',
  // 行为：蓝图级联模拟与设计器工作台、智能体采纳前校验同一份实现。
  'simulateScreenBlueprint',
];

/** 意图层：编译与布局求解与设计器宿主前端同一份实现。 */
const HOST_KIT_EXPORTS = ['mapDocumentIssues', 'prepareIntent', 'repairKey', 'solveLayout'];
const PLUGIN_SDK_EXPORTS = [
  'auditBaseScreenMaterialSpec',
  'compileBaseScreenMaterialSpec',
  'parseBaseScreenMaterialSpec',
];

export async function loadScreenApis() {
  assertExports(contracts, CONTRACTS_EXPORTS, '@base-screen/contracts');
  assertExports(core, CORE_EXPORTS, '@base-screen/core');
  assertExports(hostKit, HOST_KIT_EXPORTS, '@base-screen/host-kit');
  assertExports(pluginSdk, PLUGIN_SDK_EXPORTS, '@base-screen/plugin-sdk');
  return { ...contracts, ...core, intent: hostKit, pluginSdk };
}

function assertExports(module, names, specifier) {
  const missing = names.filter((name) => module[name] === undefined);
  if (missing.length > 0) throw new Error(`Missing ${specifier} exports: ${missing.join(', ')}`);
}
