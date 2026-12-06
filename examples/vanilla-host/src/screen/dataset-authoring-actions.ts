import type { BaseScreenDesignerElement } from 'base-screen';
import type { ScreenDataSource } from 'base-screen/contracts';

/**
 * 示例宿主的「处理与刷新」接线。
 *
 * 引擎把过滤器与代码编辑当作宿主动作派发（configure-filter / open-code-editor），
 * 自己不开界面。示例宿主用一个小对话框接住这两个动作，并通过 replace-data-sources
 * 写回文档：一次命令、可撤销，和宿主编辑其他文档字段走同一条事务路径。
 */
interface DatasetAuthoringActionDetail {
  readonly action: string;
  readonly componentId?: string | null;
}

export function attachDatasetAuthoringActions(
  designer: BaseScreenDesignerElement,
): () => void {
  const onAction = (event: Event): void => {
    const detail = (event as CustomEvent<DatasetAuthoringActionDetail>).detail;
    if (detail === undefined) return;
    const componentId = detail.componentId;
    if (componentId === null || componentId === undefined) return;
    if (detail.action !== 'configure-filter' && detail.action !== 'open-code-editor') return;
    const instance = readInstance(designer, componentId);
    if (instance === undefined) return;
    if (detail.action === 'configure-filter') openFilterDialog(designer, instance);
    else openCodeDialog(designer, instance);
  };
  designer.addEventListener('base-screen-dataset-authoring-action', onAction);
  return () => designer.removeEventListener('base-screen-dataset-authoring-action', onAction);
}

function readInstance(
  designer: BaseScreenDesignerElement,
  componentId: string,
): ScreenDataSource | undefined {
  const screenDocument = designer.document;
  if (screenDocument === undefined) return undefined;
  const component = screenDocument.components.find((candidate) => candidate.id === componentId);
  const reference = component?.dataValue;
  if (reference === null || reference === undefined || reference.kind !== 'data-source-field') {
    return undefined;
  }
  return screenDocument.dataSources?.find((instance) => instance.id === reference.dataSourceId);
}

function replaceInstance(designer: BaseScreenDesignerElement, next: ScreenDataSource): boolean {
  const screenDocument = designer.document;
  if (screenDocument === undefined) return false;
  const dataSources = (screenDocument.dataSources ?? []).map((instance) =>
    instance.id === next.id ? next : instance,
  );
  const result = designer.executeCommand({ type: 'replace-data-sources', dataSources });
  if (!result.ok) {
    window.alert(result.diagnostics[0]?.message ?? '保存数据源配置失败。');
    return false;
  }
  return true;
}

function openFilterDialog(designer: BaseScreenDesignerElement, instance: ScreenDataSource): void {
  openEditorDialog(designer, {
    title: '配置过滤器',
    hint: '填写宿主提供的处理器 ID；留空表示不配置。保存后，所有引用该数据源实例的组件都会生效。',
    multiline: false,
    value: instance.processorId ?? '',
    onSave: (raw) => {
      const processorId = raw.trim();
      if (processorId.length > 256) {
        window.alert('过滤器 ID 最多 256 个字符。');
        return false;
      }
      const next = { ...instance } as {
        -readonly [Key in keyof ScreenDataSource]: ScreenDataSource[Key];
      };
      if (processorId === '') delete next.processorId;
      else next.processorId = processorId;
      return replaceInstance(designer, next);
    },
  });
}

function openCodeDialog(designer: BaseScreenDesignerElement, instance: ScreenDataSource): void {
  openEditorDialog(designer, {
    title: '编辑数据源配置',
    hint: '直接编辑数据源实例 JSON。保存后立即应用，并可通过撤销恢复；实例 id 不可修改。',
    multiline: true,
    value: JSON.stringify(instance, null, 2),
    onSave: (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        window.alert('JSON 语法无效。');
        return false;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        window.alert('数据源实例必须是一个对象。');
        return false;
      }
      const next = parsed as ScreenDataSource;
      if (next.id !== instance.id) {
        window.alert('不能修改数据源实例 id。');
        return false;
      }
      return replaceInstance(designer, next);
    },
  });
}

interface EditorDialogOptions {
  readonly title: string;
  readonly hint: string;
  readonly multiline: boolean;
  readonly value: string;
  readonly onSave: (value: string) => boolean;
}

function openEditorDialog(designer: BaseScreenDesignerElement, options: EditorDialogOptions): void {
  const light = designer.getAttribute('theme') === 'light';
  const palette = light
    ? {
        background: '#ffffff',
        text: '#1b1b1b',
        muted: '#6b6b6b',
        field: '#f5f5f5',
        border: 'rgba(0, 0, 0, 0.16)',
        accent: '#2563eb',
        accentText: '#ffffff',
      }
    : {
        background: '#1c1c1c',
        text: '#f3f3f3',
        muted: '#9b9b9b',
        field: '#111111',
        border: 'rgba(255, 255, 255, 0.16)',
        accent: '#5297fc',
        accentText: '#ffffff',
      };

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', options.title);
  dialog.style.cssText = [
    'padding:0',
    'border:0',
    'border-radius:12px',
    `background:${palette.background}`,
    `color:${palette.text}`,
    'width:min(720px, calc(100vw - 32px))',
    'max-height:calc(100vh - 48px)',
    'overflow:auto',
    'box-shadow:0 24px 80px rgba(0, 0, 0, 0.38)',
  ].join(';');

  const body = document.createElement('div');
  body.style.cssText = 'display:grid;gap:12px;padding:20px;';

  const title = document.createElement('h2');
  title.textContent = options.title;
  title.style.cssText = 'margin:0;font:600 15px/1.4 system-ui, sans-serif;';
  body.append(title);

  const hint = document.createElement('p');
  hint.textContent = options.hint;
  hint.style.cssText = `margin:0;color:${palette.muted};font:11px/1.6 system-ui, sans-serif;`;
  body.append(hint);

  const control = options.multiline
    ? document.createElement('textarea')
    : document.createElement('input');
  control.value = options.value;
  control.spellcheck = false;
  control.style.cssText = [
    'width:100%',
    'box-sizing:border-box',
    'padding:8px 10px',
    'border-radius:6px',
    `border:1px solid ${palette.border}`,
    `background:${palette.field}`,
    `color:${palette.text}`,
    options.multiline
      ? 'min-height:320px;resize:vertical;font:12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;'
      : 'min-height:30px;font:13px/1.4 system-ui, sans-serif;',
    'outline:none',
  ].join(';');
  body.append(control);

  const footer = document.createElement('div');
  footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
  const createButton = (label: string, primary: boolean): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = [
      'min-height:30px',
      'padding:0 12px',
      'border-radius:6px',
      `border:1px solid ${primary ? 'transparent' : palette.border}`,
      `background:${primary ? palette.accent : 'transparent'}`,
      `color:${primary ? palette.accentText : palette.text}`,
      'font:12px/1 system-ui, sans-serif',
      'cursor:pointer',
    ].join(';');
    return button;
  };
  const cancel = createButton('取消', false);
  const save = createButton('保存', true);
  footer.append(cancel, save);
  body.append(footer);
  dialog.append(body);

  const submit = (): void => {
    if (options.onSave(control.value)) dialog.close();
  };
  cancel.addEventListener('click', () => dialog.close());
  save.addEventListener('click', submit);
  control.onkeydown = (event) => {
    if (event.key !== 'Enter') return;
    if (options.multiline && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    submit();
  };
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  control.select();
}
