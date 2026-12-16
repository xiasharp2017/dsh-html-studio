/**
 * HTML 工作台空态（等页面出现前）：品牌图标 + 标题 + 说明。
 *
 * 移植自 Tianshu-Canvas v1.1.1 的卡片式空态；用应用图标（brand-icon.png，
 * 构建期内联为 data: URI）保持品牌形象；不使用 video（CSP 无 media-src）与 emoji。
 */
import brandIcon from './brand-icon.png'

export function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-state__card">
        <img className="empty-state__brand" src={brandIcon} alt="" width={44} height={44} />
        <h1 className="empty-state__title">还没有 HTML 页面</h1>
        <p className="empty-state__desc">在对话里让 DSH 生成页面，会直接显示在这里。</p>
      </div>
    </div>
  )
}
