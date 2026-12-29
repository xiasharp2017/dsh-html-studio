/** 共享的 SVG 图标与样式；所有颜色走宿主主题 token（--dsw-alias-*）。 */
import * as React from 'react'

/** 插件自有样式；随组件挂载，卸载即移除。 */
export const CSS = `
.dshc-wrap{position:relative;display:inline-flex;flex:none}
.dshc-chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}
.dshc-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshc-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dshc-chip[data-active="true"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dshc-menu{position:absolute;bottom:calc(100% + 6px);left:0;z-index:40;width:290px;max-height:min(340px, 60vh);overflow:auto;padding:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 10px 28px rgba(0,0,0,.22);font-size:12px}
.dshc-menu__title{padding:6px 8px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-item{display:flex;align-items:flex-start;gap:8px;width:100%;padding:7px 8px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dshc-item:hover{background:var(--dsw-alias-bg-layer-2)}
.dshc-item[aria-checked="true"]{background:var(--dsw-alias-bg-layer-2)}
.dshc-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dshc-item:disabled{opacity:.55;cursor:default}
.dshc-item:disabled:hover{background:transparent}
.dshc-item__body{display:flex;flex-direction:column;gap:2px;min-width:0}
.dshc-item__name{font-weight:500}
.dshc-item__hint{color:var(--dsw-alias-label-secondary);font-size:11px}
.dshc-swatches{display:flex;gap:3px;margin-top:3px}
.dshc-swatch{width:10px;height:10px;border-radius:3px;border:1px solid var(--dsw-alias-border-l1)}
.dshc-sep{height:1px;margin:6px 4px;background:var(--dsw-alias-border-l1)}
.dshc-note{padding:4px 8px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-panel{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base)}
.dshc-toolbar{display:flex;align-items:center;gap:8px;flex:0 0 36px;height:36px;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dshc-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dshc-badge{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:11px;color:var(--dsw-alias-brand-primary)}
.dshc-actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.dshc-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;min-width:26px;padding:0 6px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.dshc-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshc-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dshc-body{position:relative;display:flex;flex:1 1 auto;min-width:0;min-height:0}
.dshc-stage{position:relative;display:flex;flex:1 1 auto;min-width:0;min-height:0}
.dshc-frame{display:block;width:100%;height:100%;border:0;background:var(--dsw-alias-bg-base)}
.dshc-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center;z-index:4}
.dshc-ball{position:absolute;left:14px;bottom:14px;z-index:5;display:flex;align-items:center;justify-content:center;width:40px;height:40px;border:1px solid var(--dsw-alias-border-l2);border-radius:50%;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 6px 16px rgba(0,0,0,.24);cursor:pointer}
.dshc-ball:hover{background:var(--dsw-alias-bg-layer-2)}
.dshc-ball:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dshc-ball[data-open="true"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dshc-ball__dot{position:absolute;right:1px;top:1px;width:10px;height:10px;border-radius:50%;border:2px solid var(--dsw-alias-bg-base);background:var(--dsw-alias-state-idle-primary)}
.dshc-ball__dot[data-state="running"]{background:var(--dsw-alias-state-success-primary)}
.dshc-ball__dot[data-state="pending"]{background:var(--dsw-alias-state-warn-primary)}
.dshc-ball__dot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}
.dshc-chat{position:absolute;left:14px;bottom:66px;z-index:8;display:flex;flex-direction:column;width:min(440px,calc(100% - 28px));height:auto;min-height:300px;max-height:min(560px,calc(100% - 86px));border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.28);overflow:hidden}
.dshc-chat__head{display:flex;align-items:center;gap:8px;flex:0 0 44px;height:44px;padding:0 8px 0 14px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.dshc-chat__bar{display:flex;align-items:center;gap:6px;flex:0 0 auto;min-height:36px;padding:5px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dshc-chat__control{display:flex;align-items:center;gap:4px;min-width:0;flex:1 1 0}
.dshc-chat__control--model{flex:1.2 1 0}
.dshc-chat__control-label{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-chat__select{flex:1 1 auto;min-width:0;height:25px;max-width:100%;padding:0 4px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}
.dshc-chat__select:disabled{opacity:.55;cursor:default}
.dshc-chat__select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dshc-chat__drop{position:absolute;inset:44px 8px 8px;z-index:12;display:flex;align-items:center;justify-content:center;border:2px dashed var(--dsw-alias-brand-primary);border-radius:12px;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-size:13px;pointer-events:none}
.dshc-chat__attachments{display:flex;flex-wrap:wrap;gap:6px;padding:4px 2px 6px}
.dshc-attach{position:relative;display:flex;align-items:center;gap:6px;max-width:100%;height:52px;padding:4px 22px 4px 4px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:11px;color:var(--dsw-alias-label-primary)}
.dshc-attach[data-status="error"]{border-color:var(--dsw-alias-state-error-primary)}
.dshc-attach__thumb{width:42px;height:42px;object-fit:cover;border-radius:6px;flex:none;background:var(--dsw-alias-bg-base)}
.dshc-attach__icon{display:flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);flex:none}
.dshc-attach__body{display:flex;flex-direction:column;gap:2px;min-width:0}
.dshc-attach__name{max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshc-attach__state{font-size:10px;color:var(--dsw-alias-label-secondary)}
.dshc-attach[data-status="error"] .dshc-attach__state{color:var(--dsw-alias-state-error-primary)}
.dshc-attach__remove{position:absolute;top:2px;right:2px;display:flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;border-radius:50%;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);cursor:pointer}
.dshc-attach__remove:hover{color:var(--dsw-alias-state-error-primary)}
.dshc-chat__toolbtn{display:inline-flex;flex:none;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dshc-chat__toolbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshc-chat__toolbtn:disabled{opacity:.45;cursor:default}
.dshc-chat__file{display:none}
.dshc-chat__dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.dshc-chat__dot[data-state="running"]{background:var(--dsw-alias-state-success-primary)}
.dshc-chat__title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
.dshc-chat__meta{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-chat__actions{display:flex;align-items:center;gap:2px;margin-left:auto}
.dshc-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dshc-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshc-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dshc-chat__scroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px 14px 10px;display:flex;flex-direction:column;gap:14px}
.dshc-chat__empty{margin:auto;max-width:250px;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.7;text-align:center}
.dshc-chat__thinking{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dshc-chat__thinking::before{content:'';width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-secondary);animation:dshc-pulse 1.2s ease-in-out infinite}
@keyframes dshc-pulse{0%,100%{opacity:.3}50%{opacity:1}}
.dshc-msg[data-role="user"]{display:flex;justify-content:flex-end}
.dshc-msg__bubble{max-width:82%;padding:8px 12px;border-radius:14px;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-base));font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.dshc-msg__bubble[data-pending="true"]{opacity:.62}
.dshc-msg__pending{display:block;margin-top:4px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-msg[data-role="assistant"]{font-size:14px;line-height:1.7;overflow-wrap:anywhere}
.dshc-msg__typing{color:var(--dsw-alias-label-secondary);font-size:13px}
.dshc-md__p{margin:0 0 8px;white-space:pre-wrap}
.dshc-md__p:last-child{margin-bottom:0}
.dshc-md__h{margin:10px 0 6px;font-size:15px;font-weight:600;line-height:1.5}
.dshc-md__h[data-level="2"],.dshc-md__h[data-level="3"],.dshc-md__h[data-level="4"]{font-size:14px}
.dshc-md__ul,.dshc-md__ol{margin:0 0 8px;padding-left:20px}
.dshc-md__ul li,.dshc-md__ol li{margin:2px 0}
.dshc-md__quote{margin:0 0 8px;padding:2px 0 2px 10px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.dshc-md__hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:10px 0}
.dshc-md__pre{margin:8px 0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);overflow-x:auto}
.dshc-md__block{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:1.55;white-space:pre}
.dshc-md__code{padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
.dshc-md__link{color:var(--dsw-alias-brand-primary);text-decoration:none}
.dshc-md__link:hover{text-decoration:underline}
.dshc-reasoning{margin:0 0 6px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dshc-reasoning summary{cursor:pointer;list-style:none;user-select:none}
.dshc-reasoning summary::-webkit-details-marker{display:none}
.dshc-reasoning summary::before{content:'\\25B8';display:inline-block;width:12px;margin-right:2px;transition:transform 120ms ease}
.dshc-reasoning[open] summary::before{transform:rotate(90deg)}
.dshc-reasoning__body{margin-top:6px;padding-left:10px;border-left:2px solid var(--dsw-alias-border-l1);white-space:pre-wrap;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dshc-tool{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dshc-tool svg{flex:none;opacity:.85}
.dshc-tool__name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
.dshc-tool__state{flex:none;font-size:12px}
.dshc-tool[data-state="failed"]{color:var(--dsw-alias-state-error-primary)}
.dshc-error{display:flex;align-items:flex-start;gap:8px;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dshc-error__dot{flex:none;width:8px;height:8px;margin-top:6px;border-radius:50%;background:var(--dsw-alias-state-error-primary)}
.dshc-error__title{margin-right:6px;color:var(--dsw-alias-state-error-primary);font-weight:600}
.dshc-chat__note{padding:0 14px 6px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.dshc-chat__error{padding:0 14px 6px;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}
.dshc-chat__composer{padding:8px 12px 12px}
.dshc-chat__card{display:flex;flex-direction:column;gap:4px;padding:8px 8px 8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-base)}
.dshc-chat__input{width:100%;min-height:36px;max-height:132px;padding:4px 0;border:0;resize:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:1.55}
.dshc-chat__input:focus{outline:none}
.dshc-chat__input:disabled{opacity:.6;cursor:default}
.dshc-chat__tools{display:flex;align-items:center;gap:8px}
.dshc-chat__hint{margin-right:auto;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-chat__send{display:inline-flex;flex:none;align-items:center;justify-content:center;width:30px;height:30px;border:0;border-radius:50%;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);cursor:pointer}
.dshc-chat__send:hover{filter:brightness(1.06)}
.dshc-chat__send:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dshc-chat__send:disabled{opacity:.4;cursor:default;filter:none}
.dshc-chat__send--stop{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1)}
.dshc-context{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dshc-context span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshc-meta{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dshc-reasoning__preview{color:var(--dsw-alias-label-secondary);opacity:.85}
.dshc-question{margin:0 12px 8px;display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-base)}
.dshc-question__head{display:flex;align-items:center;gap:8px}
.dshc-question__title{font-size:13px;font-weight:600}
.dshc-question__head .dshc-iconbtn{margin-left:auto}
.dshc-question__text{margin:0;font-size:15px;font-weight:500;line-height:1.55;overflow-wrap:anywhere}
.dshc-question__detail{margin:0;max-height:120px;overflow:auto;font-size:12px;line-height:1.6;white-space:pre-wrap;color:var(--dsw-alias-label-secondary)}
.dshc-question__options{display:flex;flex-direction:column;gap:4px}
.dshc-question__option{display:flex;align-items:baseline;gap:8px;width:100%;padding:7px 8px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dshc-question__option:hover{background:var(--dsw-alias-bg-layer-2)}
.dshc-question__option[data-selected="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.dshc-question__index{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-question__label{font-size:13px}
.dshc-question__desc{margin-left:2px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshc-question__input{width:100%;padding:7px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dshc-question__input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dshc-question__error{margin:0;font-size:11px;color:var(--dsw-alias-state-error-primary)}
.dshc-question__foot{display:flex;justify-content:flex-end;gap:8px}
.dshc-question__skip,.dshc-question__submit{padding:5px 12px;border-radius:8px;font:inherit;font-size:12px;cursor:pointer}
.dshc-question__skip{border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary)}
.dshc-question__submit{border:1px solid transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.dshc-question__submit:disabled{opacity:.45;cursor:default}
`

