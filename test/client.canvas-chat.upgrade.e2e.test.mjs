/**
 * 画布内对话升级能力（会话选择 / 模型选择 / 附件上传与粘贴）真实浏览器验收。
 *
 * 用真实 dist/client.js + 真实 React 渲染，DSH 的 sessions / uiConversation /
 * modelDirectories / fileUpload 由页面内桩接管。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { resolveTestBrowser } from './helpers/browser.mjs'

const browserPath = resolveTestBrowser()
const root = resolve(import.meta.dirname, '..')
const clientPath = join(root, 'dist', 'client.js')

const dict = {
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
  'chat.waitingAnswer': '等待回答',
  'chat.waitingApproval': '等待授权',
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
  'chat.questionFailed': '回答失败',
  'chat.questionMultiple': '多个问题',
  'chat.planTitle': '计划确认',
  'chat.approvalTitle': '需要授权',
  'chat.approvalText': '本次工具调用需要你的许可',
  'chat.approvalAllow': '允许一次',
  'chat.approvalReject': '拒绝',
  'chat.approvalFailed': '审批失败',
  'chat.sending': '发送中',
  'chat.send': '发送',
  'chat.stop': '停止',
  'chat.failed': '发送失败',
  'chat.stopFailed': '停止失败',
  'design.free': '自由探索',
  'chat.sessionLabel': '会话',
  'chat.modelLabel': '模型',
  'chat.modelPlaceholder': '请选择模型',
  'chat.effortLabel': '推理',
  'chat.modelFailed': '切换模型失败',
  'chat.attach': '添加文件或图片',
  'chat.uploading': '上传中…',
  'chat.uploadFailed': '上传失败',
  'chat.uploadPending': '附件仍在上传',
  'chat.uploadUnsupported': '宿主暂不支持上传文件',
  'chat.dropFiles': '松开以添加文件或图片',
  'chat.removeAttachment': '移除附件',
  'chat.imageAttached': '图片已就绪',
  'chat.fileAttached': '文件已就绪',
  'chat.retryUpload': '重试上传',
}

const MOUNT_SOURCE = `
import * as React from 'react'
import { createRoot } from 'react-dom/client'

const dict = ${JSON.stringify(dict)}
const state = window.__state = {
  prompts: [],
  submissions: [],
  modelSelections: [],
  uploads: [],
  model: { current: { provider: 'p1', model: 'm1' }, groups: [
    { id: 'p1', name: '提供方一', models: [{ id: 'm1', name: '模型一' }] },
    { id: 'p2', name: '提供方二', models: [
      { id: 'm2', name: '模型二', reasoning: { efforts: [{ id: 'high', name: '高' }], defaultEffort: 'high' } },
    ] },
  ], status: 'ready', error: null },
}
const listeners = new Set()
const chatListeners = new Set()
const modelSnapshot = { getSnapshot: () => state.model, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) } }
const modelDirectory = {
  store: modelSnapshot,
  load: () => Promise.resolve(state.model),
  select: (selection) => {
    state.modelSelections.push(selection)
    state.model = { ...state.model, current: selection }
    for (const fn of [...listeners]) fn()
    return Promise.resolve({ ok: true })
  },
}
const chatTarget = { getSnapshot: () => ({ order: [], nodes: new Map() }), subscribe: (fn) => { chatListeners.add(fn); return () => chatListeners.delete(fn) } }
const makeSession = (id) => ({
  getSnapshot: () => ({ running: false, pendingSubmissions: [] }),
  subscribe: () => () => {},
  projections: { faceOf: () => null },
  beginSubmission: (input) => {
    state.submissions.push({ ...input, sessionId: id })
    return { requestId: 'req-' + state.submissions.length, abandon() {} }
  },
  prompt: (content, mode, signal, requestId) => {
    state.prompts.push({ sessionId: id, content, mode, requestId })
    return Promise.resolve({ ok: true })
  },
  cancel: () => Promise.resolve({ ok: true }),
})
const sessionsMap = { 's-main': makeSession('s-main'), 's-other': makeSession('s-other') }
const sessions = {
  binding: (id) => (sessionsMap[id] ? { session: sessionsMap[id] } : undefined),
  scope: () => undefined,
}
const uiConversation = { binding: () => ({ target: () => chatTarget }) }
const registrations = []
const ctx = {
  logger: { debug() {}, warn() {} },
  slots: {
    inject(_key, callback) { callback(); return () => {} },
    register(options, render) { registrations.push({ options, render }); return () => {} },
  },
  layout: { selectPanel() {} },
  locale: { register() { return () => {} }, bind() { return (key) => dict[key] ?? key } },
  effect(callback) { return callback() || (() => {}) },
  inject(_deps, callback) { callback({ logger: ctx.logger, layout: ctx.layout, get: () => undefined }); return () => {} },
  get(name) {
    if (name === 'sessions') return sessions
    if (name === 'uiConversation') return uiConversation
    if (name === 'modelDirectories') return { directoryFor: () => modelDirectory }
    if (name === 'fileUpload') {
      return {
        upload: (sessionId, blob, name) => {
          state.uploads.push({ kind: 'file', sessionId, name })
          return Promise.resolve({ ok: true, value: { receiptId: 'rcpt-file-' + state.uploads.length, file: { attachmentId: 'sha-' + state.uploads.length, name, bytes: blob.size ?? 0 } } })
        },
        uploadImage: (sessionId, blob, mediaType, name) => {
          state.uploads.push({ kind: 'image', sessionId, name, mediaType })
          return Promise.resolve({ ok: true, value: { receiptId: 'rcpt-img-' + state.uploads.length, image: { attachmentId: 'sha-' + state.uploads.length } } })
        },
      }
    }
    return undefined
  },
}
const loaded = window.__plugin
if (!loaded) throw new Error('dist/client.js 未注册 __ModuleLoader__ 工厂')
const plugin = loaded.factory((name) => {
  if (name === 'react') return React
  throw new Error('客户端只允许 require(react)：' + name)
})
plugin.apply(ctx)
const panel = registrations.find((entry) => entry.options.name === 'main')
if (!panel) throw new Error('缺少 main 画布面板')
createRoot(document.getElementById('root')).render(React.createElement(panel.render, {
  ctx,
  t: (key) => dict[key] ?? key,
  useSessions: (selector) => selector({
    ids: ['s-main', 's-other'],
    byId: {
      's-main': { id: 's-main', displayTitle: '主任务', cwd: '/tmp/a', retainedBy: { mainView: 1 } },
      's-other': { id: 's-other', displayTitle: '其他任务', cwd: '/tmp/b', retainedBy: {} },
    },
  }),
  useSessionStatus: (selector) => selector(new Map()),
}))
`

test('画布内对话升级：会话切换、模型选择与附件上传/粘贴', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器')
  const buildResult = await build({
    stdin: { contents: MOUNT_SOURCE, resolveDir: root, sourcefile: 'client-upgrade-mount.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const boot = 'window.__ModuleLoader__ = { load(spec) { window.__plugin = spec } }'
  const tempDir = mkdtempSync(join(tmpdir(), 'dsh-chat-up-'))
  const uploadFile = join(tempDir, 'note.txt')
  writeFileSync(uploadFile, 'hello attachment')
  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
  })
  const errors = []
  try {
    const page = await browser.newPage()
    page.on('pageerror', (error) => { errors.push(String(error)); console.error('PAGEERROR', String(error)) })
    page.on('console', (message) => { if (message.type() === 'error') console.error('CONSOLE', message.text()) })
    await page.setViewport({ width: 1200, height: 820 })
    await page.setContent('<style>html,body{margin:0;height:100%}#root{height:100vh}</style><div id="root"></div>')
    await page.addScriptTag({ content: boot })
    await page.addScriptTag({ path: clientPath })
    await page.addScriptTag({ content: buildResult.outputFiles[0].text })
    await page.waitForSelector('.dshc-ball')
    await page.click('.dshc-ball')
    await page.waitForSelector('.dshc-chat')

    // 1) 会话选择：两个会话，切换后标题与目标会话同步变化。
    const sessionOptions = await page.$$eval('select[data-role="session"] option', (els) => els.map((el) => el.textContent))
    assert.deepEqual(sessionOptions, ['主任务', '其他任务'])
    assert.match(await page.$eval('.dshc-chat__title', (el) => el.textContent), /主任务/)
    await page.select('select[data-role="session"]', 's-other')
    assert.match(await page.$eval('.dshc-chat__title', (el) => el.textContent), /其他任务/)

    // 2) 模型选择：与宿主目录共享状态，选择后调用 select。
    const modelOptions = await page.$$eval('select[data-role="model"] option', (els) => els.map((el) => el.textContent))
    assert.deepEqual(modelOptions, ['模型一', '模型二'])
    await page.select('select[data-role="model"]', 'p2\u0001m2')
    await page.waitForFunction(() => window.__state.modelSelections.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__state.modelSelections[0]), { provider: 'p2', model: 'm2' })
    await page.waitForSelector('select[data-role="effort"]')
    assert.equal(await page.$eval('select[data-role="effort"]', (el) => el.value), 'high')

    // 3) 文件选择：上传到 s-other，随 prompt 一起发送 receiptId。
    const input = await page.$('.dshc-chat__file')
    await input.uploadFile(uploadFile)
    await page.waitForSelector('.dshc-attach[data-status="ready"]')
    await page.type('.dshc-chat__input', '请读一下这个附件')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__state.prompts.length === 1)
    const sent = await page.evaluate(() => window.__state.prompts[0])
    assert.equal(sent.sessionId, 's-other')
    assert.deepEqual(sent.content, [
      { type: 'file', receiptId: 'rcpt-file-1' },
      { type: 'text', text: '请读一下这个附件' },
    ])
    assert.equal(await page.evaluate(() => window.__state.submissions[0].attachments.length), 1)

    // 4) 粘贴图片：走 uploadImage 并生成图片附件。
    await page.evaluate(() => {
      const file = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })
      const dt = new DataTransfer()
      dt.items.add(file)
      const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      document.querySelector('.dshc-chat__input').dispatchEvent(event)
    })
    await page.waitForFunction(() => window.__state.uploads.some((item) => item.kind === 'image'))
    await page.waitForSelector('.dshc-attach[data-status="ready"]')
    assert.equal(await page.evaluate(() => window.__state.uploads.at(-1).mediaType), 'image/png')
    assert.equal(await page.$$eval('.dshc-attach[data-status="ready"]', (els) => els.length), 1)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    rmSync(tempDir, { recursive: true, force: true })
  }
})
