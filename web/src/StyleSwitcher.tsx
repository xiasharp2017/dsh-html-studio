/**
 * 设计风格切换器：显示当前项目级风格与色卡，点击展开菜单切换。
 *
 * 未指定风格时显示「自由发挥 + Spark 图标」（与原画布一致）；已指定时显示色卡 + 风格名。
 * 菜单首项「自由发挥」解除锁定，其后列出内置与工作区自定义风格；AI 的
 * `dsh_html_style action=set` 入口保持不变，菜单底部给出提示。
 */
import { useEffect, useRef, useState } from 'react'
import type { ApiDesignCatalog, ApiDesignStyleSummary, ApiThemeMapSummary } from './api'
import { CheckIcon, ChevronDownIcon, SparkIcon } from './icons'

export interface StyleSwitcherProps {
  catalog: ApiDesignCatalog | null
  current: { styleId: string; updatedAt: number } | null
  onSelect: (styleId: string | null) => void | Promise<void>
  busy?: boolean
  /** 侧栏底部展开（向上弹出）或侧栏收起时左上角紧凑按钮（向下弹出）。 */
  placement?: 'sidebar' | 'collapsed'
  onOpenChange?: (open: boolean) => void
  /** 服务端主题映射覆盖层状态；用于在菜单中显示映射数量并提供移除/重新应用入口。 */
  themeMap?: ApiThemeMapSummary | null
  onThemeMapAction?: (action: 'remove' | 'apply', pageId?: string) => void | Promise<void>
  themeMapBusy?: boolean
  /** 复制「让 AI 把页面改写为 token 页面」的请求文本。 */
  onCopyRewrite?: () => void | Promise<void>
  rewriteBusy?: boolean
}

function Swatches({ style, size = 6 }: { style: ApiDesignStyleSummary; size?: number }) {
  return (
    <span className="style-switcher__swatches" aria-hidden="true">
      {style.swatches.slice(0, 4).map((color) => (
        <span
          key={color}
          className="style-switcher__dot"
          style={{ width: size, height: size, background: color }}
        />
      ))}
    </span>
  )
}