/** 注入一次样式；重复挂载只会多一个同内容 style 元素。 */
export function Styles(): React.ReactElement {
  return React.createElement('style', { 'data-dsh-html-studio': 'styles' }, CSS)
}

interface IconProps {
  size?: number
}

/** 画布图标（原创 SVG：四角框 + 中心节点）。 */
export function CanvasIcon({ size = 16 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M2 5V2.8h2.2' }),
  React.createElement('path', { d: 'M14 5V2.8h-2.2' }),
  React.createElement('path', { d: 'M2 11v2.2h2.2' }),
  React.createElement('path', { d: 'M14 11v2.2h-2.2' }),
  React.createElement('circle', { cx: 8, cy: 8, r: 2.1 }),
  React.createElement('path', { d: 'M4.2 4.2 6.4 6.4M11.8 4.2 9.6 6.4M4.2 11.8l2.2-2.2M11.8 11.8 9.6 9.6' }))
}

/** HTML 工作台图标（原创 SVG：浏览器窗口 + 代码尖括号）。 */
export function HtmlStudioIcon({ size = 16 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('rect', { x: 1.8, y: 2.8, width: 12.4, height: 10.4, rx: 1.6 }),
  React.createElement('path', { d: 'M1.8 5.9h12.4' }),
  React.createElement('path', { d: 'M6.1 8.2 4.9 9.4l1.2 1.2' }),
  React.createElement('path', { d: 'M9.9 8.2l1.2 1.2-1.2 1.2' }),
  React.createElement('path', { d: 'M8.6 7.8 7.4 11' }))
}

