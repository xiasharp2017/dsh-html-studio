/**
 * 页面重命名路由测试：只改项目节点 title，不改动物理 HTML 文件名与路径映射。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadBundle } from './helpers/dsh.mjs'

const root = resolve(import.meta.dirname, '..')
const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
const cwd = mkdtempSync(join(tmpdir(), 'tsc-rename-'))

try {
  const open = await tools.dsh_html_open.execute({ input: { port: 0 }, cwd })
  assert.ok(!open.isError, open.content)
  const m = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)
  assert.ok(m, `未返回合法 URL: ${open.content}`)
  const parsed = new URL(m[0])
  const token = parsed.searchParams.get('ws')
  const base = parsed.origin
  const headers = { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }
  const url = `${base}/api/page-rename`

  const add = await tools.dsh_html_upsert_page.execute({ input: { id: 'landing', html: '<h1>Hi</h1>', title: '首页' }, cwd })
  assert.ok(!add.isError, add.content)
  const before = await (await fetch(`${base}/api/project?ws=${token}`)).json()
  const original = before.nodes.find((n) => n.id === 'landing')
  assert.equal(original.title, '首页')
  assert.equal(original.htmlPath.replace(/\\/g, '/'), '.dsh-html-studio/pages/landing.html')

  // 缺少变更头 → 403
  assert.equal((await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ws: token, id: 'landing', title: '新标题' }),
  })).status, 403)

  // 空标题、非法 id、未知页面
  assert.equal((await fetch(url, {
    method: 'POST', headers, body: JSON.stringify({ ws: token, id: 'landing', title: '   ' }),
  })).status, 400)
  assert.equal((await fetch(url, {
    method: 'POST', headers, body: JSON.stringify({ ws: token, id: '../escape', title: '新标题' }),
  })).status, 400)
  assert.equal((await fetch(url, {
    method: 'POST', headers, body: JSON.stringify({ ws: token, id: 'missing', title: '新标题' }),
  })).status, 404)

  // 正常改名：去掉控制字符并限制长度，物理 htmlPath 不变
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ws: token, id: 'landing', title: `  产品\u0007首页\n  `.padEnd(200, 'X') }),
  })
  assert.equal(res.status, 200, await res.clone().text())
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.id, 'landing')
  assert.equal(body.title.length, 120)
  assert.match(body.title, /^产品首页\s*X+$/)

  const after = await (await fetch(`${base}/api/project?ws=${token}`)).json()
  const renamed = after.nodes.find((n) => n.id === 'landing')
  assert.equal(renamed.title, body.title)
  assert.equal(renamed.htmlPath.replace(/\\/g, '/'), original.htmlPath.replace(/\\/g, '/'), '改名不得改变物理 HTML 路径')
  assert.equal((await fetch(`${base}/page/landing?ws=${token}`)).status, 200, '页面 HTML 仍可按原 id 访问')

  console.log('OK 页面重命名: 鉴权、校验、title 更新与物理路径不变')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
