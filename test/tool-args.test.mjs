/**
 * 工具参数名防护回归：
 *  1. upsert_page 的 page_id / id 别名等价（与其他 dsh_html_* 工具统一）；
 *  2. 两者冲突时明确报错，不静默选一个；
 *  3. 未知参数在适配层被拒绝，不回落到默认行为（历史 bug：page_id 写错名字 → 静默写到 index）；
 *  4. 省略页面 id 时返回里明确提示写到了默认页 index。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'

const ENTRY = pathToFileURL(join(resolve(import.meta.dirname, '..'), 'dist/index.mjs')).href
const HTML = '<!doctype html><html><head><title>T</title></head><body><h1>hello</h1></body></html>'

async function fixture(run) {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tool-args-'))
  const { api } = await loadBundle(ENTRY)
  const tools = Object.fromEntries(api.tools.map((tool) => [tool.name, tool]))
  const call = (name, args = {}) => tools[name].execute({ args, cwd, sessionId: 'tool-args-test' })
  try {
    await run({ cwd, call, tools })
  } finally {
    await api.dispose()
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('upsert_page：page_id 别名与 id 等价，新页写到指定 id', async () => {
  await fixture(async ({ call }) => {
    const res = await call('dsh_html_upsert_page', { html: HTML, page_id: 'landing-b', title: '落地页' })
    assert.equal(res.isError, undefined, res.content)
    assert.match(res.content, /（id=landing-b）/)
    assert.match(res.content, /本次新建的目标页面 id=landing-b/)
  })
})

test('upsert_page：id 历史名仍可用', async () => {
  await fixture(async ({ call }) => {
    const res = await call('dsh_html_upsert_page', { html: HTML, id: 'legacy-page' })
    assert.equal(res.isError, undefined, res.content)
    assert.match(res.content, /（id=legacy-page）/)
  })
})

test('upsert_page：id 与 page_id 不一致时报错且不写入', async () => {
  await fixture(async ({ call }) => {
    const res = await call('dsh_html_upsert_page', { html: HTML, id: 'page-a', page_id: 'page-b' })
    assert.equal(res.isError, true)
    assert.match(res.content, /参数冲突/)
    assert.match(res.content, /未写入任何页面/)
  })
})

test('upsert_page：省略页面 id 时返回明确提示默认 index', async () => {
  await fixture(async ({ call }) => {
    const res = await call('dsh_html_upsert_page', { html: HTML, title: '首页' })
    assert.equal(res.isError, undefined, res.content)
    assert.match(res.content, /（id=index）/)
    assert.match(res.content, /未指定页面 id，已写入默认页面 index/)
  })
})

test('适配层：未知参数被拒绝，错误列出合法参数名且不执行', async () => {
  await fixture(async ({ call }) => {
    // 模拟历史 bug 场景：把 page_id 拼错成 pageid，必须报错而不是静默写 index。
    const typo = await call('dsh_html_upsert_page', { html: HTML, pageid: 'x' })
    assert.equal(typo.isError, true)
    assert.match(typo.content, /未知参数/)
    assert.match(typo.content, /'pageid'/)
    assert.match(typo.content, /page_id/)

    // 其他工具同样受保护。
    const other = await call('dsh_html_check_style', { styl_id: 'apple' })
    assert.equal(other.isError, true)
    assert.match(other.content, /未知参数/)
    assert.match(other.content, /'styl_id'/)
  })
})

test('适配层：合法参数不被误伤（全参数 upsert 仍成功）', async () => {
  await fixture(async ({ call }) => {
    const res = await call('dsh_html_upsert_page', {
      html: HTML,
      page_id: 'full-args',
      title: '全参数',
      device_type: 'desktop',
      width: 1200,
      height: 800,
      inline_assets: false,
    })
    assert.equal(res.isError, undefined, res.content)
    assert.match(res.content, /（id=full-args）/)
  })
})
