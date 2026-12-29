import { clearNavigationCache } from './navigation.js'
/**
 * 本地 HTML 工作台服务（127.0.0.1 单例）。
 *
 * 为什么是本地服务：DSH 插件是 headless 的，无法内嵌窗口，因此工作台前端以
 * 「本地 HTTP 服务 + 浏览器打开」的方式呈现（方案 A）。
 *
 * 生命周期：模块级单例，跨工具调用存活；`unref()` 使其不阻塞宿主退出；
 * 最后一个插件实例 dispose 时关闭服务，旧链接及授权随之失效。
 *
 * 安全：
 *  - 只绑定 127.0.0.1；校验 Host 头。
 *  - 静态资源白名单（非目录遍历）。
 *  - 原型 HTML 视为不可信：iframe 无 allow-same-origin + `/page/:id` 严格 CSP + nosniff。
 *  - 变更路由要求自定义头 `x-dsh-html-studio: 1`（跨源无法带自定义头 → 天然防 CSRF）。
 */
import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeId } from './ids.js'
import { assertReadableFile, PathBoundaryError } from './paths.js'
import { loadDesignCatalog } from './design.js'
import { applyPageThemeMap, applyProjectStyle, buildTokenizeRequest, previewProjectStyle, projectThemeMapSummary, removeProjectThemeMap } from './designOps.js'
import { stripThemeMap } from './themeMap.js'
import { exportPagePng } from './pagePng.js'
import { injectProbe } from './probe.js'
import { clearNavGraphCache } from './navGraph.js'
import { formatPublicError, reportError } from './errors.js'
import {
  addComment,
  projectEvents,
  projectIssue,
  readComments,
  readPageHtml,
  readProject,
  readSelection,
  removeComments,
  removeNode,
  renameNode,
  setCommentsResolved,
  writeSelection,
  type Selection,
} from './project.js'

const WEB_DIR = fileURLToPath(new URL('./web/', import.meta.url))

const DEFAULT_PORT = 43217
/** 插件 config 指定的优先端口；所有 ensureServer 调用都跟随它。 */
let configuredPort = DEFAULT_PORT
const MUTATION_HEADER = 'x-dsh-html-studio'
const MAX_BODY = 4 * 1024 * 1024
/** 超限响应发出后，最多再等这么久让客户端发完请求体。 */
const BODY_DRAIN_MS = 2000

interface ServerState {
  server: http.Server
  port: number
  tokens: Map<string, { cwd: string; secret: string; scope: string }>
  sse: Map<string, Set<http.ServerResponse>>
  onChange: ({ cwd }: { cwd: string }) => void
  onSelection: ({ cwd }: { cwd: string }) => void
}

let state: ServerState | null = null
let starting: Promise<ServerState> | null = null
let stopping: Promise<void> | null = null

