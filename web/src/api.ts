/**
 * 与本地 HTML 工作台服务通信：拉项目、提交选中、批注、导出页面 HTML、订阅 SSE。
 *
 * 认证：所有请求都带 `Authorization: Bearer <fragment secret>`，不依赖 cookie——
 * 工作台被 DSH 主面板以 iframe 承载时，第三方上下文可能丢弃 SameSite cookie。
 */
import { authHeaders, canvasSecret } from './auth'
export interface ApiPageNode {
  id: string
  type: 'page'
  title: string
  x: number
  y: number
  width: number
  height: number
  deviceType: string
  htmlPath: string
  htmlRev?: number
}

export interface ApiComment {
  id: string
  pageId: string
  xpath: string
  tagName: string
  textContent?: string
  note: string
  createdAt: number
  resolved: boolean
  resolvedAt?: number
}

export interface ApiProject {
  version: 1
  nodes: ApiPageNode[]
  /** 项目级设计风格锁定；缺省表示自由发挥。 */
  design?: { styleId: string; updatedAt: number }
  /** 元素批注；缺省表示没有。 */
  comments?: ApiComment[]
  /** 主题映射覆盖层汇总（由服务端从页面数据读取）。 */
  themeMap?: ApiThemeMapSummary
  /** 项目文件有问题时的提示。 */
  issue?: string
}

export interface ApiDesignTemplateSummary {
  id: string
  name: string
  device: string
}

export interface ApiDesignStyleSummary {
  id: string
  name: string
  tagline: string
  description: string
  tags: string[]
  swatches: string[]
  fonts: Record<string, string>
  iconStyle: { strokeWidth: number; linecap?: string; linejoin?: string }
  counts: { icons: number; components: number; templates: number }
  templates: ApiDesignTemplateSummary[]
}

export interface ApiDesignCatalog {
  schemaVersion: 1
  notice: string
  styles: ApiDesignStyleSummary[]
}

export interface ApiSelection {
  pageId: string
  kind: 'page' | 'element'
  element?: {
    xpath: string
    tagName: string
    textContent?: string
    computedStyles?: Record<string, string>
  }
  at: number
}

const API_ROOT = location.pathname.replace(/\/$/, '')
const MUTATION_HEADERS = { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }

export class ApiRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'ApiRequestError'
  }
}

