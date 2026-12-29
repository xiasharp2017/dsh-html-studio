/**
 * 画布内对话的桥接层（Issue #12）。
 *
 * 只读 DSH Client 的**公开服务面**，不 import 任何 `@deepseek-ai/*`：
 *   - 会话：`ctx.get('sessions')` → `binding(sessionId)` / `scope(sessionId)`；
 *   - 消息：`ctx.get('uiConversation').binding(binding).target('chat')` 的 Chat 目标快照；
 *   - 发送：`SessionFace.beginSubmission()` + `prompt()`（与输入框同一套本地回显/失败回收），
 *     停止：`SessionFace.cancel()`。
 *
 * 这些服务属于宿主运行时契约；任何一步缺失都降级成可读提示，不能让主面板抛错。
 * 纯函数（`chatRows` / `resolveChat`）不依赖 React，便于单测与浏览器 E2E 复用。
 */
import type { ClientContext } from './types.js'

/** 宿主 ObservableSnapshot 的最小读面。 */
export interface SnapshotSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface PromptFailureLike {
  code?: string
  message?: string
}

export interface PromptResultLike {
  ok: boolean
  error?: PromptFailureLike
}

export interface PendingSubmissionLike {
  text?: string
  time?: number
  placement?: string
  attachments?: readonly PendingSubmissionAttachmentLike[]
}

export interface SessionSnapshotLike {
  running?: boolean
  pendingSubmissions?: readonly PendingSubmissionLike[]
}

export interface SubmissionHandleLike {
  requestId?: string
  abandon?: () => void
}

/** `SessionFace` 里画布内对话用到的部分（其余字段不关心）。 */
/** 一条 prompt 内容块：文本、已暂存凭证、或编码器内联图片。 */
export type PromptContentPart =
  | { type: 'text'; text: string }
  | { type: 'file'; receiptId: string }
  | { type: 'image'; data: string; mediaType?: string }

export interface PendingSubmissionAttachmentLike {
  type: 'image' | 'file'
  value: Record<string, unknown>
}

export interface SessionFaceLike extends SnapshotSource<SessionSnapshotLike> {
  projections?: { faceOf(key: string): SnapshotSource<unknown> }
  prompt(
    content: readonly PromptContentPart[],
    mode: 'queue' | 'steer',
    signal?: AbortSignal,
    requestId?: string,
  ): Promise<PromptResultLike>
  cancel(): Promise<PromptResultLike>
  beginSubmission?(input: {
    mode: 'queue' | 'steer'
    text: string
    attachments: readonly PendingSubmissionAttachmentLike[]
    onAccept?: () => void
    onRetire?: (settlement: { reason: 'observed' | 'failed' }) => void
  }): SubmissionHandleLike
}

export interface SessionBindingLike {
  session: SessionFaceLike
}

export interface ChatNodeLike {
  kind?: string
  visibility?: string
  data?: unknown
}

export interface ChatSnapshotLike {
  order?: readonly string[]
  nodes?: { get(key: string): ChatNodeLike | undefined }
}

export interface ChatTargetLike extends SnapshotSource<ChatSnapshotLike | undefined> {}

export interface SessionReferenceLike {
  readonly sessionId?: string
  readonly ready: Promise<unknown>
  release(): void
}

export interface SessionsServiceLike {
  binding(id: string): SessionBindingLike | undefined
  scope(id: string): { get(name: string): unknown } | undefined
  retain?(
    target: string,
    options: {
      source: string
      facets?: Record<string, true>
      connection?: boolean
    },
  ): SessionReferenceLike
}

/** 画布内独立保留一个会话，触发宿主打开其历史并激活模型目录；不支持时返回 null。 */
export function retainChatSession(ctx: ClientContext, sessionId: string): SessionReferenceLike | null {
  const sessions = ctx.get('sessions') as SessionsServiceLike | undefined
  if (typeof sessions?.retain !== 'function') return null
  try {
    return sessions.retain(sessionId, {
      source: 'dsh-html-studio',
      facets: { conversation: true },
    })
  } catch {
    return null
  }
}

/**
 * 宿主 Workspace Controller 客户端服务（`super(ctx, 'workspaces')`）。
 *
 * `list` 是 `ClientWorkspaceModel` 本体，同时实现 ObservableSnapshot：
 * `getSnapshot()` 给出 `WorkspaceSnapshot.archivedSessionIds`（注册表全局归档集，
 * 与 `useWorkspaces` 标准 props 同源），`subscribe()` 在归档/取消归档推送时失效。
 */