function tokenFor(cwd: string): string | undefined {
  return [...(state?.tokens ?? [])].find(([, workspace]) => workspace.cwd === cwd)?.[0]
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      const addr = server.address()
      resolve(typeof addr === 'object' && addr ? addr.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}

async function listenWithFallback(server: http.Server, preferred: number): Promise<number> {
  if (preferred === 0) return listen(server, 0)
  for (let i = 0; i < 21; i++) {
    try {
      return await listen(server, preferred + i)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err
    }
  }
  return listen(server, 0)
}

export interface ServerHandle {
  token: string
  port: number
  url: string
}

/** 设置优先监听端口（插件 config.port）；已启动的服务不受影响。 */
export function configurePort(port: number): void {
  configuredPort = port
}

export async function ensureServer(cwd: string, preferredPort = configuredPort): Promise<ServerHandle> {
  if (stopping) await stopping
  if (!state && !starting) starting = (async () => {
    const server = http.createServer(handleRequest)
    server.on('clientError', (_err, socket) => socket.destroy())
    const port = await listenWithFallback(server, preferredPort)
    server.unref()
    const created: ServerState = {
      server, port, tokens: new Map(), sse: new Map(),
      onChange: ({ cwd }) => { const token = tokenFor(cwd); if (token) broadcast(created, token, 'project') },
      onSelection: ({ cwd }) => { const token = tokenFor(cwd); if (token) broadcast(created, token, 'selection') },
    }
    state = created
    projectEvents.on('change', created.onChange)
    projectEvents.on('selection', created.onSelection)
    return created
  })()
  if (starting) {
    try { await starting } finally { starting = null }
  }
  if (!state) throw new Error('工作台服务已关闭，请重试。')
  let token = tokenFor(cwd)
  if (!token) {
    token = randomBytes(16).toString('hex')
    state.tokens.set(token, { cwd, secret: randomBytes(32).toString('hex'), scope: randomBytes(16).toString('hex') })
  }
  const { secret, scope } = state.tokens.get(token)!
  return { token, port: state.port, url: `http://127.0.0.1:${state.port}/w/${scope}/?ws=${token}#${secret}` }
}

export function currentUrl(cwd: string): string | null {
  if (!state) return null
  const token = tokenFor(cwd)
  if (!token) return null
  const { scope, secret } = state.tokens.get(token)!
  return `http://127.0.0.1:${state.port}/w/${scope}/?ws=${token}#${secret}`
}

/** 关闭服务、断开事件流并撤销所有工作区授权。 */
export async function shutdownCanvasServer(): Promise<void> {
  clearNavigationCache()
  clearNavGraphCache()
  if (stopping) return stopping
  if (starting) await starting
  if (!state) return
  const s = state
  state = null
  projectEvents.off('change', s.onChange)
  projectEvents.off('selection', s.onSelection)
  for (const set of s.sse.values()) {
    for (const res of set) {
      try {
        res.end()
      } catch {
        /* ignore */
      }
    }
  }
  stopping = new Promise<void>((resolve) => {
    s.server.close(() => resolve())
    s.server.closeAllConnections()
  })
  try { await stopping } finally { stopping = null }
}

/** 旧测试与本地脚本仍在使用的别名。 */
export const shutdownForTests = shutdownCanvasServer

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

const ASSET_TYPES: Record<string, string> = {
  'canvas.js': 'application/javascript; charset=utf-8',
  'canvas.css': 'text/css; charset=utf-8',
  'canvas.js.map': 'application/json; charset=utf-8',
}

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  try {
    routeRequest(req, res)
  } catch (err) {
    // 同步异常（例如读页面文件失败）不能打垮进程。
    reportError(err, '请求处理失败')
    // 响应头已发出时无法再改状态码，只能断开，否则客户端会一直挂起。
    if (res.headersSent) res.destroy()
    // 越界/符号链接属于调用方输入问题，按 403 明确拒绝，不伪装成服务端故障。
    else {
      const error = formatPublicError(err)
      send(res, error.status, 'text/plain; charset=utf-8', error.status === 500 ? 'internal error' : error.message)
    }
  }
}

function routeRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  const host = req.headers.host
  if (!host || !isLocalHost(host)) {
    return send(res, 403, 'text/plain; charset=utf-8', 'forbidden host')
  }
  // 基址只用于解析路径和查询串。'//' 这样的请求路径会让 new URL 抛错。
  let url: URL
  try {
    url = new URL(req.url ?? '/', 'http://127.0.0.1')
  } catch {
    return send(res, 400, 'text/plain; charset=utf-8', 'bad request')
  }
  const scope = url.pathname.match(/^\/w\/([0-9a-f]{32})(\/.*)$/)
  const path = scope?.[2] ?? url.pathname
  const queryWorkspace = url.searchParams.get('ws')
  // 文档外壳不校验 token：过期的 iframe 只要还能加载壳，页面就能发现 401/404
  // 并通过 postMessage 请父页面重新 launch。壳本身不含任何工作区数据。
  const isDocument = path === '/'
  if (!isDocument && scope && queryWorkspace && state?.tokens.get(queryWorkspace)?.scope !== scope[1]) {
    return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
  }

  // 浏览器发送 Origin 时必须与监听地址完全一致。非浏览器客户端仍需凭证。
  if (req.headers.origin && req.headers.origin !== `http://${host}`) {
    return send(res, 403, 'text/plain; charset=utf-8', 'forbidden origin')
  }

  if (req.method === 'GET' && path === '/healthz') {
    return send(res, 200, 'text/plain; charset=utf-8', 'ok')
  }

  if (req.method === 'GET' && path === '/') {
    return serveStatic(res, 'index.html')
  }

  if (req.method === 'GET' && path.startsWith('/assets/')) {
    const name = path.slice('/assets/'.length)
    if (name in ASSET_TYPES) return serveStatic(res, name, ASSET_TYPES[name])
    return send(res, 404, 'text/plain; charset=utf-8', 'not found')
  }

  if (req.method === 'GET' && path === '/api/design-systems') {
    // 带 ws 时把当前工作区的自定义设计系统一并返回；不带则只有内置（向后兼容）。
    const ws = url.searchParams.get('ws')
    const cwd = resolveCwd(ws, req)
    if (ws && !cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    try {
      return sendJson(res, loadDesignCatalog(cwd ?? undefined))
    } catch (err) {
      return sendErrorJson(res, err)
    }
  }

  if (req.method === 'GET' && path === '/api/project') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    const project = readProject(cwd)
    const issue = projectIssue(cwd)
    // 工作台刷新后需要恢复映射状态；从页面覆盖块汇总，不写入 project.json。
    const themeMap = projectThemeMapSummary(cwd)
    return sendJson(res, { ...project, themeMap, ...(issue ? { issue } : {}) })
  }

  if (req.method === 'GET' && path === '/api/events') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    return handleSse(res, tokenFor(cwd)!)
  }

  if (req.method === 'GET' && path.startsWith('/page/')) {
    const queryWorkspace = url.searchParams.get('ws')
    const cwd = resolveCwd(queryWorkspace, req, { allowQuerySecret: true })
    if (!cwd) {
      // 页面内脚本执行 location.href='missing.html' 时，相对地址会丢掉 ?ws=...&secret=...
      // 浏览器仍会请求本工作区的 /w/<scope>/page/*。这种情况不能读取任何页面数据，
      // 但可以返回一个不含工作区信息的友好 404，让父页面把 iframe 恢复回原页面。
      if (queryWorkspace === null) return sendMissingPage(res)
      return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    }
    let id: string
    try {
      id = decodeURIComponent(path.slice('/page/'.length))
    } catch (err) {
      // 畸形百分号编码会抛 URIError；不能让它变成未捕获异常。
      if (err instanceof URIError) return send(res, 400, 'text/plain; charset=utf-8', 'bad page id')
      throw err
    }
    const html = readPageHtml(cwd, id)
    if (html === null) return sendMissingPage(res)
    // 注入探针：iframe 内做元素命中/选择/编辑（CSP 已允许内联脚本）。
    // preview=1 只切换探针行为（不选中/不转发滚轮），不新增任何数据入口。
    return sendUntrustedHtml(res, injectProbe(html, { preview: url.searchParams.get('preview') === '1' }))
  }

  if (req.method === 'GET' && path === '/api/selection') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    return sendJson(res, { selection: readSelection(cwd) })
  }

  if (req.method === 'GET' && path === '/api/comments') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    return sendJson(res, { comments: readComments(cwd) })
  }

  if (req.method === 'GET' && path === '/api/page-html') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    const id = url.searchParams.get('id') ?? ''
    let html = id ? readPageHtml(cwd, id) : null
    if (html === null) return send(res, 404, 'text/plain; charset=utf-8', 'not found')
    // map=0：导出不含主题映射覆盖块与内联标记的原始硬编码页面（默认保留覆盖层）。
    if (url.searchParams.get('map') === '0') html = stripThemeMap(html)
    // 导出的是未注入探针的原始页面 HTML；前端用 anchor.download 指定文件名。
    return send(res, 200, 'text/html; charset=utf-8', html)
  }

  if (req.method === 'GET' && path === '/api/tokenize-request') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    const pageId = url.searchParams.get('page') ?? ''
    try {
      if (pageId) assertSafeId(pageId)
      return sendJson(res, buildTokenizeRequest(cwd, pageId || undefined))
    } catch (err) {
      return sendErrorJson(res, err)
    }
  }

  if (req.method === 'POST') {
    if (String(req.headers[MUTATION_HEADER] ?? '') !== '1') {
      return send(res, 403, 'text/plain; charset=utf-8', 'missing header')
    }
    if (path === '/api/auth') return readJsonBody(req, res, () => {}, 1024, true)
    if (path === '/api/selection') return handleSelection(req, res)
    if (path === '/api/comments') return handleComments(req, res)
    if (path === '/api/design-style') return handleDesignStyle(req, res)
    if (path === '/api/design-style-preview') return handleDesignStylePreview(req, res)
    if (path === '/api/page-rename') return handlePageRename(req, res)
    if (path === '/api/page-delete') return handlePageDelete(req, res)
    if (path === '/api/page-png') return handlePagePng(req, res)
    if (path === '/api/theme-map') return handleThemeMap(req, res)
  }

  return send(res, 404, 'text/plain; charset=utf-8', 'not found')
}

