// 数据源面板窄宽度布局：检查器收到 300px 时，长名称 / 多字段 / 计数都不能被裁。
//
// 夹具数据集只有 2 个字段、名称也短，直接量量不出窄宽度的回归。这里在**一次性渲染结果**上
// 构造验收数据（40+ 字符名称、7 个字段、7 / 256 计数），再断言：
// 1) 数据流没有横向溢出，任何元素都不越过内容区左右内边距；
// 2) 来源摘要的名称走省略号，「更换来源」完整可见；
// 3) 绑定触发器的芯片不越出芯片列，计数完整可见。
// 只改这一次渲染的 DOM（不写文档、不触发事务），页面用完即弃，不污染后续断言。

import { expect } from '@playwright/test';

const NARROW_PANEL_WIDTH = 300;
const LONG_DATASET_NAME = '这是一个非常长的宿主数据集名称用于验证窄宽度布局是否会裁切内容ABCDEFG';
// 芯片标签必须长到单枚芯片就超过芯片列宽：这样窄宽度门禁才能咬住
// 「芯片按自身文本宽度溢出、压住右侧计数」的回归，而不是只测短字段。
const EXTRA_FIELD_LABELS = [
  '订单编号（业务主键）',
  '客户名称（全称）',
  '下单创建时间（含时区）',
  '支付总金额（含税）',
  '所属大区域（一级）',
];

export async function assertDatasetNarrowLayout(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${baseUrl}/?designer&verify`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.baseScreenHarness?.designer?.document !== undefined);
    const designer = page.locator('base-screen-designer');
    await designer.locator('[data-tool="select"]').click();
    await designer
      .locator('[data-base-screen-component-id=dataset-ranking-demo]')
      .click({ position: { x: 6, y: 7 } });
    await designer.getByRole('tab', { name: '数据源', exact: true }).click();
    const dataPanel = designer.locator('[data-inspector-pane=data]').first();
    await dataPanel.locator('[data-dataset-descriptor]').waitFor();

    await page.evaluate((width) => {
      const root = document.querySelector('base-screen-designer').shadowRoot;
      root.querySelector('.designer').style.setProperty('--right-panel-width', `${width}px`);
    }, NARROW_PANEL_WIDTH);
    // 等布局落定：面板宽度真正收到目标值，避免量到上一帧的几何。
    await page.waitForFunction(
      (width) =>
        document
          .querySelector('base-screen-designer')
          .shadowRoot.querySelector('.properties')
          .getBoundingClientRect().width <=
        width + 4,
      NARROW_PANEL_WIDTH,
    );

    // 改标题、补芯片、换计数与量几何在同一个同步任务里完成：中途不可能插入重渲染。
    const probe = await dataPanel.evaluate(
      (panel, input) => {
        const title = panel.querySelector('.designer-dataset-summary-title');
        if (title !== null) title.textContent = input.name;
        const chips = panel.querySelector('.designer-bind-chips');
        if (chips !== null) {
          for (const label of input.labels) {
            const chip = document.createElement('span');
            chip.className = 'designer-bind-chip';
            chip.textContent = label;
            chips.appendChild(chip);
          }
        }
        const count = panel.querySelector('.designer-bind-count');
        if (count !== null) count.textContent = '7 / 256';

        const content = panel.querySelector('.designer-inspector-data-flow-content');
        const contentRect = content.getBoundingClientRect();
        const contentStyle = getComputedStyle(content);
        const usable = {
          left: contentRect.left + Number.parseFloat(contentStyle.paddingLeft),
          right: contentRect.right - Number.parseFloat(contentStyle.paddingRight),
        };
        const describe = (element) => {
          if (element === null) return null;
          const rect = element.getBoundingClientRect();
          return {
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        };
        const outside = [...content.querySelectorAll('*')]
          .filter((element) => element.getClientRects().length > 0)
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.right > usable.right + 1 || rect.left < usable.left - 1;
          })
          .map((element) => ({
            element: element.tagName.toLowerCase(),
            className: typeof element.className === 'string' ? element.className : '',
            rect: describe(element),
          }));

        const titleElement = panel.querySelector('.designer-dataset-summary-title');
        const titleStyle = titleElement === null ? null : getComputedStyle(titleElement);
        const change = panel.querySelector('[data-dataset-change]');
        const changeRect = describe(change);
        const trigger = panel.querySelector('.designer-bind-trigger');
        const triggerRect = describe(trigger);
        const chipsBox = describe(panel.querySelector('.designer-bind-chips'));
        const countRect = describe(count);
        const chipRects = [...panel.querySelectorAll('.designer-bind-chip')].map(describe);
        return {
          content: {
            scrollWidth: content.scrollWidth,
            clientWidth: content.clientWidth,
            rect: describe(content),
            usable,
          },
          outside: outside.slice(0, 10),
          titleEllipsis:
            titleStyle !== null &&
            titleStyle.textOverflow === 'ellipsis' &&
            titleStyle.overflow === 'hidden' &&
            titleStyle.whiteSpace === 'nowrap' &&
            // Chromium 不会在 grid / flex 容器的文本节点上画省略号：
            // 名称容器必须是块级盒子，否则文字只会被硬切。
            !['grid', 'inline-grid', 'flex', 'inline-flex'].includes(titleStyle.display),
          change: changeRect,
          changeVisible:
            changeRect !== null &&
            changeRect.width > 0 &&
            changeRect.right <= contentRect.right + 1,
          trigger: triggerRect,
          chipsBox,
          count: countRect,
          countVisible:
            countRect !== null &&
            countRect.width > 0 &&
            triggerRect !== null &&
            countRect.right <= triggerRect.right + 1,
          chipOverhang: chipRects.filter(
            (rect) => rect !== null && chipsBox !== null && rect.right > chipsBox.right + 1,
          ).length,
        };
      },
      { name: LONG_DATASET_NAME, labels: EXTRA_FIELD_LABELS },
    );

    const detail = JSON.stringify(probe);
    expect(probe.content.scrollWidth, detail).toBeLessThanOrEqual(probe.content.clientWidth + 1);
    expect(probe.outside, detail).toEqual([]);
    expect(probe.titleEllipsis, detail).toBe(true);
    expect(probe.changeVisible, detail).toBe(true);
    expect(probe.countVisible, detail).toBe(true);
    expect(probe.chipOverhang, detail).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}
