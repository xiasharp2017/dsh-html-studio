/**
 * 画布内对话浮窗（Issue #12 起，升级对齐主对话框能力）。
 *
 * 悬浮球打开一块**悬浮窗**（锚定左下角、覆盖画布、不挤压画布），视觉与交互对齐 DSH 对话：
 * 助手正文按 Markdown 排版、用户消息右对齐气泡、工具调用紧凑行、思考过程折叠，
 * 输入区是宿主风格的卡片式 composer（Enter 发送、Shift+Enter 换行、运行中可停止）。
 *
 * 本轮升级补充主对话框能力：
 *   - 会话切换：顶部会话选择，直接订阅目标会话的 Chat 快照与运行状态；
 *   - 模型切换：通过宿主 `ctx.modelDirectories` 会话级目录（与 /model 共享状态）；
 *   - 附件：文件选择、粘贴图像/文件、拖放文件（含 `ctx.fileDrag` 应用内令牌），
 *     经 `ctx.fileUpload` 暂存后随 prompt 一起提交；旧宿主对图片降级为内联编码。
 *
 * DSH 的实践禁止第三方插件加载宿主 Client 组件，因此这里按宿主对话的 markup / CSS / 行为
 * 重写（不 require 任何 `@deepseek-ai/*`），数据仍读真实会话的 Chat 快照。
 */
import * as React from 'react'
import {
  IMAGE_MEDIA_TYPES,
  answerUserQuestion,
  approvalOf,
  cancelChatTurn,
  chatRows,
  chatSessionOptions,
  decideApproval,
  pendingQuestionOf,
  pendingRowsOf,
  questionFaceOf,
  questionInteractionOf,
  readArchivedSessionIds,
  resolveChat,
  resolveModelDirectory,
  retainChatSession,
  sendChatContent,
  sessionRunning,
  subscribeArchivedSessionIds,
  uploadChatAttachment,
  type ChatAttachmentToSend,
  type ChatRow,
  type FileDragLike,
  type ModelDirectoryLike,
  type ModelDirectoryStateLike,
  type SessionReferenceLike,
} from './chatBridge.js'
import { Markdown } from './markdown.js'
import { ArrowUpIcon, CloseIcon, ExpandIcon, FileIcon, PaperclipIcon, StopIcon, ToolIcon } from './ui.js'
import type { ClientContext, SelectorHook, Translate } from './types.js'

interface Props {
  ctx: ClientContext
  t: Translate
  sessionId: string | null
  useSessions?: SelectorHook
  useSessionStatus?: SelectorHook
  useWorkspaces?: SelectorHook
  onSelectSession?: (sessionId: string) => void
  onClose: () => void
  onOpenConversation: () => void
}

interface DraftAttachment extends ChatAttachmentToSend {
  id: string
  file: File
  status: 'uploading' | 'ready' | 'error'
  error?: string
}

const RETRY_MS = 1200
const NO_HOOK: SelectorHook = (selector) => selector(undefined)

function makeAttachmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `att-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function hasFileDrag(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/** 订阅 Chat 目标与会话快照；目标会话未被主视图保留时主动 retain，宿主服务晚到时定时重试挂载。 */
function useChatRevision(ctx: ClientContext, sessionId: string | null): number {
  const [revision, setRevision] = React.useState(0)
  React.useEffect(() => {
    if (!sessionId) return
    let closed = false
    let cleanup: () => void = () => {}
    let reference: SessionReferenceLike | null = null
    const bump = (): void => {
      if (!closed) setRevision((value) => value + 1)
    }
    const attach = (): void => {
      cleanup()
      const resolved = resolveChat(ctx, sessionId)
      const unsubscribers: (() => void)[] = []
      if (resolved.target) unsubscribers.push(resolved.target.subscribe(bump))
      const session = resolved.binding?.session
      if (session && typeof session.subscribe === 'function') unsubscribers.push(session.subscribe(bump))
      const questions = resolved.binding ? questionFaceOf(resolved.binding) : null
      if (questions) unsubscribers.push(questions.subscribe(bump))
      if (unsubscribers.length > 0) {
        cleanup = () => {
          for (const unsubscribe of unsubscribers) {
            try {
              unsubscribe()
            } catch {
              /* 宿主已回收 */
            }
          }
        }
        bump()
        return
      }
      // 宿主只为 retained 会话建立 scope / binding 和模型目录；主动保留选中的目标会话。
      if (!reference) {
        reference = retainChatSession(ctx, sessionId)
        if (reference) {
          void reference.ready.then(() => {
            if (!closed) attach()
          }).catch(() => {
            try {
              reference?.release()
            } catch {
              /* 宿主已回收 */
            }
            reference = null
          })
        }
      }
      const timer = window.setTimeout(attach, RETRY_MS)
      cleanup = () => window.clearTimeout(timer)
    }
    attach()
    return () => {
      closed = true
      cleanup()
      try {
        reference?.release()
      } catch {
        /* 宿主已回收 */
      }
    }
  }, [ctx, sessionId])
  return revision
}

/** 订阅宿主与 /model 共享的会话级模型目录；chatRevision 变化后重新解析（目标会话可能刚被 retain）。 */
function useModelDirectory(
  ctx: ClientContext,
  sessionId: string | null,
  chatRevision: number,
): { directory: ModelDirectoryLike | null; state: ModelDirectoryStateLike | null } {
  const directory = React.useMemo(() => resolveModelDirectory(ctx, sessionId), [ctx, sessionId, chatRevision])
  const [dirRevision, setDirRevision] = React.useState(0)
  React.useEffect(() => {
    if (!directory) return
    let closed = false
    const bump = (): void => {
      if (!closed) setDirRevision((value) => value + 1)
    }
    let unsubscribe: () => void = () => {}
    try {
      unsubscribe = directory.store.subscribe(bump)
    } catch {
      return
    }
    if (typeof directory.load === 'function') {
      void directory.load().catch((err: unknown) => {
        ctx.logger.warn(`dsh-html-studio: 画布内加载模型目录失败：${String(err)}`)
      })
    }
    return () => {
      closed = true
      try {
        unsubscribe()
      } catch {
        /* 宿主已回收 */
      }
    }
  }, [ctx, directory])
  void dirRevision
  return { directory, state: directory ? directory.store.getSnapshot() : null }
}

/** 判断最后一行是否贴近底部，避免用户上翻阅读时被强制拉回。 */
function nearBottom(element: HTMLDivElement | null): boolean {
  if (!element) return true
  return element.scrollHeight - element.scrollTop - element.clientHeight < 56
}

export function CanvasChat({
  ctx,
  t,
  sessionId,
  useSessions,
  useSessionStatus,
  useWorkspaces,
  onSelectSession,
  onClose,
  onOpenConversation,
}: Props): React.ReactElement {
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(sessionId)
  React.useEffect(() => setActiveSessionId(sessionId), [sessionId])

  const chatRevision = useChatRevision(ctx, activeSessionId)
  const resolved = resolveChat(ctx, activeSessionId)
  const rows = chatRows(
    resolved.target ? resolved.target.getSnapshot() : undefined,
    pendingRowsOf(resolved.binding),
  )
  // hook 数量必须恒定：没有会话时也调用宿主 hook，只是选择器返回原始字符串。
  const status = (useSessionStatus ?? NO_HOOK)((map: any) => (activeSessionId ? map?.get?.(activeSessionId) : undefined))
  const running = status?.running === true || sessionRunning(resolved.binding)
  // 归档集合来自宿主 Workspace Controller：标准 props `useWorkspaces` 为主路径，
  // `ctx.get('workspaces').list` 的服务订阅为降级路径（旧宿主/未注入 hook 时仍生效）。
  const [serviceArchived, setServiceArchived] = React.useState<readonly string[]>(() => readArchivedSessionIds(ctx))
  React.useEffect(
    () => subscribeArchivedSessionIds(ctx, () => setServiceArchived(readArchivedSessionIds(ctx))),
    [ctx],
  )
  const propArchivedKey = (useWorkspaces ?? NO_HOOK)((state: any) =>
    (Array.isArray(state?.archivedSessionIds) ? state.archivedSessionIds : [])
      .filter((id: unknown) => typeof id === 'string')
      .join('\u0001')) as string
  const archived = React.useMemo(
    () => Array.from(new Set([...(propArchivedKey ? propArchivedKey.split('\u0001') : []), ...serviceArchived])),
    [propArchivedKey, serviceArchived],
  )
  const sessionRows = (useSessions ?? NO_HOOK)((state: any) =>
    chatSessionOptions(state, archived).map((option) => `${option.id}\u0001${option.title}`).join('\u0002')) as string
  const sessionOptions = React.useMemo(() => {
    if (!sessionRows) return []
    return sessionRows.split('\u0002').map((pair) => {
      const split = pair.indexOf('\u0001')
      return split < 0
        ? { id: pair, title: pair }
        : { id: pair.slice(0, split), title: pair.slice(split + 1) }
    })
  }, [sessionRows])
  const title = sessionOptions.find((entry) => entry.id === activeSessionId)?.title ?? t('chat.title')

  const { directory: modelDirectory, state: modelState } = useModelDirectory(ctx, activeSessionId, chatRevision)
  const groups = modelState?.groups ?? []
  const currentSelection = modelState?.current ?? null
  const modelValue = currentSelection ? `${currentSelection.provider}\u0001${currentSelection.model}` : ''
  const currentModel = currentSelection
    ? groups.find((group) => group.id === currentSelection.provider)?.models.find((model) => model.id === currentSelection.model)
    : undefined
  const efforts = currentModel?.reasoning?.efforts ?? []
  const effortValue = currentSelection?.reasoningEffort ?? currentModel?.reasoning?.defaultEffort ?? ''

  const [draft, setDraft] = React.useState('')
  const [attachments, setAttachments] = React.useState<DraftAttachment[]>([])
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [dragOver, setDragOver] = React.useState(false)
  const scroller = React.useRef<HTMLDivElement | null>(null)
  const input = React.useRef<HTMLTextAreaElement | null>(null)
  const fileInput = React.useRef<HTMLInputElement | null>(null)
  const follow = React.useRef(true)
  const dragDepth = React.useRef(0)
  const uploadEpoch = React.useRef(0)
  const attachmentsRef = React.useRef<DraftAttachment[]>([])
  attachmentsRef.current = attachments

  const clearAttachments = React.useCallback((): void => {
    for (const item of attachmentsRef.current) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
    }
    attachmentsRef.current = []
    setAttachments([])
  }, [])

  React.useEffect(() => {
    uploadEpoch.current += 1
    clearAttachments()
    setDraft('')
    setError(null)
    dragDepth.current = 0
    setDragOver(false)
  }, [activeSessionId, clearAttachments])

  React.useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])

  const startUpload = React.useCallback((item: DraftAttachment, targetSessionId: string, epoch: number): void => {
    void uploadChatAttachment(ctx, targetSessionId, item.file, item.previewUrl ?? '')
      .then((uploaded) => {
        if (epoch !== uploadEpoch.current) return
        setAttachments((prev) => prev.map((entry) => entry.id === item.id
          ? { ...entry, ...uploaded, status: 'ready', error: undefined }
          : entry))
      })
      .catch((err: unknown) => {
        if (epoch !== uploadEpoch.current) return
        setAttachments((prev) => prev.map((entry) => entry.id === item.id
          ? { ...entry, status: 'error', error: err instanceof Error ? err.message : t('chat.uploadFailed') }
          : entry))
      })
  }, [ctx, t])

  const addFiles = React.useCallback((files: readonly File[], targetSessionId = activeSessionId): void => {
    if (!targetSessionId || files.length === 0) return
    const epoch = uploadEpoch.current
    const items: DraftAttachment[] = files.map((file) => {
      const isImage = IMAGE_MEDIA_TYPES.has(file.type)
      const previewUrl = isImage ? URL.createObjectURL(file) : undefined
      const ext = file.type.split('/')[1] ?? ''
      return {
        id: makeAttachmentId(),
        file,
        name: file.name || (isImage ? `image.${ext || 'png'}` : 'file'),
        kind: isImage ? 'image' : 'file',
        previewUrl,
        status: 'uploading',
      }
    })
    setAttachments((prev) => [...prev, ...items])
    for (const item of items) startUpload(item, targetSessionId, epoch)
  }, [activeSessionId, startUpload])

  const removeAttachment = React.useCallback((id: string): void => {
    setAttachments((prev) => {
      const target = prev.find((entry) => entry.id === id)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((entry) => entry.id !== id)
    })
  }, [])

  const retryAttachment = React.useCallback((id: string): void => {
    if (!activeSessionId) return
    const item = attachmentsRef.current.find((entry) => entry.id === id)
    if (!item || item.status !== 'error') return
    setAttachments((prev) => prev.map((entry) => entry.id === id ? { ...entry, status: 'uploading', error: undefined } : entry))
    startUpload(item, activeSessionId, uploadEpoch.current)
  }, [activeSessionId, startUpload])

  const switchSession = (nextId: string): void => {
    if (!nextId || nextId === activeSessionId) return
    setActiveSessionId(nextId)
    onSelectSession?.(nextId)
  }

  const switchModel = (provider: string, model: string, reasoningEffort?: string): void => {
    if (!modelDirectory || !provider || !model) return
    setError(null)
    void modelDirectory.select({
      provider,
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    }).then((result) => {
      if (result?.ok !== true) setError(t('chat.modelFailed'))
    }).catch((err: unknown) => {
      setError(t('chat.modelFailed'))
      ctx.logger.warn(`dsh-html-studio: 画布内切换模型失败：${String(err)}`)
    })
  }

  const approval = approvalOf(status as { pendingInteraction?: unknown } | undefined)
  const interactionQuestion = questionInteractionOf(status as { pendingInteraction?: unknown } | undefined)
  const projectedQuestion = pendingQuestionOf(resolved.binding)
  const question = interactionQuestion
    ? {
      callId: interactionQuestion.key,
      questions: interactionQuestion.questions,
      planReview: interactionQuestion.kind === 'plan-review',
      answer: async (answers: readonly { id: string; selected: string[]; custom?: string }[]): Promise<void> => {
        await interactionQuestion.answer?.({ answers })
      },
      dismiss: interactionQuestion.dismiss
        ? async (): Promise<void> => { await interactionQuestion.dismiss?.() }
        : undefined,
    }
    : projectedQuestion
      ? {
        callId: projectedQuestion.callId,
        questions: projectedQuestion.questions,
        planReview: false,
        answer: undefined,
        dismiss: undefined,
      }
      : null
  const [questionHiddenFor, setQuestionHiddenFor] = React.useState<string | null>(null)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [custom, setCustom] = React.useState('')
  const [answering, setAnswering] = React.useState(false)
  const [questionError, setQuestionError] = React.useState<string | null>(null)
  const [approvalBusy, setApprovalBusy] = React.useState(false)
  const [approvalError, setApprovalError] = React.useState<string | null>(null)
  const activeQuestion = question && question.callId !== questionHiddenFor ? question : null
  const questionItem = activeQuestion && activeQuestion.questions.length === 1 ? activeQuestion.questions[0] : undefined
  const questionMultiple = (activeQuestion?.questions.length ?? 0) > 1

  React.useEffect(() => {
    setSelected(null)
    setCustom('')
    setQuestionError(null)
  }, [activeQuestion?.callId])

  const answerQuestion = async (): Promise<void> => {
    if (!activeQuestion || !activeSessionId) return
    const item = questionItem
    if (!item) return
    const text = custom.trim()
    if (selected === null && text.length === 0) return
    setAnswering(true)
    setQuestionError(null)
    try {
      const payload = [{
        id: item.id,
        selected: selected === null ? [] : [selected],
        ...(text.length > 0 ? { custom: text } : {}),
      }]
      if (activeQuestion.answer) await activeQuestion.answer(payload)
      else await answerUserQuestion(ctx, activeSessionId, activeQuestion.callId, payload)
      setQuestionHiddenFor(activeQuestion.callId)
    } catch (err) {
      setQuestionError(t('chat.questionFailed'))
      ctx.logger.warn(`dsh-html-studio: 画布内回答失败：${String(err)}`)
    } finally {
      setAnswering(false)
    }
  }

  const dismissQuestion = async (): Promise<void> => {
    if (!activeQuestion) return
    try {
      await activeQuestion.dismiss?.()
    } catch (err) {
      ctx.logger.warn(`dsh-html-studio: 画布内关闭提问失败：${String(err)}`)
    }
    setQuestionHiddenFor(activeQuestion.callId)
  }

  const decide = async (outcome: 'allowed-once' | 'rejected'): Promise<void> => {
    if (!approval) return
    setApprovalBusy(true)
    setApprovalError(null)
    try {
      await decideApproval(approval, outcome)
    } catch (err) {
      setApprovalError(t('chat.approvalFailed'))
      ctx.logger.warn(`dsh-html-studio: 画布内审批失败：${String(err)}`)
    } finally {
      setApprovalBusy(false)
    }
  }

  React.useEffect(() => {
    input.current?.focus()
  }, [])

  const last = rows.length > 0 ? rows[rows.length - 1] : undefined
  React.useEffect(() => {
    if (!follow.current) return
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [rows.length, last?.text, running])

  const uploading = attachments.some((item) => item.status === 'uploading')
  const readyAttachments = attachments.filter((item) => item.status === 'ready')
  const canSend = Boolean(resolved.binding) && !busy && !uploading && (draft.trim().length > 0 || readyAttachments.length > 0)

  const submit = async (): Promise<void> => {
    if (busy) return
    const text = draft.trim()
    if (uploading) {
      setError(t('chat.uploadPending'))
      return
    }
    if (text.length === 0 && readyAttachments.length === 0) return
    const current = resolveChat(ctx, activeSessionId)
    if (!current.binding) {
      setError(t('chat.notReady'))
      return
    }
    setBusy(true)
    setError(null)
    follow.current = true
    try {
      await sendChatContent(current.binding, text, readyAttachments)
      setDraft('')
      clearAttachments()
    } catch (err) {
      setError(t('chat.failed'))
      ctx.logger.warn(`dsh-html-studio: 画布内发送失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const stop = async (): Promise<void> => {
    const current = resolveChat(ctx, activeSessionId)
    if (!current.binding) return
    setError(null)
    try {
      await cancelChatTurn(current.binding)
    } catch (err) {
      setError(t('chat.stopFailed'))
      ctx.logger.warn(`dsh-html-studio: 画布内停止失败：${String(err)}`)
    }
  }

  const empty = rows.length === 0
  // 有正在流式输出的助手行时，由该行自己显示「正在思考」，避免重复状态。
  const activeAssistant = rows.some((row) => row.role === 'assistant' && row.running === true)
  const emptyText = resolved.reason === 'no-session'
    ? t('chat.noSession')
    : resolved.reason === 'not-ready' || resolved.reason === 'no-sessions'
      ? t('chat.notReady')
      : t('chat.empty')
  const display = approval?.displayReason
  const approvalReason = approval?.reason ?? (display ? (typeof display.zh === 'string' ? display.zh : display.en) : undefined)
  const questionTitle = activeQuestion?.planReview
    ? t('chat.planTitle')
    : (questionItem?.header ?? t('chat.questionTitle'))
  const questionTool = approval?.toolName

  return React.createElement('section', {
    className: 'dshc-chat',
    id: 'dsh-html-studio-chat',
    role: 'dialog',
    'aria-label': t('chat.title'),
    'aria-modal': false,
    onDragEnter: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFileDrag(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setDragOver(true)
    },
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFileDrag(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFileDrag(event)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragOver(false)
    },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      dragDepth.current = 0
      setDragOver(false)
      const transfer = event.dataTransfer
      if (!transfer) return
      const fileDrag = ctx.get('fileDrag') as FileDragLike | undefined
      const local = typeof fileDrag?.read === 'function' ? fileDrag.read(transfer) : undefined
      addFiles(local ? [local] : Array.from(transfer.files ?? []))
    },
  },
  React.createElement('header', { className: 'dshc-chat__head' },
    React.createElement('span', { className: 'dshc-chat__dot', 'data-state': running ? 'running' : 'idle', 'aria-hidden': true }),
    React.createElement('span', { className: 'dshc-chat__title', title }, title),
    React.createElement('span', { className: 'dshc-chat__meta' },
      approval ? t('chat.waitingApproval') : activeQuestion ? t('chat.waitingAnswer') : running ? t('chat.running') : t('chat.idle')),
    React.createElement('div', { className: 'dshc-chat__actions' },
      React.createElement('button', {
        type: 'button',
        className: 'dshc-iconbtn',
        title: t('chat.openFull'),
        'aria-label': t('chat.openFull'),
        onClick: onOpenConversation,
      }, React.createElement(ExpandIcon)),
      React.createElement('button', {
        type: 'button',
        className: 'dshc-iconbtn',
        title: t('chat.close'),
        'aria-label': t('chat.close'),
        onClick: onClose,
      }, React.createElement(CloseIcon)))),
  (sessionOptions.length > 0 || modelDirectory) && React.createElement('div', { className: 'dshc-chat__bar' },
    sessionOptions.length > 0 && React.createElement('label', { className: 'dshc-chat__control' },
      React.createElement('span', { className: 'dshc-chat__control-label' }, t('chat.sessionLabel')),
      React.createElement('select', {
        className: 'dshc-chat__select',
        'data-role': 'session',
        value: activeSessionId ?? '',
        'aria-label': t('chat.sessionLabel'),
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => switchSession(event.target.value),
      }, sessionOptions.map((option) => React.createElement('option', {
        key: option.id,
        value: option.id,
      }, option.title)))),
    modelDirectory && React.createElement(React.Fragment, null,
      React.createElement('label', { className: 'dshc-chat__control dshc-chat__control--model' },
        React.createElement('span', { className: 'dshc-chat__control-label' }, t('chat.modelLabel')),
        React.createElement('select', {
          className: 'dshc-chat__select',
          'data-role': 'model',
          value: modelValue,
          disabled: groups.length === 0 || modelState?.status === 'selecting',
          'aria-label': t('chat.modelLabel'),
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
            const [provider, model] = event.target.value.split('\u0001')
            switchModel(provider, model)
          },
        },
        groups.length === 0 && React.createElement('option', { value: '' }, t('chat.modelPlaceholder')),
        groups.map((group) => React.createElement('optgroup', { key: group.id, label: group.name },
          group.models.map((model) => React.createElement('option', {
            key: `${group.id}\u0001${model.id}`,
            value: `${group.id}\u0001${model.id}`,
          }, model.name)))))),
      efforts.length > 0 && React.createElement('label', { className: 'dshc-chat__control' },
        React.createElement('span', { className: 'dshc-chat__control-label' }, t('chat.effortLabel')),
        React.createElement('select', {
          className: 'dshc-chat__select',
          'data-role': 'effort',
          value: effortValue,
          disabled: modelState?.status === 'selecting',
          'aria-label': t('chat.effortLabel'),
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
            if (currentSelection) switchModel(currentSelection.provider, currentSelection.model, event.target.value)
          },
        }, efforts.map((effort) => React.createElement('option', {
          key: effort.id,
          value: effort.id,
        }, effort.name)))))),
  React.createElement('div', {
    className: 'dshc-chat__scroll',
    ref: scroller,
    role: 'log',
    'aria-live': 'polite',
    onScroll: () => {
      follow.current = nearBottom(scroller.current)
    },
  },
  empty
    ? React.createElement('p', { className: 'dshc-chat__empty' }, emptyText)
    : rows.map((row) => React.createElement(ChatRowView, { key: row.key, row, t })),
  running && !activeAssistant && !activeQuestion && !approval && React.createElement('div', { className: 'dshc-chat__thinking' }, t('chat.thinking'))),
  resolved.binding && !resolved.target && React.createElement('p', { className: 'dshc-chat__note' }, t('chat.noTranscript')),
  error && React.createElement('p', { className: 'dshc-chat__error', role: 'alert' }, error),
  approval && React.createElement('section', {
    className: 'dshc-question dshc-approval',
    'aria-label': t('chat.approvalTitle'),
  },
  React.createElement('div', { className: 'dshc-question__head' },
    React.createElement('span', { className: 'dshc-question__title' }, t('chat.approvalTitle'))),
  React.createElement('p', { className: 'dshc-question__text' }, t('chat.approvalText')),
  (questionTool || approvalReason) && React.createElement('p', { className: 'dshc-question__detail' },
    questionTool ? `工具：${questionTool}` : '',
    questionTool && approvalReason ? ' · ' : '',
    approvalReason ?? ''),
  approvalError && React.createElement('p', { className: 'dshc-question__error', role: 'alert' }, approvalError),
  React.createElement('div', { className: 'dshc-question__foot' },
    React.createElement('button', {
      type: 'button',
      className: 'dshc-question__skip',
      disabled: approvalBusy,
      onClick: () => { void decide('rejected') },
    }, t('chat.approvalReject')),
    React.createElement('button', {
      type: 'button',
      className: 'dshc-question__submit',
      disabled: approvalBusy,
      onClick: () => { void decide('allowed-once') },
    }, t('chat.approvalAllow')))),
  activeQuestion && !approval && React.createElement('section', {
    className: 'dshc-question',
    'aria-label': questionTitle,
  },
  React.createElement('div', { className: 'dshc-question__head' },
    React.createElement('span', { className: 'dshc-question__title' }, questionTitle),
    React.createElement('button', {
      type: 'button',
      className: 'dshc-iconbtn',
      title: t('chat.questionSkip'),
      'aria-label': t('chat.questionSkip'),
      onClick: () => { void dismissQuestion() },
    }, React.createElement(CloseIcon))),
  questionMultiple
    ? React.createElement('p', { className: 'dshc-question__text' }, t('chat.questionMultiple'))
    : React.createElement(React.Fragment, null,
      questionItem && React.createElement('p', { className: 'dshc-question__text' }, questionItem.question),
      questionItem?.detail && React.createElement('p', { className: 'dshc-question__detail' }, questionItem.detail),
      React.createElement('div', { className: 'dshc-question__options' },
        (questionItem?.options ?? []).map((option, index) => React.createElement('button', {
          key: option.label,
          type: 'button',
          className: 'dshc-question__option',
          'data-selected': selected === option.label ? 'true' : 'false',
          onClick: () => setSelected(selected === option.label ? null : option.label),
        },
        React.createElement('span', { className: 'dshc-question__index' }, String(index + 1)),
        React.createElement('span', { className: 'dshc-question__label' }, option.label),
        option.description && React.createElement('span', { className: 'dshc-question__desc' }, option.description)))),
      React.createElement('input', {
        className: 'dshc-question__input',
        value: custom,
        placeholder: t('chat.questionInput'),
        'aria-label': t('chat.questionInput'),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setCustom(event.target.value),
      }),
      questionError && React.createElement('p', { className: 'dshc-question__error', role: 'alert' }, questionError)),
  questionMultiple
    ? React.createElement('div', { className: 'dshc-question__foot' },
      React.createElement('button', { type: 'button', className: 'dshc-question__submit', onClick: onOpenConversation }, t('chat.openFull')))
    : React.createElement('div', { className: 'dshc-question__foot' },
      React.createElement('button', {
        type: 'button',
        className: 'dshc-question__skip',
        onClick: () => { void dismissQuestion() },
      }, t('chat.questionSkip')),
      React.createElement('button', {
        type: 'button',
        className: 'dshc-question__submit',
        disabled: answering || (selected === null && custom.trim().length === 0),
        onClick: () => { void answerQuestion() },
      }, t('chat.questionSubmit')))),
  React.createElement('div', { className: 'dshc-chat__composer' },
    React.createElement('div', { className: 'dshc-chat__card' },
      attachments.length > 0 && React.createElement('div', { className: 'dshc-chat__attachments' },
        attachments.map((item) => React.createElement('div', {
          key: item.id,
          className: 'dshc-attach',
          'data-status': item.status,
        },
        item.kind === 'image' && item.previewUrl
          ? React.createElement('img', { className: 'dshc-attach__thumb', src: item.previewUrl, alt: item.name })
          : React.createElement('span', { className: 'dshc-attach__icon' }, React.createElement(FileIcon, { size: 16 })),
        React.createElement('div', { className: 'dshc-attach__body' },
          React.createElement('span', { className: 'dshc-attach__name', title: item.name }, item.name),
          React.createElement('span', { className: 'dshc-attach__state' },
            item.status === 'uploading' ? t('chat.uploading')
              : item.status === 'error' ? (item.error ?? t('chat.uploadFailed'))
                : item.kind === 'image' ? t('chat.imageAttached') : t('chat.fileAttached'))),
        item.status === 'error' && React.createElement('button', {
          type: 'button',
          className: 'dshc-attach__remove',
          title: t('chat.retryUpload'),
          'aria-label': t('chat.retryUpload'),
          onClick: () => retryAttachment(item.id),
        }, '↻'),
        React.createElement('button', {
          type: 'button',
          className: 'dshc-attach__remove',
          title: t('chat.removeAttachment'),
          'aria-label': t('chat.removeAttachment'),
          onClick: () => removeAttachment(item.id),
        }, React.createElement(CloseIcon, { size: 11 }))))),
      React.createElement('textarea', {
        ref: input,
        className: 'dshc-chat__input',
        value: draft,
        rows: 1,
        placeholder: resolved.binding ? t('chat.placeholder') : t('chat.notReadyPlaceholder'),
        'aria-label': t('chat.placeholder'),
        disabled: !resolved.binding,
        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
          setDraft(event.target.value)
          setError(null)
        },
        onPaste: (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
          const items = event.clipboardData?.items
          if (!items) return
          const files: File[] = []
          for (const item of Array.from(items)) {
            if (item.kind === 'file') {
              const file = item.getAsFile()
              if (file) files.push(file)
            }
          }
          if (files.length > 0) {
            event.preventDefault()
            addFiles(files)
          }
        },
        onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
            return
          }
          if (event.key !== 'Enter' || event.shiftKey) return
          if ((event.nativeEvent as unknown as { isComposing?: boolean }).isComposing === true) return
          event.preventDefault()
          void submit()
        },
      }),
      React.createElement('input', {
        ref: fileInput,
        type: 'file',
        multiple: true,
        className: 'dshc-chat__file',
        'aria-label': t('chat.attach'),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          addFiles(Array.from(event.target.files ?? []))
          event.target.value = ''
        },
      }),
      React.createElement('div', { className: 'dshc-chat__tools' },
        React.createElement('button', {
          type: 'button',
          className: 'dshc-chat__toolbtn',
          title: t('chat.attach'),
          'aria-label': t('chat.attach'),
          disabled: !resolved.binding || !activeSessionId,
          onClick: () => fileInput.current?.click(),
        }, React.createElement(PaperclipIcon)),
        React.createElement('span', { className: 'dshc-chat__hint' }, t('chat.enterHint')),
        running
          ? React.createElement('button', {
            type: 'button',
            className: 'dshc-chat__send dshc-chat__send--stop',
            title: t('chat.stop'),
            'aria-label': t('chat.stop'),
            onClick: () => { void stop() },
          }, React.createElement(StopIcon, { size: 14 }))
          : React.createElement('button', {
            type: 'button',
            className: 'dshc-chat__send',
            title: t('chat.send'),
            'aria-label': t('chat.send'),
            disabled: !canSend,
            onClick: () => { void submit() },
          }, React.createElement(ArrowUpIcon, { size: 16 }))))),
  dragOver && React.createElement('div', { className: 'dshc-chat__drop' }, t('chat.dropFiles')))
}

