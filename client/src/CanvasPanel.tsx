/**
 * 主面板「画布」：顶部工具条 + 全高 iframe + 左下角悬浮球。
 *
 * iframe 承载既有的画布 SPA（独立端口、独立 CSP），状态由服务端
 * `.dsh-html-studio/project.json` 恢复；切换回对话时 iframe 卸载。
 *
 * Issue #12 起悬浮球不再切回对话：点它开/收左侧的画布内对话面板，
 * 直接在画布页里继续对话；切回完整对话保留为面板里的次要入口。
 */
import * as React from 'react'
import { canvasLaunchUrl, postDesignMode } from './api.js'
import { CanvasChat } from './CanvasChat.js'
import { activeDesignForCwd, anyActiveDesign, setDesignView, subscribe, snapshot } from './store.js'
import { Styles, ChatIcon, ExternalIcon, RefreshIcon } from './ui.js'
import type { ClientContext, SelectorHook, SlotProps, Translate } from './types.js'

interface Props extends SlotProps {
  ctx: ClientContext
  t: Translate
}

/** 首帧慢于该时间就给出「可能被拦截」的提示（不阻塞使用）。 */
const SLOW_MS = 12_000
const CHAT_OPEN_KEY = 'dsh-html-studio:chat-open'

/** 画布内对话的展开状态只存在浏览器里；读不到（SSR/隐私模式）按收起处理。 */
function readChatOpen(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(CHAT_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function writeChatOpen(open: boolean): void {
  try {
    window.localStorage.setItem(CHAT_OPEN_KEY, open ? '1' : '0')
  } catch {
    /* 隐私模式下不持久化也不影响本次使用 */
  }
}

export function CanvasPanel({ ctx, t, useSessions, useSessionStatus }: Props): React.ReactElement {
  useSync()
  const currentSessionId = readCurrentSessionId(useSessions)
  const cwd = readCurrentCwd(useSessions)
  const status = useSessionStatus && currentSessionId
    ? useSessionStatus((map: any) => map?.get?.(currentSessionId))
    : undefined
  const design = activeDesignForCwd(cwd) ?? (cwd === null ? anyActiveDesign() : undefined) ?? null
  const [revision, setRevision] = React.useState(0)
  const [slow, setSlow] = React.useState(false)
  const [loaded, setLoaded] = React.useState(false)
  const [exiting, setExiting] = React.useState(false)
  const [chatOpen, setChatOpen] = React.useState<boolean>(readChatOpen)
  const frameRef = React.useRef<HTMLIFrameElement | null>(null)
  const ballRef = React.useRef<HTMLButtonElement | null>(null)
  const lastRelaunch = React.useRef(0)
  const relaunches = React.useRef(0)
  const src = canvasLaunchUrl(cwd, revision)

  React.useEffect(() => {
    setSlow(false)
    if (loaded) return
    const timer = window.setTimeout(() => { setSlow(true) }, SLOW_MS)
    return () => { window.clearTimeout(timer) }
  }, [src, loaded])

  // iframe 的旧 token 失效（例如插件重载后服务重启）时，页面会请求父页面重新 launch。
  // 只接受来自本 iframe 的消息，并限速/限次，避免死循环。
  React.useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as { type?: unknown } | null
      if (data?.type !== 'dsh-html-studio:relaunch') return
      const now = Date.now()
      if (now - lastRelaunch.current < 3000 || relaunches.current >= 3) return
      lastRelaunch.current = now
      relaunches.current += 1
      setLoaded(false)
      setSlow(false)
      setRevision((value) => value + 1)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const refresh = (): void => {
    setLoaded(false)
    setSlow(false)
    setRevision((value) => value + 1)
  }

  const openExternal = (): void => {
    // DSH 桌面 WebView 会拦截 window.open；改为请求宿主路由，由宿主用系统命令
    // 打开浏览器（launch?target=system），不依赖弹出新窗口。
    const url = `${src}${src.includes('?') ? '&' : '?'}target=system`
    void fetch(url, { credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
      })
      .catch((err: unknown) => {
        ctx.logger.warn(`dsh-html-studio: 在浏览器打开失败：${String(err)}`)
      })
  }

  const exitDesign = (): void => {
    if (!design || exiting) return
    setExiting(true)
    void postDesignMode({
      sessionId: design.sessionId,
      cwd: design.cwd ?? cwd,
      enabled: false,
    })
      .then(() => {
        setDesignView({ sessionId: design.sessionId, cwd: design.cwd ?? cwd, active: false, styleId: null, styleName: null })
        setExiting(false)
      })
      .catch((err: unknown) => {
        setExiting(false)
        ctx.logger.warn(`dsh-html-studio: 退出设计模式失败：${String(err)}`)
      })
  }

  const backToChat = (): void => {
    try {
      ctx.layout.selectPanel(null)
    } catch (err) {
      ctx.logger.warn(`dsh-html-studio: 切回对话失败：${String(err)}`)
    }
  }

  /** 悬浮球：只开/收画布内对话，不再切走当前面板（Issue #12）。 */
  const toggleChat = (): void => {
    setChatOpen((open) => {
      const next = !open
      writeChatOpen(next)
      return next
    })
  }

  const closeChat = (): void => {
    setChatOpen(false)
    writeChatOpen(false)
    window.requestAnimationFrame(() => { ballRef.current?.focus() })
  }

  const state = status?.pendingInteraction !== undefined
    ? 'pending'
    : status?.running === true
      ? 'running'
      : 'idle'
  const statusTitle = state === 'pending'
    ? t('status.pending')
    : state === 'running'
      ? t('status.running')
      : t('status.idle')

  return React.createElement(React.Fragment, null,
    React.createElement(Styles),
    React.createElement('div', { className: 'dshc-panel' },
      React.createElement('header', { className: 'dshc-toolbar' },
        React.createElement('span', { className: 'dshc-title' }, t('panel.title')),
        design && React.createElement('span', { className: 'dshc-badge' },
          `${t('panel.designActive')}${design.styleName ?? t('design.free')}`),
        React.createElement('div', { className: 'dshc-actions' },
          React.createElement('button', {
            type: 'button', className: 'dshc-btn', title: t('panel.refresh'), 'aria-label': t('panel.refresh'), onClick: refresh,
          }, React.createElement(RefreshIcon)),
          React.createElement('button', {
            type: 'button', className: 'dshc-btn', title: t('panel.openExternal'), 'aria-label': t('panel.openExternal'), onClick: openExternal,
          }, React.createElement(ExternalIcon)),
          design && React.createElement('button', {
            type: 'button', className: 'dshc-btn', onClick: exitDesign, disabled: exiting,
          }, t('panel.exitDesign')))),
      React.createElement('div', { className: 'dshc-body' },
        React.createElement('div', { className: 'dshc-stage' },
          // 画布与 DSH 页面跨源（画布服务独立端口）。Chromium 的 clipboard-write
          // Permissions Policy 默认只给同源文档；不委派时选中面板的「复制修改请求」
          // 调用 navigator.clipboard 会抛 NotAllowedError。只委派写入，不申请读取。
          React.createElement('iframe', {
            key: src,
            ref: frameRef,
            className: 'dshc-frame',
            title: t('panel.title'),
            src,
            allow: 'clipboard-write',
            onLoad: () => { setLoaded(true); setSlow(false) },
          }),
          !loaded && !slow && React.createElement('div', { className: 'dshc-overlay' }, t('panel.loading')),
          slow && React.createElement('div', { className: 'dshc-overlay' },
            React.createElement('div', null, t('panel.slow')),
            React.createElement('div', { style: { display: 'flex', gap: 8 } },
              React.createElement('button', { type: 'button', className: 'dshc-btn', onClick: refresh }, t('panel.retry')),
              React.createElement('button', { type: 'button', className: 'dshc-btn', onClick: openExternal }, t('panel.openExternal')))),
          React.createElement('button', {
            type: 'button',
            ref: ballRef,
            className: 'dshc-ball',
            'data-open': chatOpen ? 'true' : 'false',
            'aria-expanded': chatOpen,
            'aria-controls': chatOpen ? 'dsh-html-studio-chat' : undefined,
            title: chatOpen ? t('panel.chatClose') : `${t('panel.chatOpen')} · ${statusTitle}`,
            'aria-label': chatOpen ? t('panel.chatClose') : `${t('panel.chatOpen')} · ${statusTitle}`,
            onClick: toggleChat,
          },
          React.createElement(ChatIcon, { size: 19 }),
          React.createElement('span', { className: 'dshc-ball__dot', 'data-state': state, 'aria-hidden': true })),
        chatOpen && React.createElement(CanvasChat, {
          ctx,
          t,
          sessionId: currentSessionId,
          useSessions,
          useSessionStatus,
          onClose: closeChat,
          onOpenConversation: backToChat,
        })))))
}

/** 订阅浏览器内的设计状态镜像。 */
function useSync(): number {
  return React.useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** 当前主视图保留的会话 id（主面板没有 Session 绑定）。 */
function readCurrentSessionId(useSessions: SelectorHook | undefined): string | null {
  if (!useSessions) return null
  return useSessions((state: any) => {
    const values = Object.values(state?.byId ?? {}) as any[]
    const retained = values.find((entry) => (entry?.retainedBy?.mainView ?? 0) > 0)
    return retained?.id ?? null
  }) ?? null
}

/** 当前主视图会话的工作目录。 */
function readCurrentCwd(useSessions: SelectorHook | undefined): string | null {
  if (!useSessions) return null
  return useSessions((state: any) => {
    const values = Object.values(state?.byId ?? {}) as any[]
    const retained = values.find((entry) => (entry?.retainedBy?.mainView ?? 0) > 0)
    return retained?.cwd ?? null
  }) ?? null
}