export interface WorkspacesServiceLike {
  list?: {
    getSnapshot(): { archivedSessionIds?: readonly string[] }
    subscribe(listener: () => void): () => void
  }
}

/** 读取注册表全局归档会话集合；宿主服务不可用时安全降级为空集。 */
export function readArchivedSessionIds(ctx: ClientContext): readonly string[] {
  try {
    const workspaces = ctx.get('workspaces') as WorkspacesServiceLike | undefined
    const ids = workspaces?.list?.getSnapshot?.().archivedSessionIds
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** 订阅归档集合变化，返回取消订阅；宿主服务不可用时返回空操作。 */
export function subscribeArchivedSessionIds(ctx: ClientContext, listener: () => void): () => void {
  try {
    const workspaces = ctx.get('workspaces') as WorkspacesServiceLike | undefined
    return workspaces?.list?.subscribe?.(listener) ?? (() => {})
  } catch {
    return () => {}
  }
}

/**
 * 主视图当前会话 id。
 *
 * 宿主 `currentRowSessionId` 从 `retainedBy.mainView` 标记的行出发，沿 parentId 上溯到
 * 第一个既不是 subagent 也不是 side 的祖先。主界面若正在看子代理，画布对话也应该
 * 跟随这个祖先会话，而不是子代理本身。
 */
export function mainViewSessionId(state: unknown): string | null {
  const byId = (state as { byId?: Record<string, SessionSummaryLike> } | undefined)?.byId ?? {}
  let current = Object.values(byId).find((row) => (row?.retainedBy?.mainView ?? 0) > 0)?.id
  const seen = new Set<string>()
  while (current && !seen.has(current)) {
    seen.add(current)
    const row = byId[current]
    if (!row || (row.origin !== 'subagent' && row.origin !== 'side') || typeof row.parentId !== 'string') break
    current = row.parentId
  }
  return typeof current === 'string' ? current : null
}

export interface SessionSummaryLike {
  id?: string
  title?: string
  displayTitle?: string
  cwd?: string
  parentId?: string
  origin?: string
  blank?: boolean
  retainedBy?: { mainView?: number }
}

export interface ChatSessionOption {
  id: string
  title: string
}

/**
 * 生成画布内「会话」下拉选项，复刻宿主 Workspace 浏览器的可见性规则。
 *
 * 宿主 `SessionListState.ids` 是完整的 Host 列表（`byId` 里还有 retained subagent 回退行），
 * 而主界面通过 `sessionVisible` 过滤：
 *   - `origin === 'subagent' | 'side'` 一律不显示（子代理走父会话头部目录，侧边会话走右侧栏）；
 *   - `blank` 会话只保留当前选中的那一个；
 *   - 归档行由注册表全局归档集 `WorkspaceSnapshot.archivedSessionIds` 控制，
 *     通过 `useWorkspaces` / `ctx.get('workspaces').list` 读取（见 `readArchivedSessionIds`）。
 * 直接拿 `ids` 渲染会把后台代理批量生成的几十个子代理会话全塞进下拉框，且它们共用
 * 同一个 displayTitle，于是出现大量同名重复项、与主会话列表不一致。
 *
 * 另外做 id 去重、同名消歧与数量上限，避免异常快照撑爆原生 select。
 */
export function chatSessionOptions(
  state: unknown,
  archived: readonly string[] = [],
  limit = 200,
): ChatSessionOption[] {
  const snapshot = state as {
    ids?: readonly string[]
    byId?: Record<string, SessionSummaryLike>
  } | undefined
  const byId = snapshot?.byId ?? {}
  const ids = Array.isArray(snapshot?.ids) ? snapshot.ids : Object.keys(byId)
  const current = mainViewSessionId(state)
  const archivedSet = new Set(archived)
  const seen = new Set<string>()
  const options: ChatSessionOption[] = []
  for (const id of ids) {
    if (typeof id !== 'string' || seen.has(id)) continue
    const row = byId[id]
    if (!row) continue
    // 与宿主 dsh-client-ui-workspace/src/client/tree.ts 的 sessionVisible 对齐。
    if (row.origin === 'subagent' || row.origin === 'side') continue
    if (row.blank === true && id !== current) continue
    if (archivedSet.has(id)) continue
    seen.add(id)
    const label = (typeof row.displayTitle === 'string' && row.displayTitle)
      || (typeof row.title === 'string' && row.title)
      || id
    options.push({ id, title: label })
    if (options.length >= limit) break
  }
  // 同名项追加短 id 后缀，保证用户能区分（宿主树里同题会话也靠位置/工作区分组区分）。
  const counts = new Map<string, number>()
  for (const option of options) counts.set(option.title, (counts.get(option.title) ?? 0) + 1)
  for (const option of options) {
    if ((counts.get(option.title) ?? 0) > 1) {
      option.title = `${option.title} · ${option.id.slice(0, 8)}`
    }
  }
  return options
}

export interface UiConversationLike {
  binding(source: unknown): { target(name: string): ChatTargetLike }
}

export type ChatUnavailable = 'no-session' | 'no-sessions' | 'not-ready'

export interface ResolvedChat {
  binding: SessionBindingLike | null
  target: ChatTargetLike | null
  /** 为 null 表示会话就绪；否则是可展示的降级原因。 */
  reason: ChatUnavailable | null
}

export type ChatRole = 'user' | 'assistant' | 'tool' | 'error' | 'context' | 'meta'

export interface ChatRow {
  key: string
  role: ChatRole
  text: string
  time: number
  /** 本地回显，尚未落盘。 */
  pending?: boolean
  /** 助手正在流式输出。 */
  running?: boolean
  /** 助手的思考过程（折叠展示）。 */
  reasoning?: string
  /** 工具行的结构化信息，供界面按语言拼状态。 */
  tool?: { name: string; state: 'running' | 'done' | 'failed' }
}

/** 一次会话可用的 Host 服务（缺失即降级）。 */
export function resolveChat(ctx: ClientContext, sessionId: string | null): ResolvedChat {
  if (!sessionId) return { binding: null, target: null, reason: 'no-session' }
  const sessions = ctx.get('sessions') as SessionsServiceLike | undefined
  if (typeof sessions?.binding !== 'function') return { binding: null, target: null, reason: 'no-sessions' }
  let binding: SessionBindingLike | undefined
  try {
    binding = sessions.binding(sessionId)
  } catch {
    binding = undefined
  }
  if (!binding?.session) return { binding: null, target: null, reason: 'not-ready' }
  let target: ChatTargetLike | null = null
  const uiConversation = ctx.get('uiConversation') as UiConversationLike | undefined
  if (typeof uiConversation?.binding === 'function') {
    try {
      target = uiConversation.binding(binding).target('chat')
    } catch {
      target = null
    }
  }
  return { binding, target, reason: null }
}

function textOfContent(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const typed = block as { type?: unknown; text?: unknown }
    if (typed.type === 'text' && typeof typed.text === 'string') parts.push(typed.text)
    else if (typed.type === 'image') parts.push('[图片]')
    else if (typed.type === 'file') parts.push('[文件]')
  }
  return parts.join('\n').trim()
}

function textOfAssistant(blocks: unknown): string {
  if (!Array.isArray(blocks)) return ''
  const parts: string[] = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const typed = block as { kind?: unknown; text?: unknown }
    if (typed.kind === 'text' && typeof typed.text === 'string') parts.push(typed.text)
  }
  return parts.join('\n').trim()
}

