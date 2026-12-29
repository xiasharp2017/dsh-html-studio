/**
 * 左侧页面列表：列出项目中的所有 HTML 页面，点击切换右侧预览（同一时刻只渲染一个）。
 * 头部可手动收起；右缘可拖动调整宽度；每项悬停显示重命名与删除按钮，确认后删除页面及其批注。
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { ApiDesignCatalog, ApiPageNode, ApiThemeMapSummary } from './api'
import { SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_STEP } from './constants'
import { ChevronLeftIcon, DeviceIcon, PenIcon, TrashIcon } from './icons'
import { StyleSwitcher } from './StyleSwitcher'

export interface PageListSidebarProps {
  nodes: ApiPageNode[]
  currentId: string | null
  width: number
  onResize: (width: number) => void
  onPick: (id: string) => void
  onCollapse: () => void
  onRename: (id: string, title: string) => Promise<boolean>
  renamingId: string | null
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
  width,
  onResize,
  onPick,
  onCollapse,
  onRename,
  renamingId,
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
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const pageMap = new Map((themeMap?.pages ?? []).map((p) => [p.id, p]))

  // 页面被其他来源删除时，关掉失效的确认弹窗与重命名输入框。
  useEffect(() => {
    if (pending && !nodes.some((n) => n.id === pending.id)) setPending(null)
    if (editingId && !nodes.some((n) => n.id === editingId)) setEditingId(null)
  }, [nodes, pending, editingId])

  useEffect(() => {
    if (editingId) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editingId])

  useEffect(() => {
    return () => document.body.classList.remove('dsh-studio-resizing')
  }, [])

  useEffect(() => {
    if (!pending) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !editingId && deletingId !== pending.id) setPending(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deletingId, editingId, pending])

  const startEditing = (node: ApiPageNode): void => {
    if (renamingId) return
    setEditingId(node.id)
    setDraft(node.title)
  }

  const cancelEditing = (): void => {
    setEditingId(null)
    setDraft('')
  }

  const commitEditing = (): void => {
    const id = editingId
    if (!id) return
    const next = draft.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
    const original = nodes.find((n) => n.id === id)?.title ?? ''
    cancelEditing()
    if (next && next !== original) void onRename(id, next)
  }

  const onResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.preventDefault()
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.classList.add('dsh-studio-resizing')
  }

  const onResizerPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const next = Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(drag.startWidth + event.clientX - drag.startX)))
    onResize(next)
  }

  const endResizerDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    document.body.classList.remove('dsh-studio-resizing')
  }

  const onResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onResize(Math.max(SIDEBAR_WIDTH_MIN, width - SIDEBAR_WIDTH_STEP))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onResize(Math.min(SIDEBAR_WIDTH_MAX, width + SIDEBAR_WIDTH_STEP))
    } else if (event.key === 'Home' || event.key === 'Enter') {
      event.preventDefault()
      onResize(SIDEBAR_WIDTH_DEFAULT)
    }
  }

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
          <li key={n.id} className={`sidebar__row${editingId === n.id ? ' is-editing' : ''}`}>
            {editingId === n.id ? (
              <form
                className="sidebar__rename-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  commitEditing()
                }}
              >
                <input
                  ref={inputRef}
                  className="sidebar__rename-input"
                  value={draft}
                  maxLength={120}
                  aria-label={`修改页面「${n.title}」的名称`}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={commitEditing}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      event.stopPropagation()
                      cancelEditing()
                    }
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                className={`sidebar__item${n.id === currentId ? ' is-active' : ''}`}
                onClick={() => onPick(n.id)}
                onDoubleClick={() => startEditing(n)}
                title={`${n.title} · ${n.width}×${n.height}（双击可改名）`}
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
            )}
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
              className="sidebar__rename"
              onClick={() => startEditing(n)}
              disabled={Boolean(renamingId) || deletingId === n.id}
              title={`重命名页面「${n.title}」`}
              aria-label={`重命名页面「${n.title}」`}
            >
              <PenIcon size={13} />
            </button>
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
      <div
        className="sidebar__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整页面列表宽度"
        aria-valuemin={SIDEBAR_WIDTH_MIN}
        aria-valuemax={SIDEBAR_WIDTH_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="拖动调整宽度，双击复位"
        onPointerDown={onResizerPointerDown}
        onPointerMove={onResizerPointerMove}
        onPointerUp={endResizerDrag}
        onPointerCancel={endResizerDrag}
        onDoubleClick={() => onResize(SIDEBAR_WIDTH_DEFAULT)}
        onKeyDown={onResizerKeyDown}
      />
    </aside>
  )
}
