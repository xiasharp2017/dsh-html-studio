/**
 * 画布内「会话」下拉与宿主 Workspace 浏览器可见性一致的真实浏览器验收。
 *
 * 复刻线上问题：后台 Mnemon 空闲审阅任务批量生成几十个 origin='subagent' 的会话，
 * 它们共用同一个 displayTitle；插件若直接渲染 SessionListState.ids，下拉框就会出现
 * 大量同名重复项，且和主会话列表不一致。
 */
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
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
const byId = {}
const ids = []
const add = (id, row) => { byId[id] = { id, retainedBy: {}, ...row }; ids.push(id) }
// 普通会话：宿主 Workspace 浏览器实际展示的三项。
add('s-main', { displayTitle: '升级 Agent2API', cwd: '/tmp/a', retainedBy: { mainView: 1 } })
add('s-greeting', { displayTitle: '问候', cwd: '/tmp/a' })
add('s-archived', { displayTitle: '已归档的旧任务', cwd: '/tmp/a' })
add('s-blank-current', { displayTitle: 'default-workspace', cwd: '/tmp/a', blank: true })
// 非当前 blank（宿主只保留选中的那一个）、重复 id、归档态不可读的行。
add('s-blank-2', { displayTitle: 'default-workspace', blank: true })
add('s-blank-3', { displayTitle: 'default-workspace', blank: true })
ids.push('s-blank-current')
ids.push('s-unknown')
// 后台代理批量生成的子代理与侧边会话：全部同名，宿主一律隐藏。
for (let i = 0; i < 36; i++) {
  add('mnemon-review-owner-v1-' + i, {
    displayTitle: 'Mnemon · idle review', origin: 'subagent', parentId: 's-main',
  })
  add('mnemon-review-v1-' + i, {
    displayTitle: 'Mnemon · idle review', origin: 'subagent',
    parentId: 'mnemon-review-owner-v1-' + i,
  })
}
add('side-1', { displayTitle: 'Mnemon · idle review', origin: 'side', parentId: 's-main' })
window.__sessionState = { ids, byId, phase: 'ready' }
const listeners = new Set()
window.__emitSessions = () => { for (const fn of [...listeners]) fn() }
// 宿主 Workspace Controller 客户端服务：注册表全局归档集（useWorkspaces 同源）。
window.__workspaceState = { archivedSessionIds: ['s-archived'], pinnedSessionIds: [], phase: 'ready' }
const workspaceListeners = new Set()
window.__emitWorkspaces = () => { for (const fn of [...workspaceListeners]) fn() }
const workspaceList = {
  getSnapshot: () => window.__workspaceState,
  subscribe: (fn) => { workspaceListeners.add(fn); return () => workspaceListeners.delete(fn) },
}