function ChatRowView({ row, t }: { row: ChatRow; t: Translate }): React.ReactElement {
  if (row.role === 'user') {
    return React.createElement('div', { className: 'dshc-msg', 'data-role': 'user' },
      React.createElement('div', { className: 'dshc-msg__bubble', 'data-pending': row.pending ? 'true' : undefined },
        row.text,
        row.pending && React.createElement('span', { className: 'dshc-msg__pending' }, t('chat.sending'))))
  }
  if (row.role === 'tool') {
    const state = row.tool?.state ?? 'running'
    const label = state === 'done' ? t('chat.toolDone') : state === 'failed' ? t('chat.toolFailed') : t('chat.toolRunning')
    return React.createElement('div', {
      className: 'dshc-tool',
      'data-state': state,
    },
    React.createElement(ToolIcon, { size: 14 }),
    React.createElement('span', { className: 'dshc-tool__name' }, row.tool?.name ?? row.text),
    React.createElement('span', { className: 'dshc-tool__state' }, label))
  }
  if (row.role === 'context') {
    return React.createElement('div', { className: 'dshc-context' },
      React.createElement(FileIcon, { size: 14 }),
      React.createElement('span', null, `${t('chat.contextInjected')} · ${row.text}`))
  }
  if (row.role === 'meta') {
    return React.createElement('div', { className: 'dshc-meta' }, row.text)
  }
  if (row.role === 'error') {
    return React.createElement('div', { className: 'dshc-error', role: 'alert' },
      React.createElement('span', { className: 'dshc-error__dot', 'aria-hidden': true }),
      React.createElement('div', { className: 'dshc-error__body' },
        React.createElement('span', { className: 'dshc-error__title' }, t('chat.errorTitle')),
        React.createElement('span', null, row.text)))
  }
  return React.createElement('div', { className: 'dshc-msg', 'data-role': 'assistant', 'data-running': row.running ? 'true' : undefined },
    row.reasoning && React.createElement('details', { className: 'dshc-reasoning' },
      React.createElement('summary', null,
        React.createElement('span', { className: 'dshc-reasoning__label' }, t('chat.reasoning')),
        React.createElement('span', { className: 'dshc-reasoning__preview' }, ` · ${row.reasoning.replace(/\s+/g, ' ').slice(0, 80)}`)),
      React.createElement('div', { className: 'dshc-reasoning__body' }, row.reasoning)),
    row.text
      ? React.createElement(Markdown, { text: row.text })
      : React.createElement('div', { className: 'dshc-msg__typing' }, t('chat.thinking')))
}
