import { BaseScreenDesigner } from '@base-screen/react';
import type {
  BaseScreenDesignerElement,
  BaseScreenDesignerMountOptions,
  BaseScreenMountHandle,
  BaseScreenRuntime,
} from 'base-screen';
import type {
  ScreenDocument,
  ScreenParseResult,
  ScreenProjectAdapter,
  ScreenProjectEnvelope,
  ScreenSize,
} from 'base-screen/contracts';
import type { BaseScreenFragmentBody, BaseScreenFragmentDefinition } from 'base-screen/plugin-core';
import {
  auditBaseScreenFragment,
  type BaseScreenAuthoringFinding,
  hasBaseScreenAuthoringErrors,
} from 'base-screen/plugins';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../components/app-shell';
import { showToast } from '../components/toast';
import { createLogger } from '../lib/logger';
import {
  createFragmentId,
  deleteFragment,
  type FragmentComponentItem,
  loadComponentLibrary,
  saveFragmentDefinition,
} from '../screen/component-library';
import { loadHostRuntime } from '../screen/host-runtime';
import { TOOL_MATERIAL_TYPES } from '../screen/register';

const logger = createLogger('component-fragment-edit');

/**
 * 组合编辑器（ADR-0106 §2.4 / brief P3）：主区内嵌一个独立的 `<base-screen-designer>` 作为组合画布，
 * 只装这一个组合的展开结果；作者在里面摆放、改属性、调层级，交互与大屏画布完全相同。
 *
 * 只用既有公共 API：打开时 `insertComponentFragment` 展开，保存时对全部根组件
 * `createComponentFragment` 回写分片，再经 SDK 体检与后端存储。组合画布的文档只在内存里，不是一张大屏。
 */
const PROJECT_ID = 'component-fragment-canvas';
const CANVAS_MARGIN = 80;
const MIN_CANVAS: ScreenSize = { width: 960, height: 540 };
const OUTLINE_INTERVAL = 800;

/** 新建组合的起点：一个空容器外壳，作者把组件拖进去。 */
const STARTER_BODY: BaseScreenFragmentBody = {
  shell: {
    key: 'shell',
    materialType: 'base.container',
    name: '卡片',
    size: { width: 320, height: 180 },
  },
  nodes: [
    {
      key: 'title',
      materialType: 'base.text',
      name: '标题',
      offset: { x: 16, y: 12 },
      size: { width: 200, height: 28 },
    },
  ],
};