/** Every asynchronous request callback uses the same status and redaction policy. */
function sendErrorJson(res: http.ServerResponse, err: unknown): void {
  reportError(err, '请求处理失败')
  if (res.headersSent) { res.destroy(); return }
  const error = formatPublicError(err)
  send(res, error.status, 'application/json; charset=utf-8', JSON.stringify({
    error: error.status === 500 ? 'internal error' : error.message,
  }))
}

// ---------------------------------------------------------------------------
// 变更路由（body 读取 + 分发）
// ---------------------------------------------------------------------------

function readJsonBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  onBody: (body: Record<string, unknown>) => void,
  maxBytes = MAX_BODY,
  bootstrap = false,
): void {
  let raw = ''
  let rejected = false
  req.setEncoding('utf8')
  req.on('error', () => {
    /* 客户端断开，或超限后 destroy */
  })
  req.on('data', (chunk: string) => {
    if (rejected) return
    raw += chunk
    if (raw.length > maxBytes) {
      rejected = true
      raw = ''
      // 带着未读数据断开时系统会发 RST，客户端读不到 413（Windows 上必现）。
      // 所以继续读取并丢弃剩余数据；对方迟迟发不完才断开，避免连接被无限占用。
      const drain = setTimeout(() => req.destroy(), BODY_DRAIN_MS)
      drain.unref()
      req.once('close', () => clearTimeout(drain))
      send(res, 413, 'application/json; charset=utf-8', JSON.stringify({ error: 'body too large' }))
    }
  })
  req.on('end', () => {
    if (rejected || res.writableEnded || res.headersSent) return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw || '{}')
    } catch {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'bad json' }))
    }
    // JSON 合法不代表是对象：字面量 null 会让后面的属性读取抛错。
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'bad json' }))
    }
    const body = parsed as Record<string, unknown>
    // 这里运行在 end 事件回调内，handleRequest 的 try/catch 接不住，所有变更路由在此统一兜底。
    try {
      const ws = typeof body.ws === 'string' ? body.ws : null
      const scope = (req.url ?? '').match(/^\/w\/([0-9a-f]{32})\//)
      if (scope && (!ws || state?.tokens.get(ws)?.scope !== scope[1])) return send(res, 404, 'application/json; charset=utf-8', '{"error":"unknown workspace"}')
      if (bootstrap) {
        const secret = typeof body.secret === 'string' ? body.secret : ''
        if (!ws || !validSecret(ws, secret)) return send(res, 404, 'application/json; charset=utf-8', '{"error":"unknown workspace"}')
        res.setHeader('Set-Cookie', `canvas_${ws}=${secret}; HttpOnly; SameSite=Strict; Path=/w/${state!.tokens.get(ws)!.scope}/`)
        res.setHeader('Cache-Control', 'no-store')
        return sendJson(res, { ok: true })
      }
      const cwd = resolveCwd(ws, req)
      if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
      onBody({ ...body, __cwd: cwd })
    } catch (err) {
      sendErrorJson(res, err)
    }
  })
}

function handleSelection(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const pageId = typeof body.pageId === 'string' ? body.pageId : ''
    const kind = body.kind === 'page' ? 'page' : 'element'
    if (!pageId) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing pageId' }))
    assertSafeId(pageId)
    const raw = body.payload as Record<string, unknown> | undefined
    const selection: Selection = {
      pageId,
      kind,
      at: Date.now(),
      ...(kind === 'element' && raw
        ? {
            element: {
              xpath: String(raw.xpath ?? ''),
              tagName: String(raw.tagName ?? ''),
              textContent: typeof raw.textContent === 'string' ? raw.textContent : undefined,
              computedStyles:
                raw.computedStyles && typeof raw.computedStyles === 'object'
                  ? (raw.computedStyles as Record<string, string>)
                  : undefined,
            },
          }
        : {}),
    }
    writeSelection(cwd, selection)
    return sendJson(res, { ok: true })
  })
}

function handleComments(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const op = String(body.op ?? '')
    if (op === 'add') {
      const comment = addComment(cwd, {
        pageId: typeof body.pageId === 'string' ? body.pageId : '',
        xpath: typeof body.xpath === 'string' ? body.xpath : '',
        tagName: typeof body.tagName === 'string' ? body.tagName : undefined,
        textContent: typeof body.textContent === 'string' ? body.textContent : undefined,
        note: typeof body.note === 'string' ? body.note : '',
      })
      return sendJson(res, { ok: true, comment })
    }
    if (op === 'resolve') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === 'string') : []
      const changed = setCommentsResolved(cwd, ids, body.resolved !== false)
      return sendJson(res, { ok: true, changed })
    }
    if (op === 'remove') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === 'string') : undefined
      const removed = removeComments(cwd, ids)
      return sendJson(res, { ok: true, removed })
    }
    return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: `unknown op: ${op}` }))
  })
}