function textOfReasoning(blocks: unknown): string {
  if (!Array.isArray(blocks)) return ''
  const parts: string[] = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const typed = block as { kind?: unknown; text?: unknown }
    if (typed.kind === 'reasoning' && typeof typed.text === 'string') parts.push(typed.text)
  }
  return parts.join('\n').trim()
}

function toolLabel(root: unknown): NonNullable<ChatRow['tool']> {
  const fallback = { name: '工具调用', state: 'running' as const }
  if (!root || typeof root !== 'object') return fallback
  const typed = root as { name?: unknown; kind?: unknown; isError?: unknown }
  const name = typeof typed.name === 'string' && typed.name.length > 0 ? typed.name : fallback.name
  if (typed.kind === 'tool-result') return { name, state: typed.isError === true ? 'failed' : 'done' }
  return { name, state: 'running' }
}

function rowTime(data: unknown): number {
  if (!data || typeof data !== 'object') return 0
  const time = (data as { time?: unknown }).time
  return typeof time === 'number' && Number.isFinite(time) ? time : 0
}

const MAX_ROWS = 80
const SKIPPED_KINDS = new Set(['turn-process', 'turn-tail', 'unknown'])

/**
 * 把 Chat 目标快照折成画布内对话可渲染的行。
 *
 * 只保留用户/助手/工具/错误四类；隐藏节点（流程折叠的副本）跳过。
 * 本地回显排在最后，等宿主落盘后由 `pendingSubmissions` 自行消失。
 * @param snapshot - Chat 目标快照；目标未注册时为 undefined。
 * @param pending - SessionFace 快照里的本地回显。
 * @returns 按时间顺序、最多 80 行的对话记录。
 */
