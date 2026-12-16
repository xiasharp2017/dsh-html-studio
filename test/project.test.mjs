/**
 * 项目模型测试：通过构建产物驱动工具，验证单页工作台的 upsert（新建/更新/仅改元数据）/get_state 与错误路径。
 * 单页工作台固定使用 id=index：省略 id 的写入总是落到同一页，不会产生多个页面。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadBundle } from './helpers/dsh.mjs'

const root = resolve(import.meta.dirname, '..')
const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)

const cwd = mkdtempSync(join(tmpdir(), 'tsc-proj-'))
const readProj = () => JSON.parse(readFileSync(join(cwd, '.dsh-html-studio', 'project.json'), 'utf8'))
const readPage = (id) => readFileSync(join(cwd, '.dsh-html-studio', 'pages', `${id}.html`), 'utf8')

try {
  // 内联 HTML（未先 dsh_html_open，也应自动起服务并在返回里带工作台 URL）
  const r1 = await tools.dsh_html_upsert_page.execute({ input: { html: '<h1>Hi</h1>', title: 'A' }, cwd })
  assert.ok(!r1.isError, r1.content)
  assert.match(r1.content, /已写入 HTML 页面「A」（id=index）/, r1.content)
  assert.match(r1.content, /工作台 URL：http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/, 'upsert_page 返回应含工作台 URL')
  const p1 = readProj()
  assert.equal(p1.nodes.length, 1)
  assert.equal(p1.nodes[0].id, 'index')
  assert.equal(readPage('index'), '<h1>Hi</h1>')

  // 省略 id 的再次写入仍是同一页（单页工作台不产生第二个页面）
  writeFileSync(join(cwd, 'login.html'), '<h1>Login</h1>')
  const r2 = await tools.dsh_html_upsert_page.execute({ input: { html_path: 'login.html', title: 'B' }, cwd })
  assert.ok(!r2.isError, r2.content)
  assert.match(r2.content, /已更新 HTML 页面「B」（id=index）/, r2.content)
  assert.equal(readProj().nodes.length, 1)
  assert.equal(readPage('index'), '<h1>Login</h1>')

  // upsert 同 id 更新 HTML
  const r3 = await tools.dsh_html_upsert_page.execute({ input: { id: 'index', html: '<h1>Hi2</h1>', title: 'A2' }, cwd })
  assert.ok(!r3.isError, r3.content)
  const p3 = readProj()
  assert.equal(p3.nodes.length, 1)
  assert.equal(p3.nodes[0].title, 'A2')
  assert.equal(readPage('index'), '<h1>Hi2</h1>')

  // ---- 仅改元数据：HTML 不变 ----
  const before = readProj().nodes[0]
  const ren = await tools.dsh_html_upsert_page.execute({ input: { id: 'index', title: '首页' }, cwd })
  assert.ok(!ren.isError, ren.content)
  assert.match(ren.content, /首页/)
  assert.match(ren.content, /未改动/, '仅改元数据应提示 HTML 未改动')
  const afterRen = readProj().nodes[0]
  assert.equal(afterRen.title, '首页')
  assert.equal(afterRen.createdAt, before.createdAt)
  assert.equal(afterRen.htmlPath, before.htmlPath)
  assert.equal(readPage('index'), '<h1>Hi2</h1>', '只改标题不应改动 HTML')

  // ---- upsert 错误路径 ----
  const bad = await tools.dsh_html_upsert_page.execute({ input: { html_path: '../../x.html', title: 'X' }, cwd })
  assert.equal(bad.isError, true)
  assert.match(bad.content, /Path rejected/)

  const ghost = await tools.dsh_html_upsert_page.execute({ input: { id: 'no-such-page', title: 'Z' }, cwd })
  assert.equal(ghost.isError, true, '不存在的 id 且无 html 应报错')
  assert.equal(readProj().nodes.length, 1, '报错不应产生新节点')

  const illegal = await tools.dsh_html_upsert_page.execute({ input: { id: '../evil', html: '<p>x</p>' }, cwd })
  assert.equal(illegal.isError, true)
  assert.match(illegal.content, /非法 id/)

  // ---- get_state ----
  const state1 = await tools.dsh_html_get_state.execute({ input: {}, cwd })
  assert.ok(!state1.isError, state1.content)
  assert.match(state1.content, /工作台页面（1 个，默认预览 index）/)
  assert.match(state1.content, /首页/)
  assert.match(state1.content, /没有选中项/)
  assert.match(state1.content, /工作台 URL：http/)

  console.log('OK 项目模型: 单页 upsert（新建/更新/仅改元数据）/get_state/错误路径 全部通过')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
