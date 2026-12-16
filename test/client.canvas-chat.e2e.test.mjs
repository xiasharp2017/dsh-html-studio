/**
 * 画布内对话（Issue #12）真实浏览器验收。
 *
 * 用真实 dist/client.js + 真实 React 渲染主面板；DSH 的 sessions / uiConversation
 * 由页面内桩接管，锁定这些行为：
 *   - 点悬浮球只开/收画布内对话，不再切回对话主面板；
 *   - 直接在画布内发送（queue + 本地回显）与停止；
 *   - Chat 快照渲染（用户/助手/工具/错误，隐藏节点跳过）；
 *   - 完整对话仍作为次要入口；没有会话时降级成可读提示。
 */
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { resolveTestBrowser } from './helpers/browser.mjs'

const browserPath = resolveTestBrowser()
const root = resolve(import.meta.dirname, '..')
const clientPath = join(root, 'dist', 'client.js')

const MOUNT_SOURCE = `
import * as React from 'react'
import { createRoot } from 'react-dom/client'

const dict = ${JSON.stringify({
  'panel.title': '画布',
  'panel.icon': '画布',
  'panel.refresh': '刷新画布',
  'panel.openExternal': '在浏览器打开',
  'panel.exitDesign': '退出设计模式',
  'panel.backToChat': '回到对话',
  'panel.chatOpen': '在画布内对话',
  'panel.chatClose': '收起画布对话',
  'panel.loading': '正在加载画布…',
  'panel.slow': '画布加载较慢',
  'panel.retry': '重试',
  'panel.designChip': '设计',
  'panel.designActive': '设计 · ',
  'chat.title': '画布对话',
  'chat.openFull': '在完整对话中打开',
  'chat.close': '收起对话',
  'chat.empty': '还没有消息',
  'chat.noSession': '当前没有打开的会话',
  'chat.notReady': '会话还在准备中',
  'chat.noTranscript': '消息视图暂不可用',
  'chat.placeholder': '在画布内继续对话…',
  'chat.notReadyPlaceholder': '会话准备中…',
  'chat.running': '代理运行中',
  'chat.idle': '空闲',
  'chat.thinking': '正在思考…',
  'chat.reasoning': '思考过程',
  'chat.errorTitle': '本轮执行失败',
  'chat.toolRunning': '运行中',
  'chat.toolDone': '完成',
  'chat.toolFailed': '失败',
  'chat.enterHint': 'Enter 发送 · Shift+Enter 换行',
  'chat.contextInjected': '上下文注入',
  'chat.questionTitle': '需要确认',
  'chat.questionInput': '输入你的答案',
  'chat.questionSkip': '跳过',
  'chat.questionSubmit': '提交',
  'chat.questionFailed': '回答失败，请重试。',
  'chat.questionMultiple': '该提问包含多个问题，请在完整对话中回答。',
  'chat.planTitle': '计划确认',
  'chat.approvalTitle': '需要授权',
  'chat.approvalText': '本次工具调用需要你的许可',
  'chat.approvalAllow': '允许一次',
  'chat.approvalReject': '拒绝',
  'chat.approvalFailed': '审批失败，请重试。',
  'chat.sending': '发送中',
  'chat.send': '发送',
  'chat.stop': '停止',
  'chat.failed': '发送失败',
  'chat.stopFailed': '停止失败',
  'design.free': '自由探索',
})}

const state = window.__state = {
  chat: { order: [], nodes: new Map() },
  pending: [],
  running: false,
  noSession: false,
  sendCalls: [],
  cancelCalls: [],
  selections: [],
  question: { active: [] },
  answers: [],
  approval: undefined,
  approvalDecisions: [],
  questionInteraction: undefined,
  questionAnswers: [],
}
const chatListeners = new Set()
const sessionListeners = new Set()
const questionListeners = new Set()
const emitChat = () => { for (const fn of [...chatListeners]) fn() }
const emitSession = () => { for (const fn of [...sessionListeners]) fn() }
const emitQuestion = () => { for (const fn of [...questionListeners]) fn() }
window.__emitChat = emitChat
window.__emitSession = emitSession
window.__setQuestion = (active) => { state.question = { active }; emitQuestion() }
window.__setApproval = (toolName, reason) => {
  state.approval = {
    kind: 'approval',
    key: 'approval:1',
    toolName,
    reason,
    answer(outcome) {
      state.approvalDecisions.push(outcome)
      state.approval = undefined
      emitSession()
      return Promise.resolve()
    },
  }
  emitSession()
}
window.__setQuestionInteraction = (questions) => {
  state.questionInteraction = {
    kind: 'question',
    key: 'question:s-main:call-9',
    questions,
    answer({ answers }) {
      state.questionAnswers.push(answers)
      state.questionInteraction = undefined
      emitSession()
      return Promise.resolve()
    },
    dismiss() {
      state.questionInteraction = undefined
      emitSession()
      return Promise.resolve()
    },
  }
  emitSession()
}
window.nodeOf = (kind, data, visibility) => ({ kind, data, visibility })
window.__setChat = (order, nodes) => {
  state.chat = { order, nodes: new Map(nodes) }
  emitChat()
}

const chatTarget = {
  getSnapshot: () => state.chat,
  subscribe: (fn) => { chatListeners.add(fn); return () => chatListeners.delete(fn) },
}

const questionFace = {
  getSnapshot: () => state.question,
  subscribe: (fn) => { questionListeners.add(fn); return () => questionListeners.delete(fn) },
}

const session = {
  getSnapshot: () => ({ running: state.running, pendingSubmissions: state.pending }),
  subscribe: (fn) => { sessionListeners.add(fn); return () => sessionListeners.delete(fn) },
  projections: {
    faceOf: (key) => (key === 'userQuestions' ? questionFace : { getSnapshot: () => undefined, subscribe: () => () => {} }),
  },
  beginSubmission: ({ text }) => {
    const entry = { text, time: Date.now(), placement: 'transcript' }
    state.pending = [...state.pending, entry]
    emitSession()
    return { requestId: 'req-' + state.sendCalls.length, abandon() {} }
  },
  prompt: (content, mode, signal, requestId) => {
    state.sendCalls.push({ text: content[0].text, mode, requestId })
    return Promise.resolve({ ok: true })
  },
  cancel: () => {
    state.cancelCalls.push(true)
    return Promise.resolve({ ok: true })
  },
}

const sessions = {
  binding: (id) => (id === 's-main' ? { session } : undefined),
  scope: () => undefined,
}
const uiConversation = {
  binding: () => ({ target: () => chatTarget }),
}

const registrations = []
const warnings = []
const ctx = {
  logger: { debug() {}, warn(message) { warnings.push(String(message)) } },
  slots: {
    inject(_key, callback) { callback(); return () => {} },
    register(options, render) { registrations.push({ ...options, render }); return () => {} },
  },
  layout: { selectPanel(panelId) { state.selections.push(panelId) } },
  locale: {
    register(_ns, dicts) { return () => {} },
    bind() { return (key) => dict[key] ?? key },
  },
  effect(callback) { const cleanup = callback(); return typeof cleanup === 'function' ? cleanup : () => {} },
  inject(_deps, callback) { callback({ logger: ctx.logger, layout: ctx.layout, get: () => undefined }); return () => {} },
  get(name) {
    if (name === 'sessions') return sessions
    if (name === 'uiConversation') return uiConversation
    if (name === 'remote') {
      return {
        userQuestions: {
          answer(sessionId, callId, answer) {
            state.answers.push({ sessionId, callId, answer })
            state.question = { active: [] }
            emitQuestion()
            return Promise.resolve({ ok: true })
          },
        },
      }
    }
    return undefined
  },
}
window.__warnings = warnings

const loaded = window.__plugin
if (!loaded) throw new Error('dist/client.js 未注册 __ModuleLoader__ 工厂')
const plugin = loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error('客户端只允许 require(react)：' + name)
})
plugin.apply(ctx)

const panel = registrations.find((entry) => entry.name === 'main')
if (!panel) throw new Error('缺少 main 画布面板')

const T = (key) => dict[key] ?? key
createRoot(document.getElementById('root')).render(React.createElement(panel.render, {
  ctx,
  t: T,
  useSessions: (selector) => selector({
    byId: state.noSession ? {} : {
      's-main': { id: 's-main', cwd: '/tmp/dsh-canvas-chat', title: '画布任务', retainedBy: { mainView: 1 } },
    },
  }),
  useSessionStatus: (selector) => selector(new Map([['s-main', {
    running: state.running,
    pendingInteraction: state.approval ?? state.questionInteraction,
  }]])),
}))
`