export function chatRows(
  snapshot: ChatSnapshotLike | undefined,
  pending: readonly PendingSubmissionLike[] = [],
): ChatRow[] {
  const rows: ChatRow[] = []
  const order = snapshot?.order
  const nodes = snapshot?.nodes
  if (Array.isArray(order) && nodes && typeof nodes.get === 'function') {
    for (const key of order) {
      const node = nodes.get(key)
      if (!node || node.visibility === 'hidden') continue
      const kind = node.kind ?? ''
      if (SKIPPED_KINDS.has(kind)) continue
      const data = node.data as Record<string, unknown> | undefined
      if (kind === 'user' || kind === 'steering') {
        const text = textOfContent(data?.content)
        if (!text) continue
        rows.push({ key: `node:${key}`, role: 'user', text, time: rowTime(data) })
      } else if (kind === 'assistant-step' || kind === 'assistant') {
        const text = textOfAssistant(data?.blocks)
        const status = data?.status
        if (!text && status !== 'running') continue
        rows.push({
          key: `node:${key}`,
          role: 'assistant',
          text,
          time: rowTime(data),
          running: status === 'running',
          reasoning: textOfReasoning(data?.blocks) || undefined,
        })
      } else if (kind === 'tool-call' || kind === 'tool') {
        const tool = toolLabel(data?.root)
        rows.push({ key: `node:${key}`, role: 'tool', text: tool.name, time: rowTime(data), tool })
      } else if (kind === 'context') {
        const producer = data?.producer as { label?: unknown; name?: unknown; role?: unknown } | undefined
        const label = typeof producer?.label === 'string'
          ? producer.label
          : typeof producer?.name === 'string' ? producer.name : ''
        const body = textOfContent(data?.content)
        const text = (label || body.split('\n')[0] || '上下文').slice(0, 120)
        rows.push({ key: `node:${key}`, role: 'context', text, time: rowTime(data) })
      } else if (kind === 'command') {
        const name = typeof data?.name === 'string' ? data.name : ''
        const args = typeof data?.args === 'string' ? data.args.trim() : ''
        rows.push({ key: `node:${key}`, role: 'meta', text: `命令 · ${name}${args ? ` ${args}` : ''}`.slice(0, 140), time: rowTime(data) })
      } else if (kind === 'compaction') {
        rows.push({ key: `node:${key}`, role: 'meta', text: '上下文已压缩', time: rowTime(data) })
      } else if (kind === 'turn-trigger') {
        const text = textOfContent(data?.content) || '继续处理'
        rows.push({ key: `node:${key}`, role: 'meta', text: text.slice(0, 140), time: rowTime(data) })
      } else if (kind === 'model-retry') {
        rows.push({ key: `node:${key}`, role: 'meta', text: '模型请求重试', time: rowTime(data) })
      } else if (kind === 'turn-max-tokens') {
        rows.push({ key: `node:${key}`, role: 'meta', text: '输出达到上限，本轮提前结束', time: rowTime(data) })
      } else if (kind === 'question-reply') {
        rows.push({ key: `node:${key}`, role: 'meta', text: '已回答提问', time: rowTime(data) })
      } else if (kind === 'turn-error') {
        const message = typeof data?.message === 'string' && data.message.length > 0 ? data.message : '本轮执行失败'
        rows.push({ key: `node:${key}`, role: 'error', text: message, time: rowTime(data) })
      }
    }
  }
  pending.forEach((entry, index) => {
    const text = typeof entry.text === 'string' ? entry.text.trim() : ''
    const attachments = Array.isArray(entry.attachments) ? entry.attachments : []
    const attachmentText = attachments.map((item) => item.type === 'image' ? '[图片]' : '[文件]').join('\n')
    const combined = [text, attachmentText].filter(Boolean).join('\n').trim()
    if (!combined) return
    rows.push({
      key: `pending:${typeof entry.time === 'number' ? entry.time : index}:${index}`,
      role: 'user',
      text: combined,
      time: typeof entry.time === 'number' ? entry.time : 0,
      pending: true,
    })
  })
  return rows.length > MAX_ROWS ? rows.slice(rows.length - MAX_ROWS) : rows
}