/** 服务端错误已经脱敏；此处再屏蔽旧服务可能返回的绝对路径。 */
function safeErrorText(text: string): string {
  return text
    .replace(/[A-Za-z]:[\\/][^\n\r"<>]*/g, '[本地路径]')
    .replace(/(?:\\\\[^\\\s]+\\|\/(?:Users|home|tmp|var|private|mnt)\/)[^\n\r"<>]*/g, '[本地路径]')
    .slice(0, 600)
}

async function checkResponse(res: Response): Promise<Response> {
  if (res.ok) return res
  let detail = ''
  try {
    const raw = await res.text()
    if (res.headers.get('content-type')?.includes('application/json')) {
      const body: unknown = JSON.parse(raw)
      if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') detail = body.error
    } else detail = raw
  } catch {
    // 响应可能断开；仍可用状态码给出恢复指引。
  }
  const fallback = res.status === 409
    ? '工作区正被其他进程写入，请稍后重试。'
    : res.status === 413
      ? '页面超过容量上限，请压缩或减少内联资源后重试。'
      : res.status >= 500
        ? '工作区操作失败，请检查文件状态后重试。'
        : '操作已被拒绝，请检查输入和工作区状态后重试。'
  throw new ApiRequestError(res.status, `操作失败（${res.status}）：${res.status >= 500 ? fallback : safeErrorText(detail.trim()) || fallback}`)
}

async function mutate(path: string, data: Record<string, unknown>): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`${API_ROOT}/api/${path}`, {
      method: 'POST',
      headers: authHeaders(MUTATION_HEADERS),
      body: JSON.stringify(data),
    })
  } catch {
    throw new ApiRequestError(0, '无法连接工作台服务，请检查服务是否仍在运行后重试。')
  }
  await checkResponse(res)
  // Successful mutations may deliberately preserve a legacy page and warn about
  // deferred navigation. Surface this without turning a committed write into failure.
  try {
    const body: unknown = await res.clone().json()
    if (body && typeof body === 'object' && 'warnings' in body && Array.isArray(body.warnings)) {
      const warnings = body.warnings.filter((value): value is string => typeof value === 'string').map(safeErrorText)
      if (warnings.length) window.dispatchEvent(new CustomEvent('dsh-html-studio-warning', { detail: warnings.join('；') }))
    }
  } catch { /* A successful non-JSON response remains successful. */ }
  return res
}

export async function fetchProject(ws: string): Promise<ApiProject> {
  const res = await fetch(`${API_ROOT}/api/project?ws=${encodeURIComponent(ws)}`, { headers: authHeaders() })
  if (!res.ok) throw new Error(`project ${res.status}`)
  return (await res.json()) as ApiProject
}

export async function fetchDesignSystems(ws: string): Promise<ApiDesignCatalog | null> {
  try {
    const res = await fetch(`${API_ROOT}/api/design-systems?ws=${encodeURIComponent(ws)}`, { headers: authHeaders() })
    if (!res.ok) return null
    return (await res.json()) as ApiDesignCatalog
  } catch {
    return null
  }
}

export async function fetchSelection(ws: string): Promise<ApiSelection | null> {
  const res = await fetch(`${API_ROOT}/api/selection?ws=${encodeURIComponent(ws)}`, { headers: authHeaders() })
  if (!res.ok) return null
  const data = (await res.json()) as { selection: ApiSelection | null }
  return data.selection
}

/** 导出当前页面的原始 HTML（不注入探针）。includeMap=false 时剥离主题映射覆盖块。 */
export async function fetchPageHtml(ws: string, pageId: string, options: { includeMap?: boolean } = {}): Promise<string> {
  const map = options.includeMap === false ? '&map=0' : ''
  const res = await fetch(
    `${API_ROOT}/api/page-html?ws=${encodeURIComponent(ws)}&id=${encodeURIComponent(pageId)}${map}`,
    { headers: authHeaders() },
  )
  await checkResponse(res)
  return await res.text()
}

/** 导出当前页面的 PNG 截图（完整页面）。 */
export async function fetchPagePng(ws: string, pageId: string): Promise<Blob> {
  const res = await mutate('page-png', { ws, id: pageId })
  return await res.blob()
}

export interface ApiStylePageUsage {
  id: string
  title: string
  tokenized: boolean
}

export interface ApiThemeMapPage {
  id: string
  title: string
  mapped: number
  skipped: number
  applied: boolean
  /** 页面自身是否已引用设计变量或组件类。 */
  tokenized: boolean
}

export interface ApiThemeMapSummary {
  mapped: number
  skipped: number
  pages: ApiThemeMapPage[]
}

export interface ApiDesignStyleResult {
  ok: boolean
  styleId: string | null
  name: string | null
  pagesUpdated: number
  missingIcons: string[]
  scriptIcons: string[]
  warnings: string[]
  pageUsage: ApiStylePageUsage[]
  themeMap: ApiThemeMapSummary
}

export interface ApiThemeMapResult {
  ok: boolean
  action: 'remove' | 'apply'
  styleId: string | null
  pagesUpdated: number
  themeMap: ApiThemeMapSummary
  pageId?: string
}

/** 移除或按当前锁定风格重新应用主题映射覆盖层；传 pageId 只处理该页。 */
export async function postThemeMap(ws: string, action: 'remove' | 'apply', pageId?: string): Promise<ApiThemeMapResult> {
  const res = await mutate('theme-map', pageId ? { ws, action, pageId } : { ws, action })
  return (await res.json()) as ApiThemeMapResult
}

export interface ApiTokenizeRequest {
  styleId: string | null
  styleName: string | null
  pages: { id: string; title: string; mapped: number; skipped: number; tokenized: boolean }[]
  /** 可直接粘贴到对话的改写请求；空字符串表示无需改写或未锁定风格。 */
  text: string
}

/** 生成「让 AI 把页面改写为 token 页面」的请求文本（只读，不写盘）。 */
export async function fetchTokenizeRequest(ws: string, pageId?: string): Promise<ApiTokenizeRequest> {
  const page = pageId ? `&page=${encodeURIComponent(pageId)}` : ''
  const res = await fetch(`${API_ROOT}/api/tokenize-request?ws=${encodeURIComponent(ws)}${page}`, { headers: authHeaders() })
  await checkResponse(res)
  return (await res.json()) as ApiTokenizeRequest
}

/** 切换风格前的只读预览（不写盘）。 */
export interface ApiStylePreviewPage {
  id: string
  title: string
  tokenized: boolean
  mapped: number
  skipped: number
  applied: boolean
  changed: boolean
  skips: { selector: string; prop: string; value: string; reason: string }[]
  css: string
}

export interface ApiStylePreview {
  ok: boolean
  styleId: string | null
  name: string | null
  pagesUpdated: number
  missingIcons: string[]
  missingIconCount: number
  pageUsage: ApiStylePageUsage[]
  themeMap: ApiThemeMapSummary
  pages: ApiStylePreviewPage[]
}

/** 预览切换风格后的页面变化；确认后需再调用 postDesignStyle 才会写入。 */
export async function postDesignStylePreview(ws: string, styleId: string | null): Promise<ApiStylePreview> {
  const res = await mutate('design-style-preview', { ws, styleId })
  return (await res.json()) as ApiStylePreview
}

/** 切换项目设计风格；styleId 为 null 表示「自由发挥」（解除锁定，保留页面旧样式块）。 */
export async function postDesignStyle(ws: string, styleId: string | null): Promise<ApiDesignStyleResult> {
  const res = await mutate('design-style', { ws, styleId })
  return (await res.json()) as ApiDesignStyleResult
}

/** 修改页面显示名称（只改项目节点 title，不改动磁盘上的 HTML 文件名）。 */
export async function postRenamePage(ws: string, pageId: string, title: string): Promise<void> {
  await mutate('page-rename', { ws, id: pageId, title })
}

/** 删除指定页面（连带页面 HTML、批注与简报）。 */
export async function postDeletePage(ws: string, pageId: string): Promise<void> {
  await mutate('page-delete', { ws, id: pageId })
}

export async function postSelection(
  ws: string,
  pageId: string,
  kind: 'page' | 'element',
  payload?: Record<string, unknown>,
): Promise<void> {
  await mutate('selection', { ws, pageId, kind, payload })
}

export interface CommentInput {
  pageId: string
  xpath: string
  tagName: string
  textContent?: string
  note: string
}

/** 批注变更：add / resolve（含 reopen，resolved=false）/ remove（ids 省略即清空）。 */
export async function postCommentOp(
  ws: string,
  op: 'add' | 'resolve' | 'remove',
  data: CommentInput | { ids?: string[]; resolved?: boolean },
): Promise<boolean> {
  await mutate('comments', { ws, op, ...data })
  return true
}

/** 页面 iframe 地址：调用方无需再自己拼 ws/secret/版本参数。 */
export function pageUrl(ws: string, pageId: string, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ ws })
  for (const [key, value] of Object.entries(extra)) if (value !== '') params.set(key, value)
  const secret = canvasSecret()
  if (secret) params.set('secret', secret)
  return `${location.pathname}page/${encodeURIComponent(pageId)}?${params.toString()}`
}