/** 对话图标（画布内对话）。 */
export function ChatIcon({ size = 18 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M2.6 3.5h10.8v7.2H7.4L4.6 13V10.7H2.6z' }),
  React.createElement('path', { d: 'M5.2 6.2h5.6M5.2 8.2h3.6' }))
}

/** 刷新图标。 */
export function RefreshIcon({ size = 15 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M13 8a5 5 0 1 1-1.6-3.7' }),
  React.createElement('path', { d: 'M13.2 2.4v2.9h-2.9' }))
}

/** 在浏览器打开图标。 */
export function ExternalIcon({ size = 15 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M9.2 2.6h4.2v4.2' }),
  React.createElement('path', { d: 'M13.4 2.6 7.6 8.4' }),
  React.createElement('path', { d: 'M12.2 9.4v3.2a.8.8 0 0 1-.8.8H3.4a.8.8 0 0 1-.8-.8V4.6a.8.8 0 0 1 .8-.8h3.2' }))
}

/** 设计（调色板）图标。 */
export function DesignIcon({ size = 14 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M8 1.8a6.2 6.2 0 0 0 0 12.4c1 0 1.5-.6 1.5-1.4 0-.9-.7-1.2-.7-2 0-.7.6-1.2 1.4-1.2h1.1c1.6 0 2.7-1.1 2.7-2.6C14 4 11.5 1.8 8 1.8z' }),
  React.createElement('circle', { cx: 5.4, cy: 6.4, r: 0.8, fill: 'currentColor', stroke: 'none' }),
  React.createElement('circle', { cx: 8.2, cy: 4.8, r: 0.8, fill: 'currentColor', stroke: 'none' }),
  React.createElement('circle', { cx: 4.9, cy: 9.6, r: 0.8, fill: 'currentColor', stroke: 'none' }))
}