/** 读取会话的本地回显（未落盘的用户消息）。 */
export function pendingRowsOf(binding: SessionBindingLike | null): readonly PendingSubmissionLike[] {
  if (!binding?.session) return []
  try {
    const snapshot = binding.session.getSnapshot()
    return Array.isArray(snapshot?.pendingSubmissions) ? snapshot.pendingSubmissions : []
  } catch {
    return []
  }
}

/** 待发送的一条已暂存附件（与宿主 composer 的暂存凭证对齐）。 */
export interface ChatAttachmentToSend {
  kind: 'image' | 'file'
  name?: string
  previewUrl?: string
  receiptId?: string
  inlineImage?: { type: 'image'; data: string; mediaType?: string }
  pendingAttachment?: PendingSubmissionAttachmentLike
}

/**
 * 发送一条消息（文本 + 可选附件，排到当前会话的 Turn 队列）。
 *
 * 先注册本地回显，再走 `prompt()`；失败时回收回显，避免输入框里留下幽灵消息。
 * @param binding - 目标会话绑定。
 * @param text - 用户输入；无文本但有附件时也可发送。
 * @param attachments - 已上传的附件（按选择顺序）。
 * @param signal - 取消整轮提交。
 */
export async function sendChatContent(
  binding: SessionBindingLike,
  text: string,
  attachments: readonly ChatAttachmentToSend[] = [],
  signal?: AbortSignal,
): Promise<void> {
  const trimmed = text.trim()
  const content: PromptContentPart[] = []
  for (const item of attachments) {
    if (item.receiptId) content.push({ type: 'file', receiptId: item.receiptId })
    else if (item.inlineImage) content.push(item.inlineImage)
  }
  if (trimmed) content.push({ type: 'text', text: trimmed })
  if (content.length === 0) return
  const session = binding.session
  let requestId: string | undefined
  let abandon: (() => void) | undefined
  if (typeof session.beginSubmission === 'function') {
    try {
      const handle = session.beginSubmission({
        mode: 'queue',
        text: trimmed,
        attachments: attachments.map((item) => item.pendingAttachment).filter(
          (item): item is PendingSubmissionAttachmentLike => item !== undefined,
        ),
      })
      requestId = handle?.requestId
      abandon = typeof handle?.abandon === 'function' ? handle.abandon : undefined
    } catch {
      // 旧宿主没有回显能力：仍直接发送。
    }
  }
  try {
    const result = await session.prompt(content, 'queue', signal, requestId)
    if (result?.ok !== true) throw new Error(result?.error?.message ?? '发送失败')
  } catch (error) {
    try {
      abandon?.()
    } catch {
      /* 回显已结算 */
    }
    throw error
  }
}

/** 发送一条纯文本消息（兼容旧调用方）。 */
export async function sendChatText(binding: SessionBindingLike, text: string, signal?: AbortSignal): Promise<void> {
  await sendChatContent(binding, text, [], signal)
}

/** 宿主模型选择目录（与 /model、主 composer 共用同一份状态）。 */
export interface ModelDirectoryStateLike {
  current?: { provider: string; model: string; reasoningEffort?: string } | null
  groups?: readonly {
    id: string
    name: string
    models: readonly {
      id: string
      name: string
      description?: string
      reasoning?: {
        efforts: readonly { id: string; name: string; description?: string }[]
        defaultEffort?: string
      }
    }[]
  }[]
  status?: 'idle' | 'loading' | 'ready' | 'selecting' | 'error'
  pending?: unknown
  error?: string | null
}