const CHAT = '.dshc-chat'
const BALL = '.dshc-ball'

test('画布内对话：悬浮球开合、发送/停止、Chat 渲染与完整对话入口', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器（DSH_CANVAS_REQUIRE_BROWSER=1）')
  const buildResult = await build({
    stdin: { contents: MOUNT_SOURCE, resolveDir: root, sourcefile: 'client-chat-mount.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const mountCode = buildResult.outputFiles[0].text

  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
  })
  const errors = []
  try {
    const page = await browser.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !/dsh-canvas\/launch|ERR_FILE_NOT_FOUND|Failed to load resource/.test(message.text())) {
        errors.push(message.text())
      }
    })
    await page.setViewport({ width: 1200, height: 820 })
    await page.setContent('<style>html,body{margin:0;height:100%}#root{height:100vh}</style><div id="root"></div>')
    await page.addScriptTag({ content: 'window.__ModuleLoader__ = { load(spec) { window.__plugin = spec } }' })
    await page.addScriptTag({ path: clientPath })
    await page.addScriptTag({ content: mountCode })
    await page.waitForSelector(BALL)

    // 1) 默认收起；悬浮球只开对话，不切回对话主面板。
    assert.equal(await page.$eval(BALL, (el) => el.getAttribute('aria-expanded')), 'false')
    assert.equal(await page.$(CHAT), null, '默认不展开画布内对话')
    const canvasWidth = await page.$eval('.dshc-frame', (el) => el.getBoundingClientRect().width)
    await page.click(BALL)
    await page.waitForSelector(CHAT)
    assert.equal(await page.$eval(BALL, (el) => el.getAttribute('aria-expanded')), 'true')
    assert.deepEqual(await page.evaluate(() => window.__state.selections), [], '点悬浮球不得切走画布面板')
    await page.waitForFunction(() => document.activeElement?.classList.contains('dshc-chat__input'))
    assert.match(await page.$eval('.dshc-chat__title', (el) => el.textContent), /画布任务/)
    // 浮窗：绝对定位盖在画布上，不挤压画布宽度。
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.dshc-chat')).position), 'absolute')
    const box = await page.$eval('.dshc-chat', (el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x, width: rect.width, bottom: window.innerHeight - rect.bottom }
    })
    assert.ok(box.x <= 20, `浮窗应贴住画布左侧：${box.x}`)
    assert.ok(box.width >= 380 && box.width <= 480, `浮窗宽度应在 380–480px：${box.width}`)
    assert.ok(box.bottom <= 120 && box.bottom > 30, `浮窗应位于悬浮球上方：${box.bottom}`)
    assert.equal(Math.round(await page.$eval('.dshc-frame', (el) => el.getBoundingClientRect().width)), Math.round(canvasWidth), '浮窗不得挤压画布')

    // 2) 画布内发送：queue + 本地回显，输入框清空。
    await page.type('.dshc-chat__input', '继续把首页的按钮改成主色')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__state.sendCalls.length === 1)
    const sent = await page.evaluate(() => window.__state.sendCalls[0])
    assert.deepEqual(sent, { text: '继续把首页的按钮改成主色', mode: 'queue', requestId: 'req-0' })
    await page.waitForFunction(() => document.querySelector('.dshc-msg__bubble[data-pending="true"]')?.textContent.includes('继续把首页'))
    assert.match(await page.$eval('.dshc-msg__pending', (el) => el.textContent), /发送中/)
    assert.equal(await page.$eval('.dshc-chat__input', (el) => el.value), '', '发送成功后清空输入框')

    // 3) Chat 快照渲染：用户气泡、Markdown 助手正文、工具行、错误行；隐藏节点跳过。
    await page.evaluate(() => {
      window.__state.pending = []
      window.__setChat(
        ['c1', 'u1', 'a1', 't1', 'm1', 'e1', 'hidden1'],
        [
          ['c1', nodeOf('context', { seq: 0, time: 0, content: [{ type: 'text', text: 'AGENTS.md, CLAUDE.md' }], producer: { label: 'AGENTS.md, CLAUDE.md' } })],
          ['u1', nodeOf('user', { seq: 1, time: 1, content: [{ type: 'text', text: '继续把首页的按钮改成主色' }] })],
          ['a1', nodeOf('assistant-step', {
            status: 'settled',
            turn: 1,
            step: 1,
            time: 2,
            blocks: [
              { kind: 'reasoning', text: '先定位主按钮，再换成品牌色。' },
              { kind: 'text', text: '已把 **主按钮** 改成品牌色。\n\n```css\n.ts-btn{color:var(--ts-color-brand-primary)}\n```\n\n- 见 `.ts-btn`' },
            ],
          })],
          ['t1', nodeOf('tool-call', { root: { name: 'apply_patch', kind: 'tool-result', isError: false } })],
          ['m1', nodeOf('command', { name: 'npm test', args: null, outcome: { kind: 'success' }, time: 3 })],
          ['e1', nodeOf('turn-error', { message: '模型请求失败：超时', time: 3 })],
          ['hidden1', { kind: 'user', visibility: 'hidden', data: { content: [{ type: 'text', text: '不应显示' }] } }],
        ],
      )
      window.__emitSession()
    })
    await page.waitForFunction(() => document.querySelector('.dshc-md strong')?.textContent === '主按钮')
    const rows = await page.$$eval('.dshc-msg, .dshc-tool, .dshc-error', (nodes) => nodes.map((el) => el.textContent ?? ''))
    assert.ok(rows.some((text) => text.includes('继续把首页')), JSON.stringify(rows))
    assert.ok(rows.some((text) => text.includes('品牌色')), JSON.stringify(rows))
    assert.ok(rows.some((text) => text.includes('apply_patch') && text.includes('完成')), JSON.stringify(rows))
    assert.ok(rows.some((text) => text.includes('本轮执行失败') && text.includes('超时')), JSON.stringify(rows))
    assert.ok(!rows.some((text) => text.includes('不应显示')), '隐藏节点不得渲染')
    assert.equal(await page.$('.dshc-msg__bubble[data-pending="true"]'), null, '回显落盘后必须消失')
    // 助手正文按 DSH 对话排版：粗体、行内代码、围栏代码、列表、思考过程折叠。
    assert.equal(await page.$eval('.dshc-md__pre code', (el) => el.textContent), '.ts-btn{color:var(--ts-color-brand-primary)}')
    assert.ok(await page.$('.dshc-md__ul li'), '列表项应渲染为 li')
    assert.match(await page.$eval('.dshc-reasoning summary', (el) => el.textContent), /思考过程/)
    assert.match(await page.$eval('.dshc-context', (el) => el.textContent), /上下文注入 · AGENTS\.md/)
    assert.ok(await page.$('.dshc-meta'), '命令等元信息行应渲染')
    assert.match(await page.$eval('.dshc-meta', (el) => el.textContent), /命令 · npm test/)

    // 4) 提问卡：选项 + 自定义答案，走宿主 userQuestions Remote 接口回答。
    await page.evaluate(() => window.__setQuestion([{
      callId: 'call-1',
      state: 'open',
      questions: [{
        id: 'q1',
        question: '你希望我执行哪件事？',
        options: [{ label: '查看仓库现状' }, { label: '运行 CI 并修复' }],
      }],
    }]))
    await page.waitForSelector('.dshc-question')
    assert.match(await page.$eval('.dshc-question__text', (el) => el.textContent), /你希望我执行哪件事/)
    const optionTexts = await page.$$eval('.dshc-question__option', (nodes) => nodes.map((node) => node.textContent ?? ''))
    assert.ok(optionTexts.some((text) => text.includes('运行 CI 并修复')), JSON.stringify(optionTexts))
    await page.evaluate(() => {
      const target = [...document.querySelectorAll('.dshc-question__option')].find((node) => node.textContent?.includes('运行 CI 并修复'))
      if (!target) throw new Error('缺少选项')
      target.click()
    })
    await page.type('.dshc-question__input', '顺便更新文档')
    await page.click('.dshc-question__submit')
    await page.waitForFunction(() => !document.querySelector('.dshc-question'))
    const answered = await page.evaluate(() => window.__state.answers[0])
    assert.equal(answered.callId, 'call-1')
    assert.deepEqual(answered.answer.answers, [{ id: 'q1', selected: ['运行 CI 并修复'], custom: '顺便更新文档' }])

    // 5) 工具授权卡：允许一次 / 拒绝，走宿主 PendingApproval.answer。
    await page.evaluate(() => window.__setApproval('bash', '写入工作区文件'))
    await page.waitForSelector('.dshc-approval')
    assert.match(await page.$eval('.dshc-approval .dshc-question__detail', (el) => el.textContent), /bash.*写入工作区文件/)
    await page.click('.dshc-approval .dshc-question__submit')
    await page.waitForFunction(() => window.__state.approvalDecisions.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__state.approvalDecisions), ['allowed-once'])
    await page.waitForFunction(() => !document.querySelector('.dshc-approval'))

    // 6) 宿主待处理提问（阻塞式，不在投影里）：同样能在浮窗内作答。
    await page.evaluate(() => window.__setQuestionInteraction([{
      id: 'q2',
      question: '你发来的是「1」，我不确定指哪件事？',
      options: [{ label: '查看仓库现状' }, { label: '继续修复' }],
    }]))
    await page.waitForSelector('.dshc-question')
    assert.match(await page.$eval('.dshc-question__text', (el) => el.textContent), /你发来的是/)
    await page.click('.dshc-question__option:nth-child(1)')
    await page.click('.dshc-question__submit')
    await page.waitForFunction(() => window.__state.questionAnswers.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__state.questionAnswers[0]), [{ id: 'q2', selected: ['查看仓库现状'] }])
    await page.waitForFunction(() => !document.querySelector('.dshc-question'))

    // 7) 运行中显示停止；点停止只调用 cancel，不重复发送。
    await page.evaluate(() => { window.__state.running = true; window.__emitSession() })
    await page.waitForSelector('.dshc-chat__send--stop')
    await page.click('.dshc-chat__send--stop')
    await page.waitForFunction(() => window.__state.cancelCalls.length === 1)
    assert.equal(await page.evaluate(() => window.__state.sendCalls.length), 1, '停止不得产生新发送')

    // 5) 完整对话是次要入口：点击才切面板。
    await page.click('[aria-label="在完整对话中打开"]')
    await page.waitForFunction(() => window.__state.selections.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__state.selections), [null])

    // 6) 收起：Escape 与按钮都能关，焦点回到悬浮球。
    await page.focus('.dshc-chat__input')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.dshc-chat'))
    await page.waitForFunction(() => document.activeElement?.classList.contains('dshc-ball'))
    await page.click(BALL)
    await page.waitForSelector(CHAT)
    await page.click('[aria-label="收起对话"]')
    await page.waitForFunction(() => !document.querySelector('.dshc-chat'))
    assert.equal(await page.$eval(BALL, (el) => el.getAttribute('aria-expanded')), 'false')

    // 7) Shift+Enter 换行不发送；空白不发送。
    await page.click(BALL)
    await page.waitForSelector(CHAT)
    await page.type('.dshc-chat__input', '第一行')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Enter')
    await page.keyboard.up('Shift')
    assert.equal(await page.evaluate(() => window.__state.sendCalls.length), 1, 'Shift+Enter 不得发送')
    assert.match(await page.$eval('.dshc-chat__input', (el) => el.value), /第一行\n/)

    assert.deepEqual(errors, [], '页面不得出现未捕获错误或 console.error')
  } finally {
    await browser.close()
  }
})