export function ComponentFragmentEditPage(): React.ReactElement {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const routeId = params.id === undefined || params.id === 'new' ? undefined : params.id;
  const [id, setId] = useState(routeId ?? createFragmentId());
  const [revision, setRevision] = useState<number | undefined>();
  const [preset, setPreset] = useState(false);
  const [name, setName] = useState('新组合');
  const [category, setCategory] = useState('我的组合');
  const [keywords, setKeywords] = useState<readonly string[]>([]);
  const [body, setBody] = useState<BaseScreenFragmentBody>(STARTER_BODY);
  const [runtime, setRuntime] = useState<BaseScreenRuntime | undefined>();
  const [findings, setFindings] = useState<readonly BaseScreenAuthoringFinding[]>([]);
  const [dirty, setDirty] = useState(routeId === undefined);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  const designer = useRef<BaseScreenDesignerElement | undefined>(undefined);
  const lastDocument = useRef<ScreenDocument | undefined>(undefined);
  const expanded = useRef(false);
  const disposed = useRef(false);
  const state = useRef({ id, body, name, category, keywords, revision, preset, dirty });
  state.current = { id, body, name, category, keywords, revision, preset, dirty };

  const navigateBack = (): void => {
    navigate('/components');
  };

  useEffect(() => {
    disposed.current = false;
    const controller = new AbortController();
    const start = async (): Promise<void> => {
      if (routeId !== undefined) {
        const library = await loadComponentLibrary(controller.signal);
        if (disposed.current) return;
        const item = library.ok
          ? library.value.fragments.find((candidate) => candidate.id === routeId)
          : undefined;
        if (item === undefined) {
          setMissing(true);
          return;
        }
        applyItem(item);
      }
      const nextRuntime = await loadHostRuntime();
      if (disposed.current) return;
      setRuntime(nextRuntime);
    };
    void start().catch((error: unknown) => {
      logger.error('fragment editor bootstrap failed', error);
      showToast('组合画布初始化失败，请返回组件库重试。', 'error');
    });
    return () => {
      disposed.current = true;
      controller.abort();
      window.clearInterval(timer.current);
    };
  }, [routeId]);

  const applyItem = (item: FragmentComponentItem): void => {
    setId(item.id);
    setRevision(item.preset ? undefined : item.revision);
    setPreset(item.preset);
    setName(item.name);
    setCategory(item.category);
    setKeywords(item.keywords);
    const {
      id: _id,
      name: _name,
      category: _category,
      keywords: _keywords,
      cover: _cover,
      ...rest
    } = item.definition;
    setBody(rest);
    state.current = {
      ...state.current,
      id: item.id,
      body: rest,
      name: item.name,
      category: item.category,
      keywords: item.keywords,
      revision: item.preset ? undefined : item.revision,
      preset: item.preset,
      dirty: false,
    };
    setDirty(false);
  };

  const timer = useRef<number | undefined>(undefined);

  const definition = (): BaseScreenFragmentDefinition => ({
    id,
    name: name.trim() === '' ? '未命名组合' : name.trim(),
    category: category.trim() === '' ? '我的组合' : category.trim(),
    keywords,
    ...state.current.body,
  });

  const syncFromCanvas = (): void => {
    const element = designer.current;
    if (element === undefined) return;
    const current = element.getDocument();
    if (current === undefined || current === lastDocument.current) return;
    lastDocument.current = current;
    const extracted = extract(element);
    if (!extracted.ok) {
      setFindings([
        {
          rule: 'SPEC',
          severity: 'error',
          message: extracted.diagnostics[0]?.message ?? '画布内容不能存为组合。',
        },
      ]);
      return;
    }
    if (
      expanded.current &&
      JSON.stringify(extracted.value) !== JSON.stringify(state.current.body)
    ) {
      setDirty(true);
    }
    expanded.current = true;
    setBody(extracted.value);
    state.current = { ...state.current, body: extracted.value };
    void loadHostRuntime().then((next) => {
      if (disposed.current) return;
      setFindings(auditBaseScreenFragment(definition(), next.catalog));
    });
  };

  const mountOptions = useMemo((): BaseScreenDesignerMountOptions | null => {
    if (runtime === undefined) return null;
    const canvas = canvasSizeState(body, runtime.catalog);
    return {
      projectId: PROJECT_ID,
      projectAdapter: createMemoryProjectAdapter(emptyDocument(canvas)),
      toolMaterialTypes: TOOL_MATERIAL_TYPES,
      backButton: false,
      fragmentSaveAction: false,
    };
    // 只在 runtime 就绪时建一次：画布改动不能重建设计器。
  }, [runtime]);

  const onMounted = (handle: BaseScreenMountHandle<BaseScreenDesignerElement>): void => {
    const element = handle.element;
    designer.current = element;
    handle.onDispose(() => {
      if (designer.current === element) designer.current = undefined;
    });
    const inserted = element.insertComponentFragment({
      anchor: { x: CANVAS_MARGIN, y: CANVAS_MARGIN },
      ...state.current.body,
    });
    if (!inserted.ok) {
      showToast(`组合无法展开：${inserted.diagnostics[0]?.message ?? '未知错误'}`, 'error');
    }
    lastDocument.current = undefined;
    syncFromCanvas();
    // 展开本身不算作者改动：之后画布再变才标脏。
    expanded.current = true;
    setDirty(routeId === undefined);
    timer.current = window.setInterval(syncFromCanvas, OUTLINE_INTERVAL);
  };

  const save = async (): Promise<void> => {
    if (busy) return;
    if (preset) {
      // 预置组合只读：复制为新组合后进入它的编辑器。
      setBusy(true);
      const copyId = createFragmentId();
      const result = await saveFragmentDefinition({
        definition: {
          ...definition(),
          id: copyId,
          name: `${definition().name} 副本`,
          category: '我的组合',
        },
        revision: undefined,
      });
      setBusy(false);
      if (!result.ok) {
        showToast(`复制失败：${result.message}`, 'error');
        return;
      }
      navigate(`/components/fragment/${encodeURIComponent(copyId)}`);
      return;
    }
    lastDocument.current = undefined;
    syncFromCanvas();
    const next = await loadHostRuntime();
    const audited = auditBaseScreenFragment(definition(), next.catalog);
    setFindings(audited);
    if (hasBaseScreenAuthoringErrors(audited)) {
      showToast('体检有错误，修正后再保存。', 'error');
      return;
    }
    setBusy(true);
    const result = await saveFragmentDefinition({
      definition: definition(),
      revision: state.current.revision,
    });
    setBusy(false);
    if (disposed.current) return;
    if (!result.ok) {
      showToast(`保存失败：${result.message}`, 'error');
      return;
    }
    setRevision(result.value.revision);
    state.current.revision = result.value.revision;
    setDirty(false);
    if (routeId === undefined) {
      history.replaceState(null, '', `#/components/fragment/${encodeURIComponent(id)}`);
    }
    showToast(`组合「${definition().name}」已保存，物料库下次打开大屏时可用`, 'success');
  };

  const remove = async (): Promise<void> => {
    if (busy || state.current.revision === undefined) return;
    if (!window.confirm(`删除组合「${definition().name}」？已插入大屏的副本不受影响。`)) return;
    setBusy(true);
    const result = await deleteFragment(id);
    setBusy(false);
    if (!result.ok) {
      showToast(`删除失败：${result.message}`, 'error');
      return;
    }
    setDirty(false);
    showToast('已删除组合', 'success');
    navigateBack();
  };

  if (missing) {
    return (
      <AppShell>
        <div className="page ds-page">
          <div className="error-banner" role="alert">
            <span className="error-banner__message">组合不存在或已被删除。</span>
            <button type="button" className="button" onClick={navigateBack}>
              返回组件库
            </button>
          </div>
        </div>
      </AppShell>
    );
  }

  const errors = findings.filter((item) => item.severity === 'error').length;
  const statusText = preset
    ? '宿主预置组合，只读；可以复制为新组合'
    : dirty
      ? revision === undefined
        ? '尚未保存'
        : '有未保存的改动'
      : '已保存';

  return (
    <AppShell>
      <div className="component-editor-host">
        <div className="component-editor component-editor--fragment">
          <header className="component-editor__topbar">
            <button type="button" className="button component-editor__back" onClick={navigateBack}>
              ← 组件库
            </button>
            <input
              className="component-editor__name"
              type="text"
              aria-label="组合名称"
              maxLength={64}
              data-fragment-name=""
              value={name}
              readOnly={preset}
              onChange={(event) => {
                setName(event.target.value);
                setDirty(true);
              }}
            />
            <span className="ds-badge component-badge component-badge--fragment">组合</span>
            <span className="component-editor__save" aria-live="polite">
              {statusText}
            </span>
            <span className="component-library__spacer" />
            {preset || revision === undefined ? null : (
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void remove()}
              >
                删除
              </button>
            )}
            <button
              type="button"
              className="button button--primary"
              data-fragment-save=""
              disabled={busy}
              onClick={() => void save()}
            >
              {preset ? '复制为新组合' : '保存'}
            </button>
          </header>
          <div className="component-fragment__workspace">
            <div data-fragment-canvas="" style={{ display: 'contents' }}>
              <BaseScreenDesigner
                className="component-fragment__canvas"
                runtime={runtime ?? null}
                mountOptions={mountOptions}
                onMounted={onMounted}
              />
            </div>
            <aside className="component-fragment__side" aria-label="组成">
              <section className="component-block">
                <h3 className="component-block__title">组合信息</h3>
                <label className="component-row">
                  <span className="component-row__label">分类</span>
                  <input
                    className="field component-input"
                    type="text"
                    value={category}
                    readOnly={preset}
                    onChange={(event) => {
                      setCategory(event.target.value);
                      setDirty(true);
                    }}
                  />
                </label>
                <label className="component-row">
                  <span className="component-row__label">关键词</span>
                  <input
                    className="field component-input"
                    type="text"
                    value={keywords.join('，')}
                    readOnly={preset}
                    onChange={(event) => {
                      setKeywords(
                        event.target.value
                          .split(/[,，、\s]+/)
                          .map((item) => item.trim())
                          .filter(Boolean)
                          .slice(0, 16),
                      );
                      setDirty(true);
                    }}
                  />
                </label>
                <p className="component-hint">
                  插入大屏后展开为普通组件；修改组合不会影响已插入的副本。
                </p>
              </section>
              <section className="component-block">
                <h3 className="component-block__title">
                  {`组成 · ${body.nodes.length + (body.shell === undefined ? 0 : 1)} 个节点`}
                </h3>
                <ol className="component-fragment__outline">
                  {body.shell === undefined ? null : (
                    <li data-shell="true">
                      <strong>{body.shell.name ?? '外壳'}</strong>
                      <span className="component-hint"> 外壳</span>
                    </li>
                  )}
                  {body.nodes.map((node, index) => (
                    <li
                      key={`${node.key}:${index}`}
                      data-nested={String(node.parent !== undefined || body.shell !== undefined)}
                    >
                      <span>{node.name ?? '（未命名）'}</span>
                      <span className="component-hint">{` ${node.materialType}`}</span>
                    </li>
                  ))}
                </ol>
                <p className="component-hint">
                  在左侧画布里直接编辑：拖入物料、改属性、调层级。组合的边界是全部组件的包围盒。
                </p>
              </section>
              <section className="component-block" data-fragment-audit="">
                <h3 className="component-block__title">
                  {findings.length === 0
                    ? '体检通过'
                    : `体检 ${errors} 错误 · ${findings.length - errors} 警告`}
                </h3>
                <ul className="component-problems__list">
                  {findings.map((finding, index) => (
                    <li
                      className="component-problems__item"
                      data-severity={finding.severity}
                      key={`${finding.rule}:${index}`}
                    >
                      <span className="component-problems__severity">
                        {finding.severity === 'error' ? '错误' : '警告'}
                      </span>
                      <span className="component-problems__message">{finding.message}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </aside>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

/** 组合画布里的全部根组件（连同后代）提取为分片：单个可容纳子节点的根成为外壳。 */
function extract(element: BaseScreenDesignerElement): ScreenParseResult<BaseScreenFragmentBody> {
  const document = element.getDocument();
  const roots = (document?.components ?? [])
    .filter((component) => component.parentId === null)
    .map((component) => component.id);
  if (roots.length === 0) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'AUTHORING_SOURCE_INVALID',
          path: [],
          message: '画布是空的：至少放一个组件。',
        },
      ],
    };
  }
  return element.createComponentFragment(roots);
}

