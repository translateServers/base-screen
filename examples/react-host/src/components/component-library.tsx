import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDateTime } from '../lib/format';
import { trapModalFocus } from '../lib/modal-focus';
import {
  ATOMIC_COMPONENT_TEMPLATES,
  type AtomicComponentItem,
  type ComponentItem,
  type ComponentLibrarySnapshot,
  clearComponentReturn,
  createAtomicComponentType,
  createFragmentId,
  deleteAtomicComponent,
  deleteFragment,
  draftAtomicComponentWithAgent,
  draftIsolatedAtomicComponentWithAgent,
  loadComponentLibrary,
  readComponentReturn,
  saveAtomicDraft,
  saveFragmentDefinition,
  setAtomicVisibility,
} from '../screen/component-library';
import { renderCover, renderFragmentCover } from '../screen/component-preview';
import { loadHostRuntime } from '../screen/host-runtime';
import type { ComponentScreenReferenceShape } from '../types';
import { AppShell } from './app-shell';
import { showToast } from './toast';

/**
 * 组件库（ADR-0106 §2.2 / brief P1）：案例项目的一级页面，与大屏、数据源、素材同级。
 *
 * 原子组件与组合同库混排（ADR-0100 决议 3），按类型 / 状态筛选；删除被引用的原子组件由后端阻断，
 * 页面列出引用它的大屏并建议下架。编辑在两个全页编辑器里进行，这一页只做浏览与管理。
 */
type KindFilter = 'all' | 'atomic' | 'fragment';
type StatusFilter = 'all' | 'listed' | 'unlisted' | 'unpublished' | 'draft';
type Layout = 'grid' | 'list';

const KIND_FILTERS: readonly { readonly id: KindFilter; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'atomic', label: '原子组件' },
  { id: 'fragment', label: '组合' },
];
const STATUS_FILTERS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: 'all', label: '全部状态' },
  { id: 'listed', label: '已上架' },
  { id: 'unlisted', label: '已下架' },
  { id: 'unpublished', label: '未发布' },
  { id: 'draft', label: '有未发布改动' },
];
const LAYOUT_KEY = 'base-screen.host.component-library.layout';