test('没有打开的会话时：面板给出提示、输入禁用、悬浮球仍可开合', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器（DSH_CANVAS_REQUIRE_BROWSER=1）')
  const buildResult = await build({
    stdin: { contents: MOUNT_SOURCE, resolveDir: root, sourcefile: 'client-chat-mount.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const mountCode = buildResult.outputFiles[0].text
  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1200, height: 820 })
    await page.setContent('<style>html,body{margin:0;height:100%}#root{height:100vh}</style><div id="root"></div>')
    await page.addScriptTag({ content: 'window.__ModuleLoader__ = { load(spec) { window.__plugin = spec } }' })
    await page.addScriptTag({ path: clientPath })
    await page.addScriptTag({ content: mountCode })
    await page.waitForSelector(BALL)
    await page.evaluate(() => { window.__state.noSession = true })
    await page.click(BALL)
    await page.waitForSelector(CHAT)
    assert.match(await page.$eval('.dshc-chat__empty', (el) => el.textContent), /当前没有打开的会话/)
    assert.equal(await page.$eval('.dshc-chat__input', (el) => el.disabled), true)
    assert.equal(await page.$eval('.dshc-chat__send', (el) => el.disabled), true)
    assert.equal(await page.evaluate(() => window.__state.selections.length), 0, '没有会话时也不得自动切回对话面板')
  } finally {
    await browser.close()
  }
})