export interface EventHandlers {
  onProject?: () => void
  onSelection?: () => void
}

/**
 * 订阅 project / selection 事件。
 *
 * 用 fetch 流而不是 EventSource：EventSource 无法设置 Authorization 头，
 * 依赖 cookie 会在第三方 iframe 里 404。断线按 0.5s–3s 退避重连，清理即中止。
 */
export function subscribeEvents(ws: string, handlers: EventHandlers): () => void {
  const controller = new AbortController()
  let closed = false
  let attempt = 0

  const dispatch = (block: string): void => {
    const event = /^event: (\S+)$/m.exec(block)?.[1]
    if (event === 'project') handlers.onProject?.()
    else if (event === 'selection') handlers.onSelection?.()
  }

  const run = async (): Promise<void> => {
    while (!closed) {
      try {
        const res = await fetch(`${API_ROOT}/api/events?ws=${encodeURIComponent(ws)}`, {
          headers: authHeaders(),
          signal: controller.signal,
        })
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
        attempt = 0
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done || closed) break
          buffer += decoder.decode(value, { stream: true })
          let boundary = buffer.indexOf('\n\n')
          while (boundary >= 0) {
            dispatch(buffer.slice(0, boundary))
            buffer = buffer.slice(boundary + 2)
            boundary = buffer.indexOf('\n\n')
          }
        }
      } catch {
        /* 断线/中止都走下面的退避重连 */
      }
      if (closed) return
      attempt = Math.min(attempt + 1, 6)
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
    }
  }

  void run()
  return () => {
    closed = true
    controller.abort()
  }
}
