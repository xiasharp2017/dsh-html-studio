/**
 * 左侧页面列表：列出项目中的所有 HTML 页面，点击切换右侧预览（同一时刻只渲染一个）。
 * 头部可手动收起；每项悬停显示删除按钮，确认后删除页面及其批注。
 */
import { useEffect, useState } from 'react'
import type { ApiDesignCatalog, ApiPageNode, ApiThemeMapSummary } from './api'
import { ChevronLeftIcon, DeviceIcon, TrashIcon } from './icons'
import { StyleSwitcher } from './StyleSwitcher'

export interface PageListSidebarProps {
  nodes: ApiPageNode[]
  currentId: string | null
  onPick: (id: string) => void
  onCollapse: () => void
  onDelete: (id: string) => Promise<void>
  deletingId: string | null
  catalog: ApiDesignCatalog | null
  design: { styleId: string; updatedAt: number } | null
  onSelectStyle: (styleId: string | null) => void | Promise<void>
  switchingStyle?: boolean
  onStyleMenuOpenChange?: (open: boolean) => void
  themeMap?: ApiThemeMapSummary | null
  onThemeMapAction?: (action: 'remove' | 'apply', pageId?: string) => void | Promise<void>
  themeMapBusy?: boolean
  onCopyRewrite?: () => void | Promise<void>
  rewriteBusy?: boolean
}

export function PageListSidebar({
  nodes,
  currentId,
  onPick,
  onCollapse,
  onDelete,
  deletingId,
  catalog,
  design,
  onSelectStyle,
  switchingStyle,
  onStyleMenuOpenChange,
  themeMap = null,
  onThemeMapAction,
  themeMapBusy = false,
  onCopyRewrite,
  rewriteBusy = false,
}: PageListSidebarProps) {
  const [pending, setPending] = useState<ApiPageNode | null>(null)
  const pageMap = new Map((themeMap?.pages ?? []).map((p) => [p.id, p]))

  // 页面被其他来源删除时，关掉失效的确认弹窗。
  useEffect(() => {
    if (pending && !nodes.some((n) => n.id === pending.id)) setPending(null)
  }, [nodes, pending])

  useEffect(() => {
    if (!pending) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && deletingId !== pending.id) setPending(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deletingId, pending])

  return (
    <aside className="sidebar" aria-label="页面列表">
      <div className="sidebar__head">
        <span className="sidebar__head-title">页面</span>
        <span className="sidebar__head-count">{nodes.length}</span>
        <button
          type="button"
          className="sidebar__collapse"
          onClick={onCollapse}
          title="收起页面列表"
          aria-label="收起页面列表"
        >
          <ChevronLeftIcon size={14} />
        </button>
      </div>
      <ul className="sidebar__list">
        {nodes.map((n) => {
          const mp = pageMap.get(n.id)
          const mapped = mp?.mapped ?? 0
          return (
          <li key={n.id} className="sidebar__row">
            <button
              type="button"
              className={`sidebar__item${n.id === currentId ? ' is-active' : ''}`}
              onClick={() => onPick(n.id)}
              title={`${n.title} · ${n.width}×${n.height}`}
              aria-current={n.id === currentId ? 'page' : undefined}
            >
              <DeviceIcon type={n.deviceType} size={14} />
              <span className="sidebar__title">{n.title}</span>
              {mapped > 0 && (
                <span
                  className="sidebar__map-badge"
                  title={`已应用主题映射 ${mapped} 处${mp && mp.skipped > 0 ? `，跳过 ${mp.skipped} 处` : ''}`}
                >
                  映射 {mapped}
                </span>
              )}
              <span className="sidebar__size">
                {n.width}×{n.height}
              </span>
            </button>
            {mapped > 0 && (
              <button
                type="button"
                className="sidebar__unmap"
                onClick={() => void onThemeMapAction?.('remove', n.id)}
                disabled={switchingStyle || themeMapBusy}
                title={`移除「${n.title}」的主题映射，只恢复这一页的原始样式`}
                aria-label={`移除「${n.title}」的主题映射`}
              >
                解除映射
              </button>
            )}
            <button
              type="button"
              className="sidebar__delete"
              onClick={() => setPending(n)}
              title={`删除页面「${n.title}」`}
              aria-label={`删除页面「${n.title}」`}
              disabled={deletingId === n.id}
            >
              <TrashIcon size={13} />
            </button>
          </li>
          )
        })}
      </ul>
      {nodes.length === 0 && <div className="sidebar__empty">还没有页面</div>}
      <div className="sidebar__foot">
        {themeMap && themeMap.mapped > 0 && (
          <div className="sidebar__map" title={`主题映射已覆盖 ${themeMap.mapped} 处硬编码样式`}>
            <span className="sidebar__map-text">
              已映射 {themeMap.mapped} 处
              {themeMap.skipped > 0 ? ` · 跳过 ${themeMap.skipped}` : ''}
            </span>
            <button
              type="button"
              className="sidebar__map-btn"
              onClick={() => void onThemeMapAction?.('remove')}
              disabled={switchingStyle || themeMapBusy}
              title="移除主题映射覆盖层，页面恢复原始样式（保留风格锁定）"
            >
              移除映射
            </button>
          </div>
        )}
        <div className="sidebar__foot-row">
          <StyleSwitcher
            catalog={catalog}
            current={design}
            onSelect={onSelectStyle}
            busy={switchingStyle}
            placement="sidebar"
            onOpenChange={onStyleMenuOpenChange}
            themeMap={themeMap}
            onThemeMapAction={onThemeMapAction}
            themeMapBusy={themeMapBusy}
            onCopyRewrite={onCopyRewrite}
            rewriteBusy={rewriteBusy}
          />
        </div>
      </div>
      {pending && (
        <div
          className="confirm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && deletingId !== pending.id) setPending(null)
          }}
        >
          <div
            className="confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-desc"
          >
            <h2 className="confirm-dialog__title" id="confirm-title">删除页面「{pending.title}」？</h2>
            <p className="confirm-dialog__desc" id="confirm-desc">页面 HTML 与它的批注会一并删除，此操作不可撤销。</p>
            <div className="confirm-dialog__actions">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setPending(null)}
                disabled={deletingId === pending.id}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  const target = pending
                  void onDelete(target.id).finally(() => setPending(null))
                }}
                disabled={deletingId === pending.id}
              >
                {deletingId === pending.id ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
