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
export interface SessionFaceLike extends SnapshotSource<SessionSnapshotLike> {
  projections?: { faceOf(key: string): SnapshotSource<unknown> }
  prompt(
    content: readonly { type: 'text'; text: string }[],
    mode: 'queue' | 'steer',
    signal?: AbortSignal,
    requestId?: string,
  ): Promise<PromptResultLike>
  cancel(): Promise<PromptResultLike>
  beginSubmission?(input: {
    mode: 'queue' | 'steer'
    text: string
    attachments: readonly unknown[]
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

export interface SessionsServiceLike {
  binding(id: string): SessionBindingLike | undefined
  scope(id: string): { get(name: string): unknown } | undefined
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
    if (!text) return
    rows.push({
      key: `pending:${typeof entry.time === 'number' ? entry.time : index}:${index}`,
      role: 'user',
      text,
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

/**
 * 发送一条文本消息（排到当前会话的 Turn 队列）。
 *
 * 先注册本地回显，再走 `prompt()`；失败时回收回显，避免输入框里留下幽灵消息。
 * @param binding - 目标会话绑定。
 * @param text - 用户输入；空白直接忽略。
 * @param signal - 取消整轮提交。
 */
export async function sendChatText(binding: SessionBindingLike, text: string, signal?: AbortSignal): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) return
  const session = binding.session
  let requestId: string | undefined
  let abandon: (() => void) | undefined
  if (typeof session.beginSubmission === 'function') {
    try {
      const handle = session.beginSubmission({ mode: 'queue', text: trimmed, attachments: [] })
      requestId = handle?.requestId
      abandon = typeof handle?.abandon === 'function' ? handle.abandon : undefined
    } catch {
      // 旧宿主没有回显能力：仍直接发送。
    }
  }
  try {
    const result = await session.prompt([{ type: 'text', text: trimmed }], 'queue', signal, requestId)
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
