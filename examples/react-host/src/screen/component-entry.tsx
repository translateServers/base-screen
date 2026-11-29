import type { BaseScreenDesignerElement } from 'base-screen';
import {
  BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT,
  type BaseScreenFragmentSaveRequestEventDetail,
  baseScreenDesignerLeftPanelSlotName,
} from 'base-screen/designer';
import { auditBaseScreenFragment, hasBaseScreenAuthoringErrors } from 'base-screen/plugins';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { showToast } from '../components/toast';
import { trapModalFocus } from '../lib/modal-focus';
import {
  createFragmentId,
  loadHostFragmentDefinitions,
  rememberComponentReturn,
  saveFragmentDefinition,
} from './component-library';
import { loadHostRuntime } from './host-runtime';

/**
 * 大屏编辑页里的组件库入口（ADR-0106 §2.2 / brief P4）。取代 ADR-0105 的右下角悬浮工坊：
 *
 * - 物料库里的组合来自后端（宿主预置的「指标卡」只读排在最前），原子组件经 `host-runtime` 照常装载；
 * - 设计器右键「存为组合」只派发保存请求：这里弹一个只填名称与分类的对话框，存到后端后刷新物料库；
 * - 左栏「组件库」分组：一句说明 + 「管理组件」，跳到 `#/components` 并记住返回线索。
 *
 * 面板挂在设计器 light DOM 的 slot 上，内容由 React 渲染；对话框与提示挂在 body，
 * 不进入设计器的 Shadow DOM。
 */
export const HOST_COMPONENT_LIBRARY_GROUP_ID = 'components';

export function HostComponentEntry({
  designer,
  screenId,
}: {
  readonly designer: BaseScreenDesignerElement;
  readonly screenId: string;
}): React.ReactElement {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'host-component-entry bs-host';
    element.slot = baseScreenDesignerLeftPanelSlotName(HOST_COMPONENT_LIBRARY_GROUP_ID);
    element.dataset.hostComponentEntry = '';
    return element;
  });
  const [request, setRequest] = useState<BaseScreenFragmentSaveRequestEventDetail | undefined>();
  const [editLink, setEditLink] = useState<string | undefined>();

  useEffect(() => {
    designer.append(host);
    return () => host.remove();
  }, [designer, host]);

  useEffect(() => {
    let disposed = false;
    const refresh = async (): Promise<void> => {
      const definitions = await loadHostFragmentDefinitions();
      if (!disposed) designer.materialLibraryFragments = definitions;
    };
    void refresh();
    return () => {
      disposed = true;
    };
  }, [designer]);

  useEffect(() => {
    const onSaveRequest = (event: Event): void => {
      setRequest((event as CustomEvent<BaseScreenFragmentSaveRequestEventDetail>).detail);
    };
    designer.addEventListener(BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT, onSaveRequest);
    return () => {
      designer.removeEventListener(BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT, onSaveRequest);
      for (const node of document.querySelectorAll(
        '[data-host-component-dialog], .host-component-toast-link',
      )) {
        node.remove();
      }
    };
  }, [designer]);

  useEffect(() => {
    if (editLink === undefined) return;
    const timer = window.setTimeout(() => setEditLink(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [editLink]);

  const openLibrary = (): void => {
    rememberComponentReturn(`#/screens/${encodeURIComponent(screenId)}/edit`);
    window.location.hash = '#/components';
  };

  return (
    <>
      {createPortal(
        <>
          <p className="host-component-entry__intro">
            在线组件与组合已经在物料库里，可以直接拖入画布。到组件库制作新组件、修改或下架已有组件。
          </p>
          <button
            type="button"
            className="host-component-entry__button"
            data-host-component-manage=""
            onClick={openLibrary}
          >
            管理组件
          </button>
          <p className="host-component-entry__tip">
            提示：在画布上选中几个组件，右键「存为组合」，即可存进组件库。
          </p>
        </>,
        host,
      )}
      {request === undefined
        ? null
        : createPortal(
            <SaveFragmentDialog
              detail={request}
              onClose={() => setRequest(undefined)}
              onSaved={(id, name) => {
                setRequest(undefined);
                void loadHostFragmentDefinitions().then((definitions) => {
                  designer.materialLibraryFragments = definitions;
                });
                showToast(`组合「${name}」已保存到组件库`, 'success');
                setEditLink(id);
              }}
            />,
            document.body,
          )}
      {editLink === undefined
        ? null
        : createPortal(
            <button
              type="button"
              className="host-component-toast-link bs-host"
              onClick={() => {
                rememberComponentReturn(`#/screens/${encodeURIComponent(screenId)}/edit`);
                window.location.hash = `#/components/fragment/${encodeURIComponent(editLink)}`;
                setEditLink(undefined);
              }}
            >
              在组件库中编辑这个组合 →
            </button>,
            document.body,
          )}
    </>
  );
}

function SaveFragmentDialog({
  detail,
  onClose,
  onSaved,
}: {
  readonly detail: BaseScreenFragmentSaveRequestEventDetail;
  readonly onClose: () => void;
  readonly onSaved: (id: string, name: string) => void;
}): React.ReactElement {
  const [name, setName] = useState(
    detail.suggestedName.trim() === '' ? '我的组合' : detail.suggestedName,
  );
  const [category, setCategory] = useState('我的组合');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    return trapModalFocus(element, {
      initialFocus: 'input',
      onEscape: () => {
        if (!busy) onClose();
      },
    });
  }, [busy, onClose]);

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') {
      setStatus('请填写名称。');
      return;
    }
    setBusy(true);
    const id = createFragmentId();
    const definition = {
      id,
      name: trimmed,
      category: category.trim() || '我的组合',
      keywords: [trimmed],
      ...detail.fragment,
    };
    const runtime = await loadHostRuntime();
    const findings = auditBaseScreenFragment(definition, runtime.catalog);
    if (hasBaseScreenAuthoringErrors(findings)) {
      setStatus(findings.find((item) => item.severity === 'error')?.message ?? '组合不合规。');
      setBusy(false);
      return;
    }
    const saved = await saveFragmentDefinition({ definition, revision: undefined });
    if (!saved.ok) {
      setStatus(`保存失败：${saved.message}`);
      setBusy(false);
      return;
    }
    onSaved(id, trimmed);
  };

  return (
    <div className="host-component-dialog bs-host" data-host-component-dialog="">
      <form
        ref={panel}
        className="host-component-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-label="存为组合"
        onSubmit={(event) => void submit(event)}
      >
        <h2>存为组合</h2>
        <label className="host-component-dialog__row">
          <span>名称</span>
          <input
            type="text"
            maxLength={64}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="host-component-dialog__row">
          <span>分类</span>
          <input
            type="text"
            maxLength={64}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          />
        </label>
        <p className="host-component-dialog__note">
          {detail.diagnostics.length > 0
            ? `有 ${detail.diagnostics.length} 项不会随组合保存（例如条件样式、锁定状态）。`
            : '保存后出现在物料库与组件库；插入时展开为普通组件。'}
        </p>
        <p className="host-component-dialog__status" role="status">
          {status}
        </p>
        <div className="host-component-dialog__actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button type="submit" data-primary="true" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </div>
  );
}