function readStyleId(body: Record<string, unknown>): { ok: true; styleId: string | null } | { ok: false } {
  const raw = body.styleId
  if (raw === null || raw === 'free') return { ok: true, styleId: null }
  if (typeof raw === 'string' && raw.trim()) return { ok: true, styleId: raw.trim() }
  return { ok: false }
}

function handleDesignStyle(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const parsed = readStyleId(body)
    if (!parsed.ok) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'invalid styleId' }))
    const result = applyProjectStyle(cwd, parsed.styleId)
    return sendJson(res, { ok: true, ...result })
  })
}

/** 「先预览、确认后写入」：只返回切换后的页面变化与覆盖 CSS，不写盘。 */
function handleDesignStylePreview(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const parsed = readStyleId(body)
    if (!parsed.ok) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'invalid styleId' }))
    const result = previewProjectStyle(cwd, parsed.styleId)
    return sendJson(res, { ok: true, ...result })
  })
}

/**
 * 服务端主题映射层操作：
 *  - remove：移除页面（全部，或传 pageId 只处理该页）的 `<style id="dsh-theme-map">` 与内联标记，保留风格锁定与 token 块；
 *  - apply：按当前锁定风格重新生成映射（传 pageId 只处理该页）。
 */
function handleThemeMap(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const action = body.action
    if (action !== 'remove' && action !== 'apply') {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'invalid action' }))
    }
    const rawPage = body.pageId
    let pageId: string | undefined
    if (rawPage !== undefined && rawPage !== null && rawPage !== '') {
      if (typeof rawPage !== 'string') {
        return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'invalid pageId' }))
      }
      assertSafeId(rawPage)
      pageId = rawPage
    }
    if (action === 'remove') {
      const result = removeProjectThemeMap(cwd, { pageId })
      return sendJson(res, { ok: true, action, ...(pageId ? { pageId } : {}), ...result })
    }
    if (pageId) {
      const result = applyPageThemeMap(cwd, pageId)
      return sendJson(res, { ok: true, action, pageId, ...result })
    }
    const styleId = readProject(cwd).design?.styleId ?? null
    if (!styleId) {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: '当前为自由发挥，没有可应用的风格' }))
    }
    const result = applyProjectStyle(cwd, styleId)
    return sendJson(res, { ok: true, action, ...result })
  })
}

function handlePageRename(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing page id' }))
    assertSafeId(id)
    const rawTitle = typeof body.title === 'string' ? body.title : ''
    const title = rawTitle.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
    if (!title) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: '页面名称不能为空' }))
    const project = readProject(cwd)
    if (!project.nodes.some((n) => n.id === id)) {
      return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'page not found' }))
    }
    renameNode(cwd, id, title)
    return sendJson(res, { ok: true, id, title })
  })
}

function handlePageDelete(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing page id' }))
    assertSafeId(id)
    const project = readProject(cwd)
    if (!project.nodes.some((n) => n.id === id)) {
      return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'page not found' }))
    }
    const next = removeNode(cwd, id)
    return sendJson(res, { ok: true, id, remaining: next.nodes.length })
  })
}

function handlePagePng(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing page id' }))
    assertSafeId(id)
    const project = readProject(cwd)
    if (!project.nodes.some((n) => n.id === id)) {
      return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'page not found' }))
    }
    void exportPagePng(cwd, id)
      .then((png) => {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(png.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        res.end(png)
      })
      .catch((err) => sendErrorJson(res, err))
  })
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------

function handleSse(res: http.ServerResponse, token: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('retry: 2000\n\n')
  const s = state
  if (!s) {
    res.end()
    return
  }
  const set = s.sse.get(token) ?? new Set<http.ServerResponse>()
  set.add(res)
  s.sse.set(token, set)
  const keepAlive = setInterval(() => {
    try {
      res.write(': ka\n\n')
    } catch {
      /* ignore */
    }
  }, 25000)
  keepAlive.unref()
  res.on('close', () => {
    clearInterval(keepAlive)
    set.delete(res)
  })
}