export interface ModelDirectoryLike {
  store: SnapshotSource<ModelDirectoryStateLike>
  load?(): Promise<ModelDirectoryStateLike>
  select(selection: {
    provider: string
    model: string
    reasoningEffort?: string
  }): Promise<{ ok: boolean; error?: { message?: string } }>
}

export interface ModelDirectoriesLike {
  directoryFor(sessionId: string): ModelDirectoryLike
}

/** 读取会话级模型目录；宿主未提供时返回 null。 */
export function resolveModelDirectory(ctx: ClientContext, sessionId: string | null): ModelDirectoryLike | null {
  if (!sessionId) return null
  const service = ctx.get('modelDirectories') as ModelDirectoriesLike | undefined
  if (typeof service?.directoryFor !== 'function') return null
  try {
    const directory = service.directoryFor(sessionId)
    return directory && typeof directory.store?.subscribe === 'function' ? directory : null
  } catch {
    return null
  }
}

/** 宿主浏览器后台上传服务的返回面。 */
export interface UploadResultLike {
  ok: boolean
  value?: {
    receiptId?: string
    file?: { attachmentId: string; name: string; bytes: number }
    image?: Record<string, unknown>
  }
  error?: { message?: string; code?: string }
}

export interface FileUploadLike {
  upload(
    sessionId: string,
    data: Blob | Uint8Array,
    name?: string,
    signal?: AbortSignal,
    onProgress?: (progress: { loaded: number; total?: number }) => void,
  ): Promise<UploadResultLike>
  uploadImage?(
    sessionId: string,
    data: Blob,
    mediaType: string,
    name?: string,
    signal?: AbortSignal,
    onProgress?: (progress: { loaded: number; total?: number }) => void,
  ): Promise<UploadResultLike>
}

export interface FileDragLike {
  read(transfer: DataTransfer): File | undefined
}

