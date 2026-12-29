/**
 * HTML 工作台应用：左侧页面列表 + 当前页 HTML iframe + 点选探针 + 检查器 + 实时刷新。
 *
 * 同一时刻只渲染一个页面（iframe 全屏预览当前页）；页面列表只用于切换/删除。
 * 右上角风格 chip 可点开切换设计风格（等价于 dsh_html_style action=set，AI 入口保留）；
 * 底部导出栏可下载当前页原始 HTML 或 PNG 截图。
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { copyText } from './clipboard'
import {
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
} from './constants'
import { EmptyState } from './EmptyState'
import { DownloadIcon, ImageIcon, PanelIcon } from './icons'
import { PageListSidebar } from './PageListSidebar'
import { postToPage, registerIframe, unregisterIframe, useProbeBridge } from './ProbeBridge'
import { SelectionPanel } from './SelectionPanel'
import { StylePreviewDialog } from './StylePreviewDialog'
import { StyleSwitcher } from './StyleSwitcher'
import {
  ApiRequestError,
  fetchDesignSystems,
  fetchPageHtml,
  fetchPagePng,
  fetchProject,
  fetchSelection,
  fetchTokenizeRequest,
  pageUrl,
  postCommentOp,
  postDeletePage,
  postDesignStyle,
  postDesignStylePreview,
  postRenamePage,
  postSelection,
  postThemeMap,
  subscribeEvents,
  type ApiComment,
  type ApiDesignCatalog,
  type ApiPageNode,
  type ApiSelection,
  type ApiStylePreview,
  type ApiThemeMapSummary,
} from './api'

const params = new URLSearchParams(location.search)
const ws = params.get('ws') ?? ''
/** 初始预览页（?page=<id>）；不存在时回退到 index 或第一页。 */
const initialPage = params.get('page') ?? ''
const SIDEBAR_KEY = 'dsh-html-studio:sidebar-open'
const SIDEBAR_WIDTH_KEY = 'dsh-html-studio:sidebar-width'

function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, width)))
}

function readSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY)
    if (raw === null) return SIDEBAR_WIDTH_DEFAULT
    return clampSidebarWidth(Number(raw))
  } catch {
    return SIDEBAR_WIDTH_DEFAULT
  }
}

function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== '0'
  } catch {
    return true
  }
}

function updateUrlPage(pageId: string): void {
  try {
    const next = new URLSearchParams(location.search)
    next.set('page', pageId)
    history.replaceState(null, '', `${location.pathname}?${next.toString()}${location.hash}`)
  } catch {
    /* 地址栏不可写时仅影响刷新后记住的页面 */
  }
}

/** iframe 传来的链接文本不可信；只做纯文本展示，限制长度并去掉控制符。 */
function shortRef(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean
}

/** 当前预览页：以全屏 iframe 渲染（只渲染一个页面）。 */
function SinglePage({ pageId, pageTitle, rev, reloadToken, ws }: {
  pageId: string
  pageTitle: string
  rev?: number
  reloadToken?: number
  ws: string
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    return () => unregisterIframe(pageId)
  }, [pageId])
  return (
    <div className="single-page">
      <iframe
        key={`${pageId}:${rev ?? 0}:${reloadToken ?? 0}`}
        ref={iframeRef}
        className="single-page__iframe"
        title={pageTitle}
        src={pageUrl(ws, pageId, {
          ...(rev ? { v: String(rev) } : {}),
          ...(reloadToken ? { retry: String(reloadToken) } : {}),
        })}
        sandbox="allow-scripts"
        onLoad={() => registerIframe(pageId, iframeRef.current?.contentWindow ?? null)}
      />
    </div>
  )
}

interface CurrentPage {
  id: string
  title: string
  rev?: number
}

