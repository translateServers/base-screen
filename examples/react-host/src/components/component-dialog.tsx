import type React from 'react';
import { useEffect, useRef } from 'react';
import { trapModalFocus } from '../lib/modal-focus';

/**
 * 组件库的宿主对话框：确认 / 危险操作 / L3 发布前审核。
 *
 * 三个页面共用同一层 `ds-overlay` + `ds-dialog` 原语；Escape 与焦点陷阱走宿主自己的
 * `trapModalFocus`，与数据源、素材页的弹层行为一致。这里的文案与 DOM 钩子
 * （`data-component-dialog`、`data-component-dialog-confirm`、`data-component-review-*`）
 * 三端同名，冒烟与读屏都按同一契约判断。
 */
export interface ConfirmDialogOptions {
  readonly title: string;
  readonly lines: readonly string[];
  readonly confirm: string;
  readonly danger?: boolean;
  readonly cancel?: boolean;
  readonly links?: readonly { readonly label: string; readonly run: () => void }[];
  /** 只读查看差异时附带的代码改动；不带就不显示。 */
  readonly diff?: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
}

type DiffLine = { readonly kind: 'same' | 'add' | 'remove'; readonly text: string };

/** 只显示改动附近 2 行，中间折叠成一行省略号。 */
function trimDiff(lines: readonly DiffLine[]): readonly (DiffLine & { readonly gap: boolean })[] {
  const keep = lines.map((_line, index) =>
    lines.slice(Math.max(0, index - 2), index + 3).some((near) => near.kind !== 'same'),
  );
  const result: (DiffLine & { readonly gap: boolean })[] = [];
  lines.forEach((line, index) => {
    if (keep[index] === true) {
      result.push({ kind: line.kind, text: line.text, gap: false });
    } else if (index > 0 && keep[index - 1] === true) {
      result.push({ kind: 'same', text: '  …', gap: true });
    }
  });
  return result;
}

function DiffBlock({
  diff,
  hook,
  heading,
}: {
  readonly diff: readonly DiffLine[];
  readonly hook: string;
  readonly heading?: string;
}): React.ReactElement {
  const added = diff.filter((line) => line.kind === 'add').length;
  const removed = diff.filter((line) => line.kind === 'remove').length;
  return (
    <>
      <h3 className="component-review__heading">
        {heading ?? `代码改动（+${added} / -${removed} 行）`}
      </h3>
      {added + removed === 0 ? (
        <p className="component-hint">代码与已发布版本相同。</p>
      ) : (
        <pre className="component-review__diff" {...{ [hook]: '' }}>
          {trimDiff(diff).map((line, index) => (
            <span
              key={index}
              className={`component-review__line component-review__line--${line.gap ? 'gap' : line.kind}`}
            >
              {line.gap
                ? line.text
                : `${line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} ${line.text}`}
            </span>
          ))}
        </pre>
      )}
    </>
  );
}

export interface ReviewDialogOptions {
  readonly title: string;
  readonly lines: readonly string[];
  readonly diff: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
  readonly firstVersion: boolean;
  readonly snapshots: readonly {
    readonly label: string;
    readonly size: { readonly width: number; readonly height: number };
    readonly image?: string | undefined;
    readonly firstFrameMs?: number | undefined;
  }[];
  readonly libraries: readonly string[];
  readonly events: readonly string[];
}

export function ConfirmDialog({
  options,
  onResolve,
}: {
  readonly options: ConfirmDialogOptions;
  onResolve: (value: boolean) => void;
}): React.ReactElement {
  return (
    <ModalFrame
      label={options.title}
      role="alertdialog"
      onEscape={() => onResolve(false)}
      className="ds-dialog"
      confirmSelector="[data-component-dialog-confirm]"
    >
      <h2 className="ds-dialog__title">{options.title}</h2>
      <div className="ds-dialog__body">
        {options.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {options.diff === undefined ? null : (
          <DiffBlock diff={options.diff} hook="data-component-confirm-diff" />
        )}
      </div>
      {options.links === undefined || options.links.length === 0 ? null : (
        <ul className="ds-ref-list">
          {options.links.map((link) => (
            <li className="ds-ref-list__item" key={link.label}>
              <button
                type="button"
                className="ds-ref-list__link"
                onClick={() => {
                  onResolve(false);
                  link.run();
                }}
              >
                {link.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="ds-dialog__actions">
        {options.cancel === false ? null : (
          <button type="button" className="button" onClick={() => onResolve(false)}>
            取消
          </button>
        )}
        <button
          type="button"
          className={`button ${options.danger === true ? 'button--danger' : 'button--primary'}`}
          data-component-dialog-confirm=""
          onClick={() => onResolve(true)}
        >
          {options.confirm}
        </button>
      </div>
    </ModalFrame>
  );
}

export function ReviewDialog({
  options,
  onResolve,
}: {
  readonly options: ReviewDialogOptions;
  onResolve: (value: boolean) => void;
}): React.ReactElement {
  const added = options.diff.filter((line) => line.kind === 'add').length;
  const removed = options.diff.filter((line) => line.kind === 'remove').length;
  return (
    <ModalFrame
      label={options.title}
      role="dialog"
      onEscape={() => onResolve(false)}
      className="ds-dialog component-review"
      confirmSelector="[data-component-dialog-confirm]"
    >
      <h2 className="ds-dialog__title">{options.title}</h2>
      <div className="ds-dialog__body">
        {options.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <h3 className="component-review__heading">沙箱试运行（示例数据）</h3>
        <div className="component-review__shots" data-component-review-shots="">
          {options.snapshots.map((shot) => (
            <figure className="component-review__shot" key={shot.label}>
              {shot.image === undefined ? (
                <span className="component-review__missing">没有画面</span>
              ) : (
                <img src={shot.image} alt={`${shot.label}试运行画面`} />
              )}
              <figcaption>
                {`${shot.label} ${shot.size.width} × ${shot.size.height} · 首帧 ${shot.firstFrameMs ?? '—'} ms`}
              </figcaption>
            </figure>
          ))}
        </div>
        <DiffBlock
          diff={options.diff}
          hook="data-component-review-diff"
          heading={
            options.firstVersion
              ? `组件代码（首个版本，${added} 行）`
              : `代码改动（+${added} / -${removed} 行）`
          }
        />
        <dl className="component-review__facts">
          <dt>预置库</dt>
          <dd>{options.libraries.length === 0 ? '无' : options.libraries.join('、')}</dd>
          <dt>事件</dt>
          <dd>{options.events.length === 0 ? '无' : options.events.join('、')}</dd>
          <dt>网络</dt>
          <dd>无（沙箱断网）</dd>
        </dl>
      </div>
      <div className="ds-dialog__actions">
        <button type="button" className="button" onClick={() => onResolve(false)}>
          取消
        </button>
        <button
          type="button"
          className="button button--primary"
          data-component-dialog-confirm=""
          onClick={() => onResolve(true)}
        >
          确认发布
        </button>
      </div>
    </ModalFrame>
  );
}

function ModalFrame({
  label,
  role,
  className,
  confirmSelector,
  onEscape,
  children,
}: {
  readonly label: string;
  readonly role: 'dialog' | 'alertdialog';
  readonly className: string;
  readonly confirmSelector: string;
  readonly onEscape: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    return trapModalFocus(element, {
      initialFocus: confirmSelector,
      onEscape: () => escape.current(),
    });
  }, [confirmSelector]);
  return (
    <div className="ds-overlay" data-component-dialog="">
      <div ref={panel} className={className} role={role} aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}
