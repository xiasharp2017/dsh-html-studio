/**
 * 回归验收：画布内切换到未被主视图保留的会话时，应主动 retain 目标会话，
 * 使会话内容与模型选择下拉框正常出现，并在切走后释放引用。
 *
 * 复现真实宿主契约：sessions.binding(id) / modelDirectories.directoryFor(id)
 * 只为 retained 会话提供数据，否则返回 undefined / 抛错。
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { resolveTestBrowser } from './helpers/browser.mjs'

const browserPath = resolveTestBrowser()
const root = resolve(import.meta.dirname, '..')
const clientPath = resolve(root, 'dist', 'client.js')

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
const state = window.__state = { retains: [], releases: [] }
const retained = new Set(['s-main'])
const modelListeners = new Set()
const modelSnapshot = {
  getSnapshot: () => ({
    current: { provider: 'p1', model: 'm1' },
    groups: [{ id: 'p1', name: '提供方一', models: [{ id: 'm1', name: '模型一' }] }],
    status: 'ready',
    error: null,
  }),
  subscribe: (fn) => { modelListeners.add(fn); return () => modelListeners.delete(fn) },
}
const modelDirectory = {
  store: modelSnapshot,
  load: () => Promise.resolve(modelSnapshot.getSnapshot()),
  select: () => Promise.resolve({ ok: true }),
}
const makeSession = (id, text) => ({
  getSnapshot: () => ({ running: false, pendingSubmissions: [] }),
  subscribe: () => () => {},
  projections: { faceOf: () => null },
  prompt: () => Promise.resolve({ ok: true }),
  cancel: () => Promise.resolve({ ok: true }),
  history: text,
})
const sessionsMap = {
  's-main': makeSession('s-main', '主会话的历史消息'),
  's-other': makeSession('s-other', '其他会话的历史消息'),
}
const sessions = {
  binding: (id) => (retained.has(id) && sessionsMap[id] ? { session: sessionsMap[id] } : undefined),
  scope: (id) => (retained.has(id) ? { get: () => undefined } : undefined),
  retain: (id, options) => {
    state.retains.push({ id, source: options.source, facets: options.facets })
    retained.add(id)
    return {
      sessionId: id,
      ready: Promise.resolve({}),
      release: () => {
        state.releases.push(id)
        retained.delete(id)
      },
    }
  },
}
const uiConversation = {
  binding: (binding) => ({
    target: () => ({
      getSnapshot: () => ({
        order: ['n1'],
        nodes: new Map([['n1', { kind: 'user', data: { content: [{ type: 'text', text: binding.session.history }] } }]]),
      }),
      subscribe: () => () => {},
    }),
  }),
}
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
    if (name === 'modelDirectories') {
      return {
        directoryFor: (id) => {
          if (!retained.has(id)) throw new Error('session resolved no binding')
          return modelDirectory
        },
      }
    }
    return undefined
  },
}
const plugin = window.__plugin.factory((name) => {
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

test('画布内切换未保留会话：主动 retain 并恢复会话内容与模型下拉', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器')
  const buildResult = await build({
    stdin: { contents: MOUNT_SOURCE, resolveDir: root, sourcefile: 'client-retain-mount.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const boot = 'window.__ModuleLoader__ = { load(spec) { window.__plugin = spec } }'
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
    assert.ok(await page.$('select[data-role="model"]'), '初始主会话应显示模型下拉')

    await page.select('select[data-role="session"]', 's-other')
    await page.waitForFunction(() => window.__state.retains.some((item) => item.id === 's-other'))
    await page.waitForSelector('select[data-role="model"]')
    await page.waitForFunction(() => document.querySelector('.dshc-chat__scroll')?.textContent?.includes('其他会话的历史消息'))
    assert.deepEqual(errors, [])
    const retain = await page.evaluate(() => window.__state.retains.find((item) => item.id === 's-other'))
    assert.equal(retain.source, 'dsh-html-studio')
    assert.equal(retain.facets.conversation, true)
    assert.equal(await page.$eval('.dshc-chat__input', (el) => el.placeholder), dict['chat.placeholder'])

    // 切回主会话后，应释放之前保留的目标会话引用。
    await page.select('select[data-role="session"]', 's-main')
    await page.waitForFunction(() => window.__state.releases.includes('s-other'))
    assert.equal(await page.$eval('select[data-role="model"]', (el) => el.disabled), false)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