const chatTarget = { getSnapshot: () => ({ order: [], nodes: new Map() }), subscribe: () => () => {} }
const makeSession = (id) => ({
  getSnapshot: () => ({ running: false, pendingSubmissions: [] }),
  subscribe: () => () => {},
  projections: { faceOf: () => null },
  beginSubmission: () => ({ requestId: 'req-1', abandon() {} }),
  prompt: () => Promise.resolve({ ok: true }),
  cancel: () => Promise.resolve({ ok: true }),
})
const sessions = { binding: (id) => ({ session: makeSession(id) }), scope: () => undefined, retain: () => ({ ready: Promise.resolve(), release() {} }) }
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
    if (name === 'uiConversation') return { binding: () => ({ target: () => chatTarget }) }
    if (name === 'workspaces') return { list: workspaceList }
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
const props = {
  ctx,
  t: (key) => dict[key] ?? key,
  useSessions: (selector) => {
    const [, force] = React.useReducer((n) => n + 1, 0)
    React.useEffect(() => {
      listeners.add(force)
      return () => listeners.delete(force)
    }, [])
    return selector(window.__sessionState)
  },
  useSessionStatus: (selector) => selector(new Map()),
}
// 不注入 useWorkspaces 时走 ctx.get('workspaces').list 服务订阅降级路径。
if (!window.__noWorkspacesHook) {
  props.useWorkspaces = (selector) => {
    const [, force] = React.useReducer((n) => n + 1, 0)
    React.useEffect(() => {
      workspaceListeners.add(force)
      return () => workspaceListeners.delete(force)
    }, [])
    return selector(window.__workspaceState)
  }
}
createRoot(document.getElementById('root')).render(React.createElement(panel.render, props))
`

async function openChat(noWorkspacesHook) {
  const buildResult = await build({
    stdin: { contents: MOUNT_SOURCE, resolveDir: root, sourcefile: 'client-session-filter-mount.js', loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  const boot = `window.__ModuleLoader__ = { load(spec) { window.__plugin = spec } }; window.__noWorkspacesHook = ${String(Boolean(noWorkspacesHook))}`
  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
  })
  const errors = []
  const page = await browser.newPage()
  page.on('pageerror', (error) => { errors.push(String(error)); console.error('PAGEERROR', String(error)) })
  await page.setViewport({ width: 1200, height: 820 })
  await page.setContent('<style>html,body{margin:0;height:100%}#root{height:100vh}</style><div id="root"></div>')
  await page.addScriptTag({ content: boot })
  await page.addScriptTag({ path: clientPath })
  await page.addScriptTag({ content: buildResult.outputFiles[0].text })
  await page.waitForSelector('.dshc-ball')
  await page.click('.dshc-ball')
  await page.waitForSelector('.dshc-chat')
  return { browser, page, errors, close: () => browser.close() }
}

async function assertArchivedFiltering(page, errors) {
  // 桩里共 81 行（含 73 个同名子代理/侧边会话、1 个归档会话），下拉只保留宿主可见的 2 项。
  assert.deepEqual(await page.$$eval('select[data-role="session"] option', (els) =>
    els.map((el) => ({ value: el.value, label: el.textContent }))), [
    { value: 's-main', label: '升级 Agent2API' },
    { value: 's-greeting', label: '问候' },
  ])
  assert.equal(await page.$eval('select[data-role="session"]', (el) => el.value), 's-main')
  assert.match(await page.$eval('.dshc-chat__title', (el) => el.textContent), /升级 Agent2API/)
  assert.equal(await page.evaluate(() => window.__sessionState.ids.length), 81)

  // 归档集推送变化：取消归档 s-archived、归档 s-greeting，下拉应实时跟上。
  await page.evaluate(() => {
    window.__workspaceState = { ...window.__workspaceState, archivedSessionIds: ['s-greeting'] }
    window.__emitWorkspaces()
  })
  await page.waitForFunction(() =>
    [...document.querySelectorAll('select[data-role="session"] option')].some((el) => el.value === 's-archived'))
  assert.deepEqual(await page.$$eval('select[data-role="session"] option', (els) => els.map((el) => el.value)),
    ['s-main', 's-archived'])

  // 复位归档集，再验证 blank 规则：主视图切到空白会话时宿主只显示这一个 blank。
  await page.evaluate(() => {
    window.__workspaceState = { ...window.__workspaceState, archivedSessionIds: ['s-archived'] }
    window.__emitWorkspaces()
    const state = window.__sessionState
    state.byId['s-main'].retainedBy = {}
    state.byId['s-blank-current'].retainedBy = { mainView: 1 }
    window.__emitSessions()
  })
  await page.waitForFunction(() => document.querySelectorAll('select[data-role="session"] option').length === 3)
  assert.deepEqual(await page.$$eval('select[data-role="session"] option', (els) => els.map((el) => el.value)),
    ['s-main', 's-greeting', 's-blank-current'])
  assert.match(await page.$eval('.dshc-chat__title', (el) => el.textContent), /default-workspace/)
  assert.deepEqual(errors, [])
}

test('画布内会话下拉按 useWorkspaces 归档集过滤，且与主会话列表一致', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器')
  const { page, errors, close } = await openChat(false)
  try {
    await assertArchivedFiltering(page, errors)
  } finally {
    await close()
  }
})

test('无 useWorkspaces 时降级到 ctx.get(workspaces).list 服务订阅', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器')
  const { page, errors, close } = await openChat(true)
  try {
    await assertArchivedFiltering(page, errors)
  } finally {
    await close()
  }
})