function broadcast(s: ServerState, token: string, event = 'project'): void {
  const set = s.sse.get(token)
  if (!set) return
  const frame = `event: ${event}\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`
  for (const res of set) {
    try {
      res.write(frame)
    } catch {
      /* client gone */
    }
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function validSecret(token: string, secret: string): boolean {
  const expected = state?.tokens.get(token)?.secret
  if (!expected || !/^[0-9a-f]{64}$/.test(secret)) return false
  return timingSafeEqual(Buffer.from(secret, 'hex'), Buffer.from(expected, 'hex'))
}

function resolveCwd(token: string | null, req: http.IncomingMessage, options: { allowQuerySecret?: boolean } = {}): string | null {
  if (!token || !state) return null
  const cookieName = `canvas_${token}=`
  const cookie = (req.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(cookieName))?.slice(cookieName.length) ?? ''
  const bearer = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ?? ''
  let secret = bearer || cookie
  // 页面 iframe 是文档导航，无法带 Authorization 头；跨站 iframe 里 cookie 又可能被
  // 浏览器丢弃，因此只对被嵌入的 GET /page/* 允许 fragment 凭证随查询串传入。
  if (!secret && options.allowQuerySecret === true && req.method === 'GET') {
    try {
      secret = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('secret') ?? ''
    } catch {
      secret = ''
    }
  }
  if (!validSecret(token, secret)) return null
  return state.tokens.get(token)?.cwd ?? null
}

function isLocalHost(host: string): boolean {
  const name = host.split(':')[0]?.toLowerCase()
  return name === '127.0.0.1' || name === 'localhost'
}

function serveStatic(res: http.ServerResponse, name: string, type = 'text/html; charset=utf-8'): void {
  const file = join(WEB_DIR, name)
  if (!existsSync(file)) return send(res, 404, 'text/plain; charset=utf-8', 'asset not built')
  const headers: Record<string, string> = {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    // 工作台前端随插件升级；本地静态资源不缓存，避免升级后仍跑旧 canvas.js。
    'Cache-Control': 'no-store',
  }
  if (name === 'index.html') {
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'"
  }
  res.writeHead(200, headers)
  res.end(readFileSync(file))
}

/**
 * 友好 404：脚本跳到不存在页面时，iframe 不会被纯文本错误页占据。
 * 页面不含任何工作区信息/URL/凭证；只通知父页面恢复原页面。
 */
const MISSING_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>跳转目标不存在</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; padding: 24px; background: #faf7f0; color: #2b2b2b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  main { width: min(520px, 100%); padding: 24px 26px; background: #fffdf8; border: 1.5px solid #2b2b2b; border-radius: 16px 6px 15px 7px / 7px 16px 6px 15px; box-shadow: 2px 3px 0 rgba(43,43,43,.1), 0 6px 18px rgba(43,43,43,.06); }
  h1 { margin: 0 0 8px; font-size: 20px; }
  p { margin: 6px 0; color: #6b6152; line-height: 1.55; font-size: 13px; }
  .mark { display: inline-block; margin-bottom: 10px; font-size: 11px; color: #b85a24; }
</style>
</head>
<body data-dsh-html-studio-missing-page="1">
<main>
  <span class="mark">dsh-html-studio</span>
  <h1>跳转目标不存在</h1>
  <p>链接指向的页面没有找到，正在返回原页面…</p>
  <p id="dsh-html-studio-missing-note">如果页面没有自动返回，请刷新工作台。</p>
</main>
<script>
(function () {
  var stopped = false;
  function notify() {
    try { parent.postMessage({ type: "__vd_page_missing" }, "*"); } catch (error) {}
  }
  notify();
  var count = 0;
  var timer = setInterval(function () {
    if (stopped) return;
    notify();
    if (++count < 8) return;
    stopped = true;
    clearInterval(timer);
  }, 250);
  window.addEventListener("pagehide", function () {
    stopped = true;
    clearInterval(timer);
  });
})();
</script>
</body>
</html>
`

function sendMissingPage(res: http.ServerResponse): void {
  res.writeHead(404, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  })
  res.end(MISSING_PAGE_HTML)
}

function sendUntrustedHtml(res: http.ServerResponse, html: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    // 页面 URL 可能带 fragment 凭证的查询副本（仅供 GET /page/* 鉴权）；
    // 禁止任何 Referer 外发。
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; " +
      "script-src 'unsafe-inline' 'unsafe-eval'; font-src data:; connect-src 'none'; form-action 'none'",
  })
  res.end(html)
}

function sendJson(res: http.ServerResponse, body: unknown): void {
  send(res, 200, 'application/json; charset=utf-8', JSON.stringify(body))
}

function send(res: http.ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
  res.end(body)
}