/** 选当前预览页：优先保持指定页面，否则回退到固定 id `index`，再否则第一页。 */
function pickPage(nodes: ApiPageNode[], preferred: string | null): ApiPageNode | null {
  if (preferred) {
    const hit = nodes.find((n) => n.id === preferred)
    if (hit) return hit
  }
  return nodes.find((n) => n.id === 'index') ?? nodes[0] ?? null
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function downloadText(filename: string, text: string): void {
  downloadBlob(filename, new Blob([text], { type: 'text/html;charset=utf-8' }))
}

function safeFilename(title: string, fallback: string, ext: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  return `${clean || fallback}${ext}`
}

export default function App() {
  const [nodes, setNodes] = useState<ApiPageNode[]>([])
  const [page, setPage] = useState<CurrentPage | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen)
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [reloadTokens, setReloadTokens] = useState<Record<string, number>>({})
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [selection, setSelection] = useState<ApiSelection | null>(null)
  const [comments, setComments] = useState<ApiComment[]>([])
  const [catalog, setCatalog] = useState<ApiDesignCatalog | null>(null)
  const [design, setDesign] = useState<{ styleId: string; updatedAt: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [exportingHtml, setExportingHtml] = useState(false)
  const [exportingPng, setExportingPng] = useState(false)
  const [switchingStyle, setSwitchingStyle] = useState(false)
  const [themeMap, setThemeMap] = useState<ApiThemeMapSummary>({ mapped: 0, skipped: 0, pages: [] })
  const [themeMapBusy, setThemeMapBusy] = useState(false)
  const [rewriteBusy, setRewriteBusy] = useState(false)
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [stylePreview, setStylePreview] = useState<ApiStylePreview | null>(null)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const bottomBarRef = useRef<HTMLDivElement>(null)

  const commentsRef = useRef<ApiComment[]>([])
  commentsRef.current = comments
  const pageRef = useRef<CurrentPage | null>(null)
  pageRef.current = page
  const nodesRef = useRef<ApiPageNode[]>([])
  nodesRef.current = nodes
  /** 当前希望预览的页面 id；SSE 刷新时若仍存在就保持，不会跳回 index。 */
  const viewedRef = useRef<string | null>(initialPage || null)
  const toastTimer = useRef<number | null>(null)
  const relaunchReported = useRef(false)
  /** 页面被脚本导航到不存在地址后的恢复限流：10 秒内最多 3 次，防止死循环。 */
  const restoreMisses = useRef(new Map<string, { count: number; at: number }>())

  const showToast = useCallback((message: string, duration = 4000) => {
    setToast(message)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null
      setToast(null)
    }, duration)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    }
  }, [])

  /** 把当前页未解决的批注推给 iframe（探针按 xpath 画编号图钉）。 */
  function syncCommentsToPage(pageId: string, list: ApiComment[]): void {
    const pins = list
      .filter((c) => c.pageId === pageId && !c.resolved)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((c) => ({ xpath: c.xpath, note: c.note }))
    postToPage(pageId, '__vd_set_comments', { comments: pins })
  }

  const loadProject = useCallback(async () => {
    try {
      const project = await fetchProject(ws)
      const list = project.comments ?? []
      const pages = project.nodes
      setNodes(pages)
      const picked = pickPage(pages, viewedRef.current)
      const nextId = picked?.id ?? null
      if (nextId !== viewedRef.current) viewedRef.current = nextId
      setPage(picked ? { id: picked.id, title: picked.title, rev: picked.htmlRev } : null)
      setDesign(project.design ?? null)
      setThemeMap(project.themeMap ?? { mapped: 0, skipped: 0, pages: [] })
      setComments(list)
      setReady(true)
      setError(project.issue ?? null)
      relaunchReported.current = false
      // 把批注推给已加载的 iframe（图钉在 iframe 内绘制）。
      if (picked) syncCommentsToPage(picked.id, list)
    } catch (err) {
      const message = (err as Error).message
      setError(message)
      setReady(true)
      // 凭证过期（服务重启后旧 token 失效）时请父页面重新走 launch 换新凭证。
      // 只在 iframe 内、且每次加载最多上报一次，避免重启风暴。
      if (message === 'project 404' && !relaunchReported.current && window.parent !== window) {
        relaunchReported.current = true
        try {
          window.parent.postMessage({ type: 'dsh-html-studio:relaunch' }, '*')
        } catch {
          /* 父页面不可达时保持错误提示 */
        }
      }
    }
  }, [ws])

  const loadSelection = useCallback(async () => {
    try {
      const sel = await fetchSelection(ws)
      setSelection(sel)
    } catch {
      setError('无法读取选中状态，请检查工作台服务后重试。')
    }
  }, [ws])

  useEffect(() => {
    const onWarning = (event: Event): void => {
      const detail: unknown = (event as CustomEvent<unknown>).detail
      if (typeof detail === 'string') setMutationError('导航提示：' + detail)
    }
    window.addEventListener('dsh-html-studio-warning', onWarning)
    return () => window.removeEventListener('dsh-html-studio-warning', onWarning)
  }, [])

  const runMutation = useCallback(async (operation: () => Promise<unknown>): Promise<void> => {
    try {
      await operation()
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '操作失败，请检查工作台服务和工作区状态后重试。')
      await Promise.all([loadProject(), loadSelection()])
    }
  }, [loadProject, loadSelection])

  /**
   * 选中写盘串行化：一次页面内点击可能连着发两条选中写盘，
   * 并发到达服务端时落盘顺序没有保证，用一条链锁成请求顺序。
   */
  const selectionWrites = useRef<Promise<void>>(Promise.resolve())
  const writeSelection = useCallback(
    (pageId: string, kind: 'page' | 'element', payload?: Record<string, unknown>): void => {
      const write = selectionWrites.current.then(() => postSelection(ws, pageId, kind, payload))
      selectionWrites.current = write.catch(() => {})
      void runMutation(() => write)
    },
    [runMutation, ws],
  )

  /** 页面 iframe 被脚本导航到不存在地址后，重建 iframe 回到原页面。 */
  const restorePage = useCallback((pageId: string) => {
    const current = pageRef.current
    if (!current || current.id !== pageId) return
    const now = Date.now()
    const previous = restoreMisses.current.get(pageId)
    // 友好 404 会连发几次消息；同一次错误只恢复一次。
    if (previous && now - previous.at < 1500) return
    const count = previous && now - previous.at < 10_000 ? previous.count + 1 : 1
    restoreMisses.current.set(pageId, { count, at: now })
    if (count > 3) {
      showToast('页面反复跳转到不存在的地址，已停止自动返回；请检查页面脚本。')
      return
    }
    setReloadTokens((prev) => ({ ...prev, [pageId]: (prev[pageId] ?? 0) + 1 }))
    showToast(`跳转目标不存在，已返回「${current.title}」。`)
  }, [showToast])

  // 探针桥：点选元素 + 批注 + 外链/缺失页处理；平移缩放与跨页跳转已随画布层移除。
  useProbeBridge({
    onReady: (pageId) => {
      // iframe 就绪时补推该页批注（首屏注入可能早于项目数据到达）。
      syncCommentsToPage(pageId, commentsRef.current)
    },
    onSelect: (pageId, payload) => {
      const sel: ApiSelection = {
        pageId,
        kind: 'element',
        at: Date.now(),
        element: {
          xpath: payload.xpath,
          tagName: payload.tagName,
          textContent: payload.textContent,
          computedStyles: payload.computedStyles,
        },
      }
      setSelection(sel)
      void writeSelection(pageId, 'element', { ...payload } as Record<string, unknown>)
    },
    onNavigate: (pageId, nav) => {
      const ref = shortRef(nav.nav ?? nav.href ?? '')
      showToast(ref ? `工作台不支持页面跳转：${ref}。已标出本页可点击元素。` : '工作台不支持页面跳转。已标出本页可点击元素。')
      postToPage(pageId, '__vd_highlight_interactives')
    },
    onNavBlocked: (_pageId, payload) => {
      showToast(`外部链接不会在工作台内打开：${shortRef(payload.href)}`)
    },
    onPageMissing: (pageId) => {
      restorePage(pageId)
    },
  })

  // 批注：写盘后重拉项目（SSE 也会刷新，这里保证即时反馈）。
  const addComment = useCallback(
    async (input: { pageId: string; xpath: string; tagName: string; textContent?: string; note: string }) => {
      await runMutation(async () => { await postCommentOp(ws, 'add', input); await loadProject() })
    },
    [loadProject, runMutation, ws],
  )

  const toggleResolve = useCallback(
    async (id: string, resolved: boolean) => {
      await runMutation(async () => { await postCommentOp(ws, 'resolve', { ids: [id], resolved }); await loadProject() })
    },
    [loadProject, runMutation, ws],
  )

  const removeComment = useCallback(
    async (id: string) => {
      await runMutation(async () => { await postCommentOp(ws, 'remove', { ids: [id] }); await loadProject() })
    },
    [loadProject, runMutation, ws],
  )

  const pickPageById = useCallback((id: string) => {
    const node = nodesRef.current.find((n) => n.id === id)
    if (!node) return
    if (viewedRef.current === id && pageRef.current?.id === id) return
    viewedRef.current = id
    setPage({ id: node.id, title: node.title, rev: node.htmlRev })
    // 切换页面时清掉旧页面的选中态，避免检查器残留上一页元素。
    setSelection(null)
    updateUrlPage(id)
  }, [])

  const toggleSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open)
    try {
      localStorage.setItem(SIDEBAR_KEY, open ? '1' : '0')
    } catch {
      /* 无法持久化时只在本次会话生效 */
    }
  }, [])

  const resizeSidebar = useCallback((width: number) => {
    const next = clampSidebarWidth(width)
    setSidebarWidth(next)
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next))
    } catch {
      /* 无法持久化时只在本次会话生效 */
    }
  }, [])

  const renamePage = useCallback(async (id: string, title: string): Promise<boolean> => {
    const clean = title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
    if (!clean || clean === nodesRef.current.find((n) => n.id === id)?.title) return false
    setRenamingId(id)
    try {
      await postRenamePage(ws, id, clean)
      await loadProject()
      showToast('已重命名页面')
      return true
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '重命名页面失败，请检查工作台服务后重试。')
      await loadProject()
      return false
    } finally {
      setRenamingId(null)
    }
  }, [loadProject, showToast, ws])

  const deletePage = useCallback(async (id: string) => {
    setDeletingId(id)
    try {
      await postDeletePage(ws, id)
      // 若删的是当前页，loadProject 会回退到 index 或剩余第一页。
      await loadProject()
      setSelection(null)
      showToast('已删除页面')
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '删除页面失败，请检查工作台服务后重试。')
    } finally {
      setDeletingId(null)
    }
  }, [loadProject, showToast, ws])

  /** 选择风格后先请求只读预览，弹出确认框；确认后才真正写入。 */
  const switchStyle = useCallback(async (styleId: string | null) => {
    if (switchingStyle || themeMapBusy) return
    setSwitchingStyle(true)
    try {
      const preview = await postDesignStylePreview(ws, styleId)
      setStylePreview(preview)
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '生成风格切换预览失败，请检查工作台服务后重试。')
    } finally {
      setSwitchingStyle(false)
    }
  }, [switchingStyle, themeMapBusy, ws])

  const cancelStylePreview = useCallback(() => {
    if (switchingStyle) return
    setStylePreview(null)
  }, [switchingStyle])

  const confirmStyleChange = useCallback(async () => {
    const preview = stylePreview
    if (!preview || switchingStyle || themeMapBusy) return
    setSwitchingStyle(true)
    try {
      const result = await postDesignStyle(ws, preview.styleId)
      setStylePreview(null)
      await loadProject()
      void fetchDesignSystems(ws).then(setCatalog)
      const label = result.name ?? result.styleId ?? ''
      if (!result.styleId) {
        showToast(result.pagesUpdated > 0 ? '已设为自由发挥，自动主题映射已移除' : '已设为自由发挥')
      } else {
        const mapped = result.themeMap?.mapped ?? 0
        const skipped = result.themeMap?.skipped ?? 0
        // 服务端主题映射层会把硬编码页面自动映射到当前风格变量；仅当映射不到任何皮肤值时才提示改写。
        const plain = (result.pageUsage ?? []).filter((p) => !p.tokenized)
        if (mapped > 0) {
          const skipNote = skipped > 0 ? `（跳过 ${skipped} 处渐变/半透明等）` : ''
          showToast(`已切换设计风格：${label}；已自动映射 ${mapped} 处硬编码样式${skipNote}。可在风格菜单移除映射。`, 8000)
        } else if (plain.length) {
          const names = plain.slice(0, 2).map((p) => `「${p.title}」`).join('、') +
            (plain.length > 2 ? ` 等 ${plain.length} 页` : '')
          showToast(`已切换风格「${label}」，但${names}未使用设计变量，也没有可映射的皮肤样式；可让 AI 按新风格改写。`, 8000)
        } else {
          showToast(`已切换设计风格：${label}`)
        }
      }
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '切换设计风格失败，请检查工作台服务后重试。')
    } finally {
      setSwitchingStyle(false)
    }
  }, [loadProject, showToast, stylePreview, switchingStyle, themeMapBusy, ws])

  const changeThemeMap = useCallback(async (action: 'remove' | 'apply', pageId?: string) => {
    if (themeMapBusy || switchingStyle) return
    setThemeMapBusy(true)
    try {
      const result = await postThemeMap(ws, action, pageId)
      await loadProject()
      const pageTitle = pageId
        ? (themeMap.pages.find((p) => p.id === pageId)?.title ?? pageId)
        : null
      if (action === 'remove') {
        if (pageId) {
          showToast(result.pagesUpdated > 0
            ? `已移除「${pageTitle}」的主题映射（保留风格锁定）`
            : `「${pageTitle}」没有主题映射可移除`)
        } else {
          showToast(result.pagesUpdated > 0 ? '已移除主题映射，页面恢复原始样式（保留风格锁定）' : '当前没有主题映射可移除')
        }
      } else if (pageId) {
        const page = result.themeMap?.pages.find((p) => p.id === pageId)
        showToast((page?.mapped ?? 0) > 0
          ? `已为「${pageTitle}」应用主题映射：${page?.mapped} 处`
          : `「${pageTitle}」没有可映射的硬编码样式`)
      } else {
        const mapped = result.themeMap?.mapped ?? 0
        showToast(mapped > 0 ? `已应用主题映射：${mapped} 处硬编码样式` : '没有可映射的硬编码样式')
      }
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '主题映射操作失败，请检查工作台服务后重试。')
    } finally {
      setThemeMapBusy(false)
    }
  }, [loadProject, showToast, switchingStyle, themeMap.pages, themeMapBusy, ws])

  const copyRewriteRequest = useCallback(async (pageId?: string) => {
    if (rewriteBusy) return
    setRewriteBusy(true)
    try {
      const result = await fetchTokenizeRequest(ws, pageId)
      if (!result.text) {
        showToast(result.styleId
          ? '当前页面均已 token 化，无需改写'
          : '请先选择设计风格，再复制改写请求', 5000)
        return
      }
      const copied = await copyText(result.text)
      showToast(copied
        ? '已复制 AI 改写请求，粘贴到对话即可'
        : '复制失败：浏览器拒绝了剪贴板访问，请检查权限后重试', 5000)
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '生成改写请求失败，请检查工作台服务后重试。')
    } finally {
      setRewriteBusy(false)
    }
  }, [rewriteBusy, showToast, ws])

  useEffect(() => {
    if (!exportMenuOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!bottomBarRef.current?.contains(event.target as Node)) setExportMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setExportMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [exportMenuOpen])

  const exportHtml = useCallback(async (includeMap = true) => {
    const current = pageRef.current
    if (!current || exportingHtml) return
    setExportMenuOpen(false)
    setExportingHtml(true)
    try {
      const html = await fetchPageHtml(ws, current.id, { includeMap })
      downloadText(safeFilename(current.title, current.id, '.html'), html)
      showToast(includeMap ? '已导出当前 HTML（含主题映射）' : '已导出当前 HTML（不含映射）')
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '导出失败，请检查工作台服务和工作区状态后重试。')
    } finally {
      setExportingHtml(false)
    }
  }, [exportingHtml, showToast, ws])

  const exportPng = useCallback(async () => {
    const current = pageRef.current
    if (!current || exportingPng) return
    setExportingPng(true)
    try {
      const blob = await fetchPagePng(ws, current.id)
      downloadBlob(safeFilename(current.title, current.id, '.png'), blob)
      showToast('已导出当前 PNG')
    } catch (err) {
      setMutationError(err instanceof ApiRequestError ? err.message : '导出 PNG 失败，请检查工作台服务和工作区状态后重试。')
    } finally {
      setExportingPng(false)
    }
  }, [exportingPng, showToast, ws])

  useEffect(() => {
    if (!ws) {
      setError('缺少 ws 参数：请通过 dsh_html_open 返回的 URL 打开本页。')
      setReady(true)
      return
    }
    void loadProject()
    void loadSelection()
    void fetchDesignSystems(ws).then(setCatalog)
    return subscribeEvents(ws, {
      onProject: () => {
        void loadProject()
        // 自定义设计系统是工作区数据，AI 侧新建后要让它出现在右上角风格 chip 里。
        void fetchDesignSystems(ws).then(setCatalog)
      },
      onSelection: () => void loadSelection(),
    })
  }, [loadProject, loadSelection, ws])

  const showSidebar = nodes.length > 0 && sidebarOpen
  const currentPageMapped = page ? themeMap.pages.find((p) => p.id === page.id) : undefined
  const currentHasMap = (currentPageMapped?.mapped ?? 0) > 0
  const activeSelection = page && selection?.pageId === page.id ? selection : null
  const pageComments = activeSelection
    ? comments.filter((c) => c.pageId === activeSelection.pageId).sort((a, b) => a.createdAt - b.createdAt)
    : []

  return (
    <div
      className={`app${showSidebar ? ' app--sidebar-open' : ''}${styleMenuOpen ? ' app--style-menu-open' : ''}`}
      style={{ '--sidebar-width': `${sidebarWidth}px`, '--sidebar-half': `${sidebarWidth / 2}px` } as CSSProperties}
    >
      {showSidebar && (
        <PageListSidebar
          nodes={nodes}
          currentId={page?.id ?? null}
          width={sidebarWidth}
          onResize={resizeSidebar}
          onPick={pickPageById}
          onCollapse={() => toggleSidebar(false)}
          onRename={renamePage}
          renamingId={renamingId}
          onDelete={deletePage}
          deletingId={deletingId}
          catalog={catalog}
          design={design}
          onSelectStyle={switchStyle}
          switchingStyle={switchingStyle || themeMapBusy}
          onStyleMenuOpenChange={setStyleMenuOpen}
          themeMap={themeMap}
          onThemeMapAction={changeThemeMap}
          themeMapBusy={themeMapBusy}
          onCopyRewrite={copyRewriteRequest}
          rewriteBusy={rewriteBusy}
        />
      )}
      {nodes.length > 0 && !sidebarOpen && (
        <div className="sidebar-tools">
          <button
            type="button"
            className="sidebar-reopen"
            onClick={() => toggleSidebar(true)}
            title="展开页面列表"
            aria-label="展开页面列表"
          >
            <PanelIcon size={15} />
          </button>
          {page && catalog && (
            <StyleSwitcher
              catalog={catalog}
              current={design}
              onSelect={switchStyle}
              busy={switchingStyle || themeMapBusy}
              placement="collapsed"
              onOpenChange={setStyleMenuOpen}
              themeMap={themeMap}
              onThemeMapAction={changeThemeMap}
              themeMapBusy={themeMapBusy}
              onCopyRewrite={copyRewriteRequest}
              rewriteBusy={rewriteBusy}
            />
          )}
        </div>
      )}
      {page && (
        <SinglePage
          pageId={page.id}
          pageTitle={page.title}
          rev={page.rev}
          reloadToken={reloadTokens[page.id] ?? 0}
          ws={ws}
        />
      )}
      {ready && !error && !page && <EmptyState />}
      {page && (
        <div className="studio-bottom-bar" ref={bottomBarRef}>
          <button
            type="button"
            className="studio-btn"
            onClick={() => {
              if (currentHasMap) setExportMenuOpen((open) => !open)
              else void exportHtml(true)
            }}
            disabled={exportingHtml}
            aria-haspopup={currentHasMap ? 'menu' : undefined}
            aria-expanded={currentHasMap ? exportMenuOpen : undefined}
            title={currentHasMap
              ? '导出当前页面 HTML：可选含主题映射或原始硬编码样式（不含探针）'
              : '下载当前页面原始 HTML（不含探针）'}
          >
            <DownloadIcon size={14} />
            <span>{exportingHtml ? '导出中…' : '导出 HTML'}</span>
          </button>
          {exportMenuOpen && currentHasMap && (
            <div className="export-menu" role="menu" aria-label="导出 HTML 选项">
              <button
                type="button"
                role="menuitem"
                className="export-menu__item"
                data-export-mode="with-map"
                onClick={() => void exportHtml(true)}
              >
                <span className="export-menu__title">含当前风格映射</span>
                <span className="export-menu__desc">保留主题映射覆盖块，打开即当前风格</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="export-menu__item"
                data-export-mode="without-map"
                onClick={() => void exportHtml(false)}
              >
                <span className="export-menu__title">不含映射（原始硬编码）</span>
                <span className="export-menu__desc">去掉覆盖块与内联标记，保留页面自身样式</span>
              </button>
            </div>
          )}
          <button
            type="button"
            className="studio-btn"
            onClick={() => void exportPng()}
            disabled={exportingPng}
            title="截取当前页面的完整 PNG"
          >
            <ImageIcon size={14} />
            <span>{exportingPng ? '导出中…' : '导出 PNG'}</span>
          </button>
        </div>
      )}
      {(mutationError || error) && (
        <div className="app-error" role="alert">
          <span>{mutationError || error}</span>
          {mutationError && (
            <button type="button" className="app-error__dismiss" onClick={() => setMutationError(null)}>关闭提示</button>
          )}
        </div>
      )}
      {toast && (
        <div className="app-toast" role="status" aria-live="polite">{toast}</div>
      )}
      {stylePreview && (
        <StylePreviewDialog
          preview={stylePreview}
          busy={switchingStyle}
          onCancel={cancelStylePreview}
          onConfirm={confirmStyleChange}
        />
      )}
      {activeSelection && (
        <SelectionPanel
          selection={activeSelection}
          pageTitle={page?.title ?? null}
          comments={pageComments}
          onAddComment={addComment}
          onToggleResolve={toggleResolve}
          onRemoveComment={removeComment}
        />
      )}
    </div>
  )
}