function canvasSizeState(
  body: BaseScreenFragmentBody,
  catalog: {
    get(type: string): { readonly manifest: { readonly defaultSize: ScreenSize } } | undefined;
  },
): ScreenSize {
  const entries = [...(body.shell === undefined ? [] : [body.shell]), ...body.nodes];
  let width = 0;
  let height = 0;
  for (const entry of entries) {
    const size = entry.size ??
      catalog.get(entry.materialType)?.manifest.defaultSize ?? { width: 80, height: 32 };
    width = Math.max(width, (entry.offset?.x ?? 0) + size.width);
    height = Math.max(height, (entry.offset?.y ?? 0) + size.height);
  }
  return {
    width: Math.max(MIN_CANVAS.width, Math.ceil(width + CANVAS_MARGIN * 2)),
    height: Math.max(MIN_CANVAS.height, Math.ceil(height + CANVAS_MARGIN * 2)),
  };
}

function emptyDocument(size: ScreenSize): ScreenDocument {
  return {
    canvas: { width: size.width, height: size.height, backgroundColor: '#0b1020' },
    components: [],
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

/** 组合画布的项目适配器：文档只在内存里（保存走组合自己的「保存」，不是一张大屏）。 */
function createMemoryProjectAdapter(initial: ScreenDocument): ScreenProjectAdapter {
  let document = initial;
  let revision = 1;
  const envelope = (): ScreenProjectEnvelope => ({
    projectId: PROJECT_ID,
    revision: String(revision),
    name: '组合画布',
    description: null,
    document,
    metadata: {},
  });
  return {
    capabilities: { publish: false },
    load: async () => ({ ok: true, value: envelope(), diagnostics: [] }),
    save: async (request) => {
      document = request.document;
      revision += 1;
      return { ok: true, value: envelope(), diagnostics: [] };
    },
  };
}
