/**
 * 回归：启动外部程序失败时以错误返回，不能变成未捕获异常打垮宿主。
 * spawn 失败走异步 error 事件，try/catch 接不住。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'

const cwd = mkdtempSync(join(tmpdir(), 'tsc-spawn-'))
// 浏览器候选路径在模块加载时读取，必须先设置。指向目录：存在，但无法执行。
const notABrowser = join(cwd, 'not-a-browser')
mkdirSync(notABrowser)
process.env.DSH_CANVAS_BROWSER = notABrowser

const root = resolve(import.meta.dirname, '..')
const { tools, harness } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
const diagnostics = harness.warnings

test.after(() => rmSync(cwd, { recursive: true, force: true }))

test('浏览器审计：浏览器无法启动时返回可读错误，且不重试', async () => {
  const added = await tools.dsh_html_upsert_page.execute({ input: { html: '<h1>x</h1>', title: 'x' }, cwd })
  assert.ok(!added.isError, added.content)

  // 可访问性审计需要启动浏览器；浏览器程序无法执行时只能报错，不能重试或崩溃。
  const started = Date.now()
  const audit = await tools.dsh_html_audit.execute({ input: { action: 'a11y' }, cwd })
  assert.equal(audit.isError, true, audit.content)
  assert.match(audit.content, /无法启动浏览器/)
  assert.equal(audit.content.includes(notABrowser), false, `错误不应泄露路径：${audit.content}`)
  assert.ok(diagnostics.some(message => message.includes(notABrowser)), '宿主日志应保留故障路径供定位')
  // 重试三轮至少要 7.5 秒；上限留出加载 puppeteer 的余量。
  assert.ok(Date.now() - started < 6000, '程序本身无法启动时不应重试')
})

test('dsh_html_open：打不开系统浏览器时不影响返回', async () => {
  const saved = { PATH: process.env.PATH, Path: process.env.Path, ComSpec: process.env.ComSpec }
  process.env.PATH = ''
  process.env.Path = ''
  process.env.ComSpec = ''
  try {
    const res = await tools.dsh_html_open.execute({ input: { port: 0, open: true }, cwd })
    assert.ok(!res.isError, res.content)
    assert.match(res.content, /http:\/\/127\.0\.0\.1/)
    // 给异步 error 事件留出触发时间；未处理时测试进程会因未捕获异常失败。
    await new Promise((r) => setTimeout(r, 500))
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