export function StyleSwitcher({
  catalog,
  current,
  onSelect,
  busy = false,
  placement = 'sidebar',
  onOpenChange,
  themeMap = null,
  onThemeMapAction,
  themeMapBusy = false,
  onCopyRewrite,
  rewriteBusy = false,
}: StyleSwitcherProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const chipRef = useRef<HTMLButtonElement>(null)
  const currentStyle = catalog?.styles.find((s) => s.id === current?.styleId) ?? null
  const styles = catalog?.styles ?? []

  useEffect(() => {
    onOpenChange?.(open)
  }, [open, onOpenChange])

  useEffect(() => () => {
    onOpenChange?.(false)
  }, [onOpenChange])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
        chipRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  async function choose(styleId: string | null): Promise<void> {
    if (busy) return
    if ((!currentStyle && styleId === null) || (currentStyle && currentStyle.id === styleId)) {
      setOpen(false)
      return
    }
    setOpen(false)
    await onSelect(styleId)
  }

  async function mapAction(action: 'remove' | 'apply', pageId?: string): Promise<void> {
    if (busy || themeMapBusy || !onThemeMapAction) return
    // 页面级移除保留菜单打开，方便连续处理多页；全局操作收起菜单。
    if (!pageId) setOpen(false)
    await onThemeMapAction(action, pageId)
  }

  async function copyRewrite(): Promise<void> {
    if (busy || rewriteBusy || !onCopyRewrite) return
    await onCopyRewrite()
  }

  const label = currentStyle ? currentStyle.name : '自由发挥'
  const mappedCount = themeMap?.mapped ?? 0
  const skippedCount = themeMap?.skipped ?? 0
  const mapTitle = `当前设计风格：${label}（点击切换；也可在对话中让 AI 设定）`
  const title = mappedCount > 0 ? `${mapTitle}；主题映射已覆盖 ${mappedCount} 处` : mapTitle
  const showMapPanel = !!themeMap && (!!current || mappedCount > 0)
  const mappedPages = (themeMap?.pages ?? []).filter((p) => p.mapped > 0 || p.skipped > 0)
  /** 需要 AI 改写的页面：未 token 化，或仍有无法映射的硬编码样式。 */
  const rewritePages = (themeMap?.pages ?? []).filter((p) => !p.tokenized || p.skipped > 0)
  const canRewrite = !!current && rewritePages.length > 0

  return (
    <div className={`style-switcher style-switcher--${placement}`} ref={rootRef}>
      <button
        ref={chipRef}
        type="button"
        className="style-switcher__chip"
        title={title}
        aria-label={`设计风格：${label}；点击选择`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((prev) => !prev)}
      >
        {currentStyle ? <Swatches style={currentStyle} /> : <SparkIcon size={12} />}
        <span className="style-switcher__name">{label}</span>
        {placement === 'collapsed' && mappedCount > 0 && (
          <span className="style-switcher__map-badge" title={`已应用主题映射 ${mappedCount} 处`}>
            映射 {mappedCount}
          </span>
        )}
        <span className="style-switcher__caret">
          <ChevronDownIcon size={12} />
        </span>
      </button>
      {open && (
        <>
          <div
            className="style-switcher__backdrop"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <div className="style-switcher__menu" role="listbox" aria-label="选择设计风格">
            <div className="style-switcher__menu-head">设计风格</div>
            <div className="style-switcher__options">
              <button
                type="button"
                role="option"
                aria-selected={!currentStyle}
                className={`style-switcher__option${!currentStyle ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => void choose(null)}
              >
                <span className="style-switcher__option-icon">
                  <SparkIcon size={12} />
                </span>
                <span className="style-switcher__option-body">
                  <span className="style-switcher__option-name">自由发挥</span>
                  <span className="style-switcher__option-desc">不指定风格，页面视觉由 AI 自由决定</span>
                </span>
                {!currentStyle && (
                  <span className="style-switcher__option-check">
                    <CheckIcon size={12} />
                  </span>
                )}
              </button>
              {styles.map((style) => {
                const active = currentStyle?.id === style.id
                return (
                  <button
                    key={style.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`style-switcher__option${active ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => void choose(style.id)}
                  >
                    <span className="style-switcher__option-icon">
                      <Swatches style={style} />
                    </span>
                    <span className="style-switcher__option-body">
                      <span className="style-switcher__option-name">{style.name}</span>
                      <span className="style-switcher__option-desc">{style.tagline}</span>
                    </span>
                    {active && (
                      <span className="style-switcher__option-check">
                        <CheckIcon size={12} />
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            {showMapPanel && (
              <div className="style-switcher__map" aria-label="主题映射状态">
                <div className="style-switcher__map-head">
                  <span className="style-switcher__map-title">
                    {mappedCount > 0 ? `已映射 ${mappedCount} 处硬编码样式` : '未应用主题映射'}
                  </span>
                  <span className="style-switcher__map-actions">
                    {mappedCount > 0 && (
                      <button
                        type="button"
                        className="style-switcher__map-btn"
                        disabled={busy || themeMapBusy}
                        onClick={() => void mapAction('apply')}
                      >
                        重新映射
                      </button>
                    )}
                    {mappedCount > 0 ? (
                      <button
                        type="button"
                        className="style-switcher__map-btn"
                        disabled={busy || themeMapBusy}
                        onClick={() => void mapAction('remove')}
                      >
                        移除映射
                      </button>
                    ) : current ? (
                      <button
                        type="button"
                        className="style-switcher__map-btn"
                        disabled={busy || themeMapBusy}
                        onClick={() => void mapAction('apply')}
                      >
                        应用映射
                      </button>
                    ) : null}
                  </span>
                </div>
                {mappedCount === 0 && current && (
                  <div className="style-switcher__map-sub">为硬编码页面生成当前风格的变量覆盖层</div>
                )}
                {skippedCount > 0 && (
                  <div className="style-switcher__map-sub">跳过 {skippedCount} 处（渐变、半透明或自定义变量等）</div>
                )}
                {mappedPages.length > 0 && (
                  <div className="style-switcher__map-pages">
                    {mappedPages.map((p) => (
                      <div className="style-switcher__map-page" key={p.id}>
                        <span title={p.title}>{p.title}</span>
                        <span className="style-switcher__map-page-meta">
                          <span>
                            映射 {p.mapped}
                            {p.skipped > 0 ? ` · 跳过 ${p.skipped}` : ''}
                          </span>
                          {p.mapped > 0 && (
                            <button
                              type="button"
                              className="style-switcher__map-page-btn"
                              disabled={busy || themeMapBusy}
                              title={`只移除「${p.title}」的主题映射，其他页面保持不变`}
                              onClick={() => void mapAction('remove', p.id)}
                            >
                              移除
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {canRewrite && onCopyRewrite && (
                  <div className="style-switcher__rewrite">
                    <button
                      type="button"
                      className="style-switcher__map-btn style-switcher__rewrite-btn"
                      disabled={busy || rewriteBusy}
                      title="复制一段请求，粘贴到对话里让 AI 把这些页面改写为完全使用设计变量的 token 页面"
                      onClick={() => void copyRewrite()}
                    >
                      {rewriteBusy ? '生成中…' : '复制 AI 改写请求'}
                    </button>
                    <span className="style-switcher__map-sub">
                      {rewritePages.length} 个页面尚未完全 token 化，可让 AI 改写
                    </span>
                  </div>
                )}
              </div>
            )}
            <div className="style-switcher__hint">也可在对话中让 AI 设定风格</div>
          </div>
        </>
      )}
    </div>
  )
}