export const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export interface UploadedAttachment {
  receiptId?: string
  inlineImage?: { type: 'image'; data: string; mediaType?: string }
  pendingAttachment?: PendingSubmissionAttachmentLike
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

/**
 * 上传一个文件到当前会话，取得暂存凭证；不支持上传的旧宿主对图片降级为内联编码。
 * 凭证与宿主 composer 使用同一 `ctx.fileUpload` 服务，确保 prompt 准入一致。
 */
export async function uploadChatAttachment(
  ctx: ClientContext,
  sessionId: string,
  file: File,
  previewUrl = '',
  signal?: AbortSignal,
): Promise<UploadedAttachment> {
  const isImage = IMAGE_MEDIA_TYPES.has(file.type)
  const upload = ctx.get('fileUpload') as FileUploadLike | undefined
  if (typeof upload?.upload === 'function') {
    const result = isImage && typeof upload.uploadImage === 'function'
      ? await upload.uploadImage(sessionId, file, file.type, file.name, signal)
      : await upload.upload(sessionId, file, file.name, signal)
    if (!result?.ok) throw new Error(result?.error?.message ?? '上传附件失败')
    const receiptId = result.value?.receiptId
    if (!receiptId) throw new Error('上传附件未返回凭证')
    return {
      receiptId,
      pendingAttachment: isImage && result.value?.image
        ? { type: 'image', value: { ...(previewUrl ? { previewUrl } : {}), ...(file.name ? { name: file.name } : {}) } }
        : result.value?.file
          ? { type: 'file', value: result.value.file as unknown as Record<string, unknown> }
          : undefined,
    }
  }
  if (isImage) {
    const url = await readAsDataUrl(file)
    const comma = url.indexOf(',')
    if (comma < 0) throw new Error('读取图片失败')
    const meta = url.slice(0, comma)
    const data = url.slice(comma + 1)
    const mediaType = /data:([^;]+)/.exec(meta)?.[1] ?? file.type
    return {
      inlineImage: { type: 'image', data, mediaType },
      pendingAttachment: { type: 'image', value: { ...(previewUrl ? { previewUrl } : {}), ...(file.name ? { name: file.name } : {}) } },
    }
  }
  throw new Error('宿主暂不支持上传文件')
}

/** 停止当前会话正在执行的 Turn（已排队的消息保留）。 */
export async function cancelChatTurn(binding: SessionBindingLike): Promise<void> {
  const result = await binding.session.cancel()
  if (result?.ok !== true) throw new Error(result?.error?.message ?? '停止失败')
}

/** 会话是否正在执行。 */
export function sessionRunning(binding: SessionBindingLike | null): boolean {
  if (!binding?.session) return false
  try {
    return binding.session.getSnapshot()?.running === true
  } catch {
    return false
  }
}

export interface UserQuestionOptionLike {
  label: string
  description?: string
}

export interface UserQuestionItemLike {
  id: string
  question: string
  detail?: string
  header?: string
  options?: readonly UserQuestionOptionLike[]
  multiSelect?: boolean
  intent?: { kind?: string }
}

export interface PendingQuestionLike {
  callId: string
  questions: readonly UserQuestionItemLike[]
  state: 'open' | 'continued'
}

/** `userQuestions` 投影的订阅面；宿主未提供时返回 null。 */
export function questionFaceOf(binding: SessionBindingLike | null): SnapshotSource<unknown> | null {
  const face = binding?.session?.projections?.faceOf?.('userQuestions')
  return face ?? null
}

/** 会话状态里的待处理提问（宿主的 PendingQuestion 读面，含阻塞式提问）。 */
export interface PendingQuestionInteractionLike {
  kind: 'question' | 'plan-review'
  key: string
  questions: readonly UserQuestionItemLike[]
  callId?: string
  review?: unknown
  answer?(answer: { answers: readonly { id: string; selected: string[]; custom?: string }[] }): Promise<unknown>
  dismiss?(): Promise<unknown> | void
}

/** 从 `useSessionStatus` 的条目里取出待回答的提问（没有则 null）。 */
export function questionInteractionOf(
  status: { pendingInteraction?: unknown } | undefined,
): PendingQuestionInteractionLike | null {
  const pending = status?.pendingInteraction as PendingQuestionInteractionLike | undefined
  return pending && (pending.kind === 'question' || pending.kind === 'plan-review') ? pending : null
}

/** 当前仍可回答的第一个提问（DSH 的「需要确认」卡片）。 */
export function pendingQuestionOf(binding: SessionBindingLike | null): PendingQuestionLike | null {
  const face = questionFaceOf(binding)
  if (!face) return null
  try {
    const snapshot = face.getSnapshot() as { active?: readonly PendingQuestionLike[] } | undefined
    const active = Array.isArray(snapshot?.active) ? snapshot.active : []
    return active.length > 0 ? active[0] ?? null : null
  } catch {
    return null
  }
}

/**
 * 提交一条提问的回答（与宿主提问卡相同的公开 Remote 接口）。
 * @param ctx - 客户端上下文。
 * @param sessionId - 会话 id。
 * @param callId - 提问对应的 tool call。
 * @param answers - 每个问题一条 `{ id, selected, custom? }`。
 */
export async function answerUserQuestion(
  ctx: ClientContext,
  sessionId: string,
  callId: string,
  answers: readonly { id: string; selected: string[]; custom?: string }[],
): Promise<void> {
  const remote = ctx.get('remote') as {
    userQuestions?: {
      answer(session: string, call: string, answer: unknown): Promise<{ ok?: boolean; error?: { message?: string } }>
    }
  } | undefined
  if (typeof remote?.userQuestions?.answer !== 'function') throw new Error('宿主未提供提问回答接口')
  const result = await remote.userQuestions.answer(sessionId, callId, { answers })
  if (result?.ok !== true) throw new Error(result?.error?.message ?? '回答失败')
}

/** 会话状态里的待处理审批（宿主 PendingApproval 的公开读面）。 */
export interface PendingApprovalLike {
  kind: 'approval'
  key: string
  toolName?: string
  reason?: string
  displayReason?: { en?: string; [locale: string]: string | undefined }
  answer?(outcome: 'allowed-once' | 'rejected'): Promise<void>
}

/** 从 `useSessionStatus` 的条目里取出待审批请求（没有则 null）。 */
export function approvalOf(status: { pendingInteraction?: unknown } | undefined): PendingApprovalLike | null {
  const pending = status?.pendingInteraction as PendingApprovalLike | undefined
  return pending && pending.kind === 'approval' ? pending : null
}

/** 提交一次审批决定：允许一次 / 拒绝。 */
export async function decideApproval(
  approval: PendingApprovalLike,
  outcome: 'allowed-once' | 'rejected',
): Promise<void> {
  if (typeof approval.answer !== 'function') throw new Error('宿主未提供审批接口')
  await approval.answer(outcome)
}