/** 发送图标（向上箭头，宿主 composer 同款语义）。 */
export function ArrowUpIcon({ size = 16 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M8 13V3.4' }),
  React.createElement('path', { d: 'M3.8 7.2 8 3l4.2 4.2' }))
}

/** 上下文注入图标（带折角的文档）。 */
export function FileIcon({ size = 14 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M3.4 1.8h5.4l3.8 3.8v8.6H3.4z' }),
  React.createElement('path', { d: 'M8.8 1.8v3.8h3.8' }),
  React.createElement('path', { d: 'M5.4 8.4h5.2M5.4 10.8h3.8' }))
}

/** 工具调用图标（终端提示符）。 */
export function ToolIcon({ size = 14 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M2.4 3.4h11.2v9.2H2.4z' }),
  React.createElement('path', { d: 'M4.8 6.4 6.6 8l-1.8 1.6' }),
  React.createElement('path', { d: 'M8.4 9.6h2.8' }))
}

/** 停止图标（方块）。 */
export function StopIcon({ size = 16 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('rect', { x: 4.6, y: 4.6, width: 6.8, height: 6.8, rx: 1.2, fill: 'currentColor', stroke: 'none' }))
}

/** 收起图标（关闭）。 */
export function CloseIcon({ size = 15 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M4 4l8 8M12 4l-8 8' }))
}

/** 在完整对话中打开（外扩箭头）。 */
export function ExpandIcon({ size = 15 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M9.6 2.6h3.8v3.8' }),
  React.createElement('path', { d: 'M13.4 2.6 8.6 7.4' }),
  React.createElement('path', { d: 'M6.4 13.4H2.6V9.6' }),
  React.createElement('path', { d: 'M2.6 13.4l4.8-4.8' }))
}

/** 添加附件图标（回形针）。 */
export function PaperclipIcon({ size = 15 }: IconProps): React.ReactElement {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false,
  },
  React.createElement('path', { d: 'M11.8 7.2 6.4 12.6a2.6 2.6 0 0 1-3.7-3.7l6.1-6.1a1.8 1.8 0 0 1 2.5 2.5l-6.1 6.1a1 1 0 0 1-1.4-1.4l5.4-5.4' }))
}
