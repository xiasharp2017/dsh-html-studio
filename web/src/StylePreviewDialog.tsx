/**
 * 切换风格前的预览确认弹窗：列出将更新的页面、映射/跳过数量与覆盖样式片段。
 * 确认前不写入任何文件；取消或 Esc 关闭。
 */
import { useEffect } from 'react'
import type { ApiStylePreview } from './api'

const REASON_LABELS: Record<string, string> = {
  'gradient-or-image': '图片背景/资源引用',
  'unsupported-color': '无法识别的颜色',
  'no-token': '风格缺少对应变量',
  'percent-radius': '百分比圆角',
  'elliptical-radius': '椭圆圆角',
  'unsupported-radius': '无法映射的圆角',
  'inset-shadow': '内阴影',
  'unsupported-shadow': '无法映射的阴影',
  'inline-important': '内联 !important',
}

export interface StylePreviewDialogProps {
  preview: ApiStylePreview
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void | Promise<void>
}

export function StylePreviewDialog({ preview, busy = false, onCancel, onConfirm }: StylePreviewDialogProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  const cssPage = preview.pages.find((p) => p.css)
  const free = preview.styleId === null

  return (
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div
        className="confirm-dialog style-preview"
        role="dialog"
        aria-modal="true"
        aria-labelledby="style-preview-title"
        aria-describedby="style-preview-desc"
      >
        <h2 className="confirm-dialog__title" id="style-preview-title">
          {free ? '切换到「自由发挥」？' : `切换到「${preview.name ?? preview.styleId}」？`}
        </h2>
        <p className="confirm-dialog__desc" id="style-preview-desc">
          {free
            ? '将解除风格锁定并移除主题映射覆盖层；页面保留已注入的样式块。确认后才会写入。'
            : `将更新 ${preview.pagesUpdated} 个页面；下面是主题映射的预览，确认后才会写入。`}
        </p>
        {!free && (
          <>
            <div className="style-preview__stats">
              <span>映射 {preview.themeMap.mapped} 处</span>
              <span>跳过 {preview.themeMap.skipped} 处</span>
              <span>更新 {preview.pagesUpdated} 页</span>
            </div>
            {preview.pages.length > 0 && (
              <ul className="style-preview__pages">
                {preview.pages.map((p) => {
                  const reasons = [...new Set(p.skips.map((s) => REASON_LABELS[s.reason] ?? s.reason))]
                  const none = p.mapped === 0 && p.skipped === 0
                  return (
                    <li className="style-preview__page" key={p.id}>
                      <span className="style-preview__page-title" title={p.title}>{p.title}</span>
                      <span className="style-preview__page-meta">
                        {p.mapped > 0 ? `映射 ${p.mapped}` : '无映射'}
                        {p.skipped > 0 ? ` · 跳过 ${p.skipped}` : ''}
                        {none && !p.tokenized ? ' · 未使用设计变量' : ''}
                        {!p.changed ? ' · 无变化' : ''}
                      </span>
                      {reasons.length > 0 && (
                        <span className="style-preview__reasons">跳过原因：{reasons.join('、')}</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {preview.missingIconCount > 0 && (
              <p className="style-preview__warn">
                有 {preview.missingIconCount} 个图标名不在当前风格图标目录中，不会内联
                {preview.missingIcons.length > 0 ? `：${preview.missingIcons.slice(0, 4).join('、')}` : ''}。
              </p>
            )}
            {cssPage && (
              <details className="style-preview__details">
                <summary>查看生成的覆盖样式（{cssPage.title}）</summary>
                <pre className="style-preview__css">{cssPage.css}</pre>
              </details>
            )}
          </>
        )}
        <p className="style-preview__note">确认前不会修改任何文件。</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--secondary" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void onConfirm()} disabled={busy}>
            {busy ? '应用中…' : '确认应用'}
          </button>
        </div>
      </div>
    </div>
  )
}