export function ComponentLibraryPage(): React.ReactElement {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<ComponentLibrarySnapshot | undefined>();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [layout, setLayout] = useState<Layout>(readLayout);
  const [pendingDelete, setPendingDelete] = useState<string | undefined>();
  const [blocked, setBlocked] = useState<
    | { readonly key: string; readonly references: readonly ComponentScreenReferenceShape[] }
    | undefined
  >();
  const [busy, setBusy] = useState<string | undefined>();
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const catalog = useRef<Awaited<ReturnType<typeof loadHostRuntime>>['catalog'] | undefined>(
    undefined,
  );

  const load = useCallback(async (): Promise<void> => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setStatus((current) => (current === 'ready' ? 'ready' : 'loading'));
    const [result, runtime] = await Promise.all([
      loadComponentLibrary(next.signal),
      loadHostRuntime().catch(() => undefined),
    ]);
    if (next.signal.aborted) return;
    catalog.current = runtime?.catalog;
    if (!result.ok) {
      setStatus('error');
      setError(result.diagnostics[0]?.message ?? '组件库读取失败。');
      return;
    }
    setSnapshot(result.value);
    setStatus('ready');
  }, []);

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);

  const returnTarget = readComponentReturn();

  const items = useMemo((): readonly ComponentItem[] => {
    if (snapshot === undefined) return [];
    const needle = query.trim().toLocaleLowerCase();
    const all: ComponentItem[] = [
      ...(kind === 'fragment' ? [] : snapshot.atomic),
      ...(kind === 'atomic' ? [] : snapshot.fragments),
    ];
    return all.filter((item) => {
      if (statusFilter !== 'all') {
        if (item.kind === 'fragment') return false;
        if (statusFilter === 'draft' ? !item.hasDraft : item.status !== statusFilter) {
          return false;
        }
      }
      if (needle === '') return true;
      return [item.name, item.category, ...item.keywords].some((text) =>
        text.toLocaleLowerCase().includes(needle),
      );
    });
  }, [snapshot, kind, statusFilter, query]);

  const withBusy = async (key: string, work: () => Promise<void>): Promise<void> => {
    if (busy !== undefined) return;
    setBusy(key);
    try {
      await work();
    } finally {
      setBusy(undefined);
    }
  };

  const openItem = (item: ComponentItem): void => {
    navigate(
      item.kind === 'atomic'
        ? `/components/atomic/${encodeURIComponent(item.type)}`
        : `/components/fragment/${encodeURIComponent(item.id)}`,
    );
  };

  const toggleVisibility = (item: AtomicComponentItem, visible: boolean): Promise<void> =>
    withBusy(item.type, async () => {
      if (item.pkg === undefined) return;
      const result = await setAtomicVisibility(item.pkg, visible);
      if (!result.ok) {
        showToast(`${visible ? '上架' : '下架'}失败：${result.message}`, 'error');
        return;
      }
      showToast(
        visible ? `「${item.name}」已上架` : `「${item.name}」已下架：已有大屏照常渲染`,
        'success',
      );
      await load();
    });

  const duplicate = (item: ComponentItem): Promise<void> =>
    withBusy(itemKey(item), async () => {
      if (item.kind === 'atomic') {
        if (item.working === undefined) {
          showToast('源码无法读取，不能复制。', 'error');
          return;
        }
        const name = `${item.name} 副本`;
        const type = createAtomicComponentType(item.type.slice('host.online.'.length));
        const saved = await saveAtomicDraft({
          type,
          source: { ...item.working, spec: { ...item.working.spec, type, name } },
          revision: 0,
        });
        if (!saved.ok) {
          showToast(`复制失败：${saved.message}`, 'error');
          return;
        }
        navigate(`/components/atomic/${encodeURIComponent(type)}`);
        return;
      }
      const id = createFragmentId();
      const saved = await saveFragmentDefinition({
        definition: { ...item.definition, id, name: `${item.name} 副本` },
        revision: undefined,
      });
      if (!saved.ok) {
        showToast(`复制失败：${saved.message}`, 'error');
        return;
      }
      navigate(`/components/fragment/${encodeURIComponent(id)}`);
    });

  const remove = (item: ComponentItem): Promise<void> =>
    withBusy(itemKey(item), async () => {
      setPendingDelete(undefined);
      if (item.kind === 'fragment') {
        const result = await deleteFragment(item.id);
        if (!result.ok) {
          showToast(`删除失败：${result.message}`, 'error');
          return;
        }
        showToast(`已删除组合「${item.name}」`, 'success');
        await load();
        return;
      }
      const result = await deleteAtomicComponent(item);
      if (!result.ok) {
        if (result.code === 'MATERIAL_IN_USE') {
          setBlocked({ key: itemKey(item), references: result.references ?? [] });
        } else {
          showToast(`删除失败：${result.message}`, 'error');
        }
        return;
      }
      showToast(`已删除「${item.name}」`, 'success');
      await load();
    });

  const total = (snapshot?.atomic.length ?? 0) + (snapshot?.fragments.length ?? 0);

  return (
    <AppShell>
      <div className="page ds-page component-library">
        <header className="list-header">
          <div className="list-header__title">
            <h1>组件库</h1>
            <p className="list-header__subtitle">
              在线制作原子组件与组合；发布后出现在所有大屏的物料库里
            </p>
          </div>
          <div className="ds-toolbar">
            {returnTarget === null ? null : (
              <a
                className="button ds-return-link"
                href={returnTarget.href}
                data-component-return=""
                onClick={() => clearComponentReturn()}
              >
                返回大屏
              </a>
            )}
            <button
              type="button"
              className="button"
              data-component-new-fragment=""
              onClick={() => navigate('/components/fragment/new')}
            >
              新建组合
            </button>
            <button
              type="button"
              className="button"
              data-component-agent-draft=""
              onClick={() => setAgentOpen(true)}
            >
              让智能体起草
            </button>
            <button
              type="button"
              className="button button--primary"
              data-component-new-atomic=""
              onClick={() => setTemplatesOpen(true)}
            >
              新建原子组件
            </button>
          </div>
        </header>

        <div className="ds-toolbar component-library__filters">
          <input
            className="field ds-toolbar__search"
            type="search"
            placeholder="搜索名称、分类、关键词"
            aria-label="搜索组件"
            data-component-search=""
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <FilterGroup
            label="按类型筛选"
            options={KIND_FILTERS}
            value={kind}
            onChange={(value) => setKind(value)}
          />
          {kind === 'fragment' ? null : (
            <FilterGroup
              label="按状态筛选"
              options={STATUS_FILTERS}
              value={statusFilter}
              onChange={(value) => setStatusFilter(value)}
            />
          )}
          <span className="component-library__spacer" />
          <FilterGroup
            label="视图"
            options={[
              { id: 'grid' as const, label: '卡片' },
              { id: 'list' as const, label: '列表' },
            ]}
            value={layout}
            onChange={(value) => {
              setLayout(value);
              writeLayout(value);
            }}
          />
        </div>

        <div className="ds-meta">
          {status !== 'ready' ? null : (
            <span data-component-total="">
              {`原子组件 ${snapshot?.atomic.length ?? 0} · 组合 ${snapshot?.fragments.length ?? 0}`}
            </span>
          )}
          {status === 'ready' && items.length !== total ? (
            <span className="ds-meta__hint">{`筛选后 ${items.length} 个`}</span>
          ) : null}
        </div>

        <div>
          {(snapshot?.warnings ?? []).length === 0 ? null : (
            <ul className="component-library__warnings" role="status">
              {(snapshot?.warnings ?? []).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="component-library__body">
          {status === 'loading' ? <LibrarySkeleton /> : null}
          {status === 'error' ? (
            <div className="error-banner" role="alert">
              <span className="error-banner__message">{error}</span>
              <button type="button" className="button" onClick={() => void load()}>
                重试
              </button>
            </div>
          ) : null}
          {status === 'ready' ? (
            <LibraryBody
              items={items}
              empty={total === 0 && query === '' && kind !== 'fragment'}
              layout={layout}
              busy={busy}
              pendingDelete={pendingDelete}
              blocked={blocked}
              catalog={catalog.current}
              onOpen={openItem}
              onAskDelete={(key) => {
                setPendingDelete(key);
                setBlocked(undefined);
              }}
              onCancelDelete={() => setPendingDelete(undefined)}
              onRemove={(item) => void remove(item)}
              onDuplicate={(item) => void duplicate(item)}
              onToggle={(item) => void toggleVisibility(item, item.status !== 'listed')}
              onClearFilters={() => {
                setQuery('');
                setKind('all');
                setStatusFilter('all');
              }}
              onOpenScreen={(screen) => navigate(`/screens/${encodeURIComponent(screen.id)}/edit`)}
              onNewFromTemplate={() => setTemplatesOpen(true)}
            />
          ) : null}
        </div>
      </div>

      {templatesOpen ? (
        <TemplatePicker
          onClose={() => setTemplatesOpen(false)}
          onPick={(template) => {
            setTemplatesOpen(false);
            navigate(`/components/atomic/new?template=${encodeURIComponent(template.id)}`);
          }}
        />
      ) : null}
      {agentOpen ? (
        <AgentDraftDialog
          onClose={() => setAgentOpen(false)}
          onDone={(type) => {
            setAgentOpen(false);
            navigate(`/components/atomic/${encodeURIComponent(type)}`);
          }}
        />
      ) : null}
    </AppShell>
  );
}

function LibraryBody({
  items,
  empty,
  layout,
  busy,
  pendingDelete,
  blocked,
  catalog,
  onOpen,
  onAskDelete,
  onCancelDelete,
  onRemove,
  onDuplicate,
  onToggle,
  onClearFilters,
  onOpenScreen,
  onNewFromTemplate,
}: {
  readonly items: readonly ComponentItem[];
  readonly empty: boolean;
  readonly layout: Layout;
  readonly busy: string | undefined;
  readonly pendingDelete: string | undefined;
  readonly blocked:
    | { readonly key: string; readonly references: readonly ComponentScreenReferenceShape[] }
    | undefined;
  readonly catalog: Parameters<typeof renderFragmentCover>[2];
  readonly onOpen: (item: ComponentItem) => void;
  readonly onAskDelete: (key: string) => void;
  readonly onCancelDelete: () => void;
  readonly onRemove: (item: ComponentItem) => void;
  readonly onDuplicate: (item: ComponentItem) => void;
  readonly onToggle: (item: AtomicComponentItem) => void;
  readonly onClearFilters: () => void;
  readonly onOpenScreen: (screen: ComponentScreenReferenceShape) => void;
  readonly onNewFromTemplate: () => void;
}): React.ReactElement {
  if (items.length === 0) {
    return (
      <div className="empty-state component-library__empty" data-component-empty="">
        <p>
          {empty
            ? '还没有在线组件。从一个模板开始，几分钟就能做出第一个。'
            : '没有符合条件的组件。'}
        </p>
        {empty ? (
          <button type="button" className="button button--primary" onClick={onNewFromTemplate}>
            从模板新建
          </button>
        ) : (
          <button type="button" className="button" onClick={onClearFilters}>
            清除筛选
          </button>
        )}
      </div>
    );
  }
  if (layout === 'grid') {
    return (
      <div className="component-grid">
        {items.map((item) => (
          <article
            className="component-card"
            data-component-key={itemKey(item)}
            key={itemKey(item)}
          >
            <Cover item={item} catalog={catalog} onOpen={onOpen} />
            <div className="component-card__body">
              <div className="component-card__head">
                <h2 className="component-card__name">{item.name}</h2>
                {badges(item)}
              </div>
              <p className="component-card__meta">{metaLine(item)}</p>
              <Actions
                item={item}
                busy={busy}
                pendingDelete={pendingDelete}
                onAskDelete={onAskDelete}
                onCancelDelete={onCancelDelete}
                onRemove={onRemove}
                onDuplicate={onDuplicate}
                onToggle={onToggle}
                onOpen={onOpen}
              />
              {blockedNotice(item, blocked, onOpenScreen)}
            </div>
          </article>
        ))}
      </div>
    );
  }
  return (
    <div className="ds-table-wrap">
      <table className="ds-table component-table">
        <thead>
          <tr>
            {['名称', '类型与状态', '分类', '引用', '更新于', '操作'].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr data-component-key={itemKey(item)} key={itemKey(item)}>
              <td>
                <button
                  type="button"
                  className="component-table__name"
                  onClick={() => onOpen(item)}
                >
                  {item.name}
                </button>
              </td>
              <td>{badges(item)}</td>
              <td>{item.category}</td>
              <td>{item.kind === 'atomic' ? `${item.references.length} 张大屏` : '—'}</td>
              <td>{item.updatedAt === '' ? '预置' : formatDateTime(item.updatedAt)}</td>
              <td className="ds-actions">
                <Actions
                  item={item}
                  busy={busy}
                  pendingDelete={pendingDelete}
                  onAskDelete={onAskDelete}
                  onCancelDelete={onCancelDelete}
                  onRemove={onRemove}
                  onDuplicate={onDuplicate}
                  onToggle={onToggle}
                  onOpen={onOpen}
                />
                {blockedNotice(item, blocked, onOpenScreen)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cover({
  item,
  catalog,
  onOpen,
}: {
  readonly item: ComponentItem;
  readonly catalog: Parameters<typeof renderFragmentCover>[2];
  readonly onOpen: (item: ComponentItem) => void;
}): React.ReactElement {
  const box = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    if (item.kind === 'fragment') {
      renderFragmentCover(element, item.definition, catalog);
    } else {
      void renderCover(element, item.working);
    }
    return () => element.replaceChildren();
  }, [item, catalog]);
  return (
    <button
      ref={box}
      type="button"
      className="component-cover"
      aria-label={`编辑「${item.name}」`}
      onClick={() => onOpen(item)}
    />
  );
}

function Actions({
  item,
  busy,
  pendingDelete,
  onAskDelete,
  onCancelDelete,
  onRemove,
  onDuplicate,
  onToggle,
  onOpen,
}: {
  readonly item: ComponentItem;
  readonly busy: string | undefined;
  readonly pendingDelete: string | undefined;
  readonly onAskDelete: (key: string) => void;
  readonly onCancelDelete: () => void;
  readonly onRemove: (item: ComponentItem) => void;
  readonly onDuplicate: (item: ComponentItem) => void;
  readonly onToggle: (item: AtomicComponentItem) => void;
  readonly onOpen: (item: ComponentItem) => void;
}): React.ReactElement {
  const key = itemKey(item);
  const disabled = busy !== undefined;
  if (pendingDelete === key) {
    return (
      <div className="component-card__actions">
        <span className="component-card__confirm">
          {item.kind === 'fragment' ? '已插入大屏的组合不受影响' : '删除后不可恢复'}
        </span>
        <button
          type="button"
          className="button button--danger"
          data-component-confirm-delete=""
          onClick={() => onRemove(item)}
        >
          确认删除
        </button>
        <button type="button" className="button" onClick={onCancelDelete}>
          取消
        </button>
      </div>
    );
  }
  const preset = item.kind === 'fragment' && item.preset;
  return (
    <div className="component-card__actions">
      <button type="button" className="button" onClick={() => onOpen(item)}>
        {preset ? '查看' : '编辑'}
      </button>
      {item.kind === 'atomic' && item.pkg !== undefined ? (
        <button type="button" className="button" disabled={disabled} onClick={() => onToggle(item)}>
          {item.status === 'listed' ? '下架' : '上架'}
        </button>
      ) : null}
      <button
        type="button"
        className="button"
        disabled={disabled}
        onClick={() => onDuplicate(item)}
      >
        复制
      </button>
      {preset ? null : (
        <button
          type="button"
          className="button button--danger"
          disabled={disabled}
          onClick={() => onAskDelete(key)}
        >
          删除
        </button>
      )}
    </div>
  );
}

function blockedNotice(
  item: ComponentItem,
  blocked:
    | { readonly key: string; readonly references: readonly ComponentScreenReferenceShape[] }
    | undefined,
  onOpenScreen: (screen: ComponentScreenReferenceShape) => void,
): React.ReactElement | null {
  if (blocked === undefined || blocked.key !== itemKey(item)) return null;
  return (
    <div className="component-card__blocked" role="alert">
      <p>{`仍被 ${blocked.references.length} 张大屏引用，不能删除。可以先下架：物料库不再显示，已有大屏照常渲染。`}</p>
      <ul className="ds-ref-list">
        {blocked.references.map((screen) => (
          <li className="ds-ref-list__item" key={screen.id}>
            <button
              type="button"
              className="ds-ref-list__link"
              onClick={() => onOpenScreen(screen)}
            >
              {screen.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FilterGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}): React.ReactElement {
  return (
    <div className="ds-toolbar__filters" role="group" aria-label={label}>
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            className={`button ds-filter${active ? ' ds-filter--active' : ''}`}
            data-filter-value={option.id}
            aria-pressed={active}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function LibrarySkeleton(): React.ReactElement {
  return (
    <div className="component-grid">
      {Array.from({ length: 6 }, (_, index) => (
        <article
          key={index}
          className="component-card component-card--skeleton"
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

function TemplatePicker({
  onClose,
  onPick,
}: {
  readonly onClose: () => void;
  readonly onPick: (template: (typeof ATOMIC_COMPONENT_TEMPLATES)[number]) => void;
}): React.ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    return trapModalFocus(element, {
      initialFocus: '[data-component-template]',
      onEscape: onClose,
    });
  }, [onClose]);
  return (
    <div
      className="ds-overlay"
      data-component-templates=""
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        className="ds-dialog component-template-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择模板"
      >
        <h2 className="ds-dialog__title">从模板新建原子组件</h2>
        <p className="ds-desc">模板都已符合组件范式；进入编辑器后可以改可调项、数据与代码。</p>
        <div className="component-template-grid">
          {ATOMIC_COMPONENT_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className="component-template"
              data-component-template={template.id}
              onClick={() => onPick(template)}
            >
              <TemplateCover template={template} />
              <strong>{template.name}</strong>
              <span className="component-template__hint">{template.hint}</span>
            </button>
          ))}
        </div>
        <div className="ds-dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

function TemplateCover({
  template,
}: {
  readonly template: (typeof ATOMIC_COMPONENT_TEMPLATES)[number];
}): React.ReactElement {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    void renderCover(element, template.build('host.online.template-preview'));
    return () => element.replaceChildren();
  }, [template]);
  return <span ref={box} className="component-template__cover" />;
}

function AgentDraftDialog({
  onClose,
  onDone,
}: {
  readonly onClose: () => void;
  readonly onDone: (type: string) => void;
}): React.ReactElement {
  const [draftKind, setDraftKind] = useState<'template' | 'isolated'>('template');
  const [instruction, setInstruction] = useState('');
  const [status, setStatus] = useState('');
  const [tone, setTone] = useState<'info' | 'error'>('info');
  const [findings, setFindings] = useState<
    readonly { readonly rule: string; readonly message: string }[]
  >([]);
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    return trapModalFocus(element, {
      initialFocus: '[data-component-agent-input]',
      onEscape: onClose,
    });
  }, [onClose]);
  useEffect(() => () => controller.current?.abort(), []);

  const run = async (): Promise<void> => {
    const text = instruction.trim();
    if (text.length < 2) {
      setTone('error');
      setStatus('先用一句话说说要什么组件。');
      return;
    }
    controller.current = new AbortController();
    setRunning(true);
    setFindings([]);
    const draft =
      draftKind === 'template'
        ? draftAtomicComponentWithAgent
        : draftIsolatedAtomicComponentWithAgent;
    const result = await draft({
      instruction: text,
      signal: controller.current.signal,
      onProgress: ({ phase, round }) =>
        setStatus(
          phase === 'drafting'
            ? '智能体起草中…（一般要半分钟到一分钟）'
            : phase === 'trial'
              ? '体检通过，沙箱里试运行中…'
              : `体检或试运行没通过，智能体第 ${round} 轮修复中…`,
        ),
    });
    controller.current = undefined;
    setRunning(false);
    if (result.ok) {
      const rounds = result.outcome.repairRounds;
      const warnings = result.outcome.findings.length;
      const suggestReason =
        'suggestReason' in result.outcome && typeof result.outcome.suggestReason === 'string'
          ? result.outcome.suggestReason
          : '';
      const suggest =
        'suggestTemplate' in result.outcome && result.outcome.suggestTemplate === true
          ? `；智能体觉得这个用模板物料（L2）就能表达${suggestReason === '' ? '' : `（${suggestReason}）`}，仅供参考`
          : '';
      showToast(
        `已起草并存为草稿${rounds > 0 ? `（修复 ${rounds} 轮）` : ''}${warnings > 0 ? `，${warnings} 条警告` : ''}：看过再发布${suggest}`,
        'success',
      );
      onDone(result.type);
      return;
    }
    setTone('error');
    setStatus(result.message);
    const errors = (result.outcome?.findings ?? []).filter((item) => item.severity === 'error');
    setFindings(errors.slice(0, 8));
  };

  return (
    <div
      className="ds-overlay"
      data-component-agent-dialog=""
      onClick={(event) => {
        if (event.target === event.currentTarget && !running) onClose();
      }}
    >
      <div
        ref={panel}
        className="ds-dialog component-agent-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="让智能体起草组件"
      >
        <h2 className="ds-dialog__title">让智能体起草原子组件</h2>
        <div className="ds-toolbar__filters" role="group" aria-label="起草哪一种">
          {[
            { id: 'template' as const, label: '模板物料（L2）' },
            { id: 'isolated' as const, label: '代码组件（隔离）' },
          ].map((option) => (
            <button
              key={option.id}
              type="button"
              className={`button ds-filter${draftKind === option.id ? ' ds-filter--active' : ''}`}
              aria-pressed={draftKind === option.id}
              disabled={running}
              onClick={() => setDraftKind(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="ds-desc">
          {draftKind === 'template'
            ? '智能体只写组件规格与受限图元模板，不写代码；结果存成草稿，体检与发布仍由你决定。'
            : '智能体写组件规格与组件代码，代码只在沙箱里跑；每轮都会在沙箱里试运行一次，比模板慢一些；结果存成草稿，体检、试运行与发布仍由你决定。'}
        </p>
        <label className="ds-field">
          <span>要什么组件</span>
          <textarea
            className="ds-field__area component-agent__input"
            rows={3}
            maxLength={300}
            placeholder="例如：环形进度，中间显示百分比，超过 90 变红"
            data-component-agent-input=""
            value={instruction}
            disabled={running}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void run();
            }}
          />
        </label>
        <p
          className="component-agent__status"
          role="status"
          aria-live="polite"
          data-component-agent-status=""
          data-tone={tone}
        >
          {status}
        </p>
        <ul className="component-agent__findings" data-component-agent-findings="">
          {findings.map((item) => (
            <li key={`${item.rule}:${item.message}`} data-rule={item.rule}>
              <span className="component-agent__rule">{item.rule}</span>
              <span>{item.message}</span>
            </li>
          ))}
        </ul>
        <div className="ds-dialog__actions">
          <button type="button" className="button" disabled={running} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="button button--primary"
            data-component-agent-submit=""
            disabled={running}
            onClick={() => void run()}
          >
            起草
          </button>
        </div>
      </div>
    </div>
  );
}

function itemKey(item: ComponentItem): string {
  return item.kind === 'atomic' ? `atomic:${item.type}` : `fragment:${item.id}`;
}

function badges(item: ComponentItem): React.ReactElement[] {
  const kind = (
    <span className={`ds-badge component-badge component-badge--${item.kind}`} key="kind">
      {item.kind === 'atomic' ? '原子' : '组合'}
    </span>
  );
  if (item.kind === 'fragment') {
    return item.preset
      ? [
          kind,
          <span className="ds-badge ds-badge--draft" key="preset">
            预置
          </span>,
        ]
      : [kind];
  }
  const status =
    item.status === 'listed' ? (
      <span className="ds-badge ds-badge--ready" key="status">
        已上架
      </span>
    ) : (
      <span className="ds-badge ds-badge--draft" key="status">
        {item.status === 'unlisted' ? '已下架' : '未发布'}
      </span>
    );
  return item.hasDraft && item.status !== 'unpublished'
    ? [
        kind,
        status,
        <span className="ds-badge component-badge--changed" key="changed">
          有未发布改动
        </span>,
      ]
    : [kind, status];
}

function metaLine(item: ComponentItem): string {
  const parts = [item.category];
  if (item.kind === 'atomic') parts.push(`被 ${item.references.length} 张大屏引用`);
  else if (!item.preset) parts.push('插入后展开，不随修改更新');
  if (item.updatedAt !== '') parts.push(formatDateTime(item.updatedAt));
  return parts.join(' · ');
}

function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function writeLayout(layout: Layout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // 只是少了一次记忆。
  }
}
