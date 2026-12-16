/**
 * 服务端 CSS 映射层（方案 2）：
 *  - 切换风格时把硬编码皮肤值映射到 --ts-* 变量，生成可移除的后置覆盖块；
 *  - 保留 @media 上下文，处理简写属性与内联样式；
 *  - 覆盖页面自定义变量、渐变、半透明颜色（color-mix）与 SVG fill/stroke；
 *  - 跳过已有 var()、url() 背景、@keyframes 等无法映射的值；
 *  - 不修改页面原有 CSS；重复切换幂等；自由发挥与 action=unmap 可回退；
 *  - 锁定风格时新写入的硬编码页面自动套用映射。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'

const root = resolve(import.meta.dirname, '..')
const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)

const pageFile = (cwd, id = 'index') => readFileSync(join(cwd, '.dsh-html-studio', 'pages', `${id}.html`), 'utf8')
const projectFile = (cwd) => JSON.parse(readFileSync(join(cwd, '.dsh-html-studio', 'project.json'), 'utf8'))
const count = (text, needle) => text.split(needle).length - 1
const mapBlock = (html) => {
  const start = html.indexOf('<style id="dsh-theme-map"')
  if (start === -1) return ''
  const end = html.indexOf('</style>', start)
  return end === -1 ? '' : html.slice(start, end + '</style>'.length)
}

const HARDCODED_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Mapping</title>
<style>
  body { background: #ffffff; color: #1f2430; font-family: Arial, sans-serif; }
  h1 { color: #3b6ef5; font-family: Georgia, serif; }
  .card { background-color: #f5f5f7; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
  .muted { color: rgba(0,0,0,0.5); }
  .grad { background: linear-gradient(90deg, #fff, #000); }
  .keep { color: var(--ts-color-text-primary); }
  .pill { border-radius: 999px; }
  .btn { background-color: #3b6ef5; color: #ffffff; border-radius: 8px; }
  @media (max-width: 640px) {
    .card { background-color: #ffffff; border-radius: 8px; }
  }
  svg path { stroke: #333333; }
  @keyframes fade { from { color: #ffffff; } to { color: #000000; } }
</style>
</head>
<body>
  <h1 id="hero" style="color:#222222;font-family:Georgia, serif">Title</h1>
  <p class="muted">muted</p>
</body>
</html>`

test('主题映射：切换风格生成覆盖块，保留原 CSS 与 @media 上下文', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-'))
  try {
    const added = await tools.dsh_html_upsert_page.execute({ input: { html: HARDCODED_PAGE, title: 'Mapping' }, cwd })
    assert.ok(!added.isError, added.content)

    const set = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    assert.ok(!set.isError, set.content)
    assert.match(set.content, /自动主题映射：\d+ 处硬编码皮肤样式/, set.content)

    const saved = pageFile(cwd)
    // 原有样式块逐字保留，不被改写
    assert.ok(saved.includes('body { background: #ffffff; color: #1f2430; font-family: Arial, sans-serif; }'))
    assert.ok(saved.includes('.card { background-color: #f5f5f7; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); }'))

    assert.equal(count(saved, '<style id="dsh-theme-map"'), 1, '只应有一个主题映射覆盖块')
    assert.equal(count(saved, ' data-dsh-tm="'), 1, '只有硬编码内联 style 的元素加标记')
    const block = mapBlock(saved)
    assert.match(block, /data-style="apple"/)
    assert.match(block, /data-mapped="\d+"/)
    assert.match(block, /data-skipped="\d+"/)
    // 覆盖块必须排在页面自己的样式与注入 token 之后
    assert.ok(saved.indexOf('id="dsh-theme-map"') > saved.indexOf('id="tianshu-tokens"'), '覆盖块应在 token 之后')
    assert.ok(saved.indexOf('id="dsh-theme-map"') > saved.indexOf('@media (max-width: 640px)'), '覆盖块应在页面原样式之后')

    // 选择器、简写、阴影、圆角、按钮、媒体查询
    assert.ok(block.includes('body { background: var(--ts-color-bg-canvas); color: var(--ts-color-text-primary); font-family: var(--ts-font-sans); }'), block)
    assert.ok(block.includes('h1 { color: var(--ts-color-text-link); font-family: var(--ts-font-display); }'), block)
    assert.ok(
      block.includes(
        '.card { background-color: var(--ts-color-bg-sunken); border: 1px solid var(--ts-color-border-default); border-radius: var(--ts-radius-md); box-shadow: var(--ts-shadow-md); }',
      ),
      block,
    )
    assert.ok(block.includes('.pill { border-radius: var(--ts-radius-full); }'), block)
    assert.ok(
      block.includes(
        '.btn { background-color: var(--ts-color-action-primary); color: var(--ts-color-action-primary-text); border-radius: var(--ts-radius-md); }',
      ),
      block,
    )
    assert.ok(
      block.includes('@media (max-width: 640px) {\n  .card { background-color: var(--ts-color-bg-surface); border-radius: var(--ts-radius-md); }\n}'),
      block,
    )

    // 半透明颜色映射为 color-mix，保留透明叠层效果
    assert.ok(
      block.includes('.muted { color: color-mix(in srgb, var(--ts-color-text-primary) 50%, transparent); }'),
      block,
    )
    // 渐变背景：逐层映射颜色停止点，保留方向
    assert.ok(
      block.includes('.grad { background: linear-gradient(90deg, var(--ts-color-bg-surface), var(--ts-color-bg-inverse)); }'),
      block,
    )
    assert.ok(!block.includes('.keep'), '已有 var() 不应重复映射')
    // SVG 选择器里的 stroke 颜色也随风格映射
    assert.ok(block.includes('svg path { stroke: var(--ts-color-text-primary); }'), block)
    assert.ok(!block.includes('@keyframes'), '@keyframes 应跳过')

    // 内联样式：属性标记 + !important 覆盖，原 style 值保留
    assert.ok(saved.includes('<h1 id="hero" style="color:#222222;font-family:Georgia, serif" data-dsh-tm="1">'), saved)
    assert.ok(
      block.includes('[data-dsh-tm="1"] { color: var(--ts-color-text-primary) !important; font-family: var(--ts-font-display) !important; }'),
      block,
    )
    // 统计：半透明/渐变/SVG 均已映射，没有任何跳过
    assert.match(block, /data-skipped="0"/)
    assert.match(block, /data-mapped="20"/)

    // 重复切换：幂等，且不叠加标记
    const again = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    assert.ok(!again.isError, again.content)
    const savedAgain = pageFile(cwd)
    assert.equal(savedAgain, saved, '同一风格重复切换应逐字节一致')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：切换不同风格重算覆盖块，切自由发挥可回退', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-switch-'))
  try {
    await tools.dsh_html_upsert_page.execute({ input: { html: HARDCODED_PAGE, title: 'Mapping' }, cwd })
    await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })

    const claude = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'claude' }, cwd })
    assert.ok(!claude.isError, claude.content)
    const saved = pageFile(cwd)
    assert.equal(count(saved, '<style id="dsh-theme-map"'), 1, '切风格应替换而非叠加覆盖块')
    assert.equal(count(saved, ' data-dsh-tm="'), 1)
    const block = mapBlock(saved)
    assert.match(block, /data-style="claude"/)
    assert.ok(block.includes('body { background: var(--ts-color-bg-canvas);'), '映射仍指向语义变量')
    // 切换风格不应改写页面自己的硬编码 CSS
    assert.ok(saved.includes('body { background: #ffffff; color: #1f2430; font-family: Arial, sans-serif; }'))

    // 自由发挥：移除覆盖块与内联标记，保留注入块（既有语义不变）
    const free = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'free' }, cwd })
    assert.ok(!free.isError, free.content)
    const freed = pageFile(cwd)
    assert.equal(freed.includes('dsh-theme-map'), false, '自由发挥应移除主题映射')
    assert.equal(freed.includes('data-dsh-tm'), false, '自由发挥应移除内联标记')
    assert.equal(freed.includes('id="tianshu-tokens"'), true, '自由发挥保留已注入的样式块')
    assert.ok(freed.includes('<h1 id="hero" style="color:#222222;font-family:Georgia, serif">'), '内联 style 应恢复原样')
    assert.ok(freed.includes('body { background: #ffffff; color: #1f2430;'), '原 CSS 保持不变')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：token 化页面不生成覆盖块；锁定风格时新写的硬编码页面自动映射', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-upsert-'))
  try {
    await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    const tokenPage = '<style>.x{color:var(--ts-color-text-primary);background:var(--ts-color-bg-canvas)}</style><div class="x">hi</div>'
    const tokenAdded = await tools.dsh_html_upsert_page.execute({ input: { id: 'tokenized', title: 'Token', html: tokenPage }, cwd })
    assert.ok(!tokenAdded.isError, tokenAdded.content)
    const savedToken = pageFile(cwd, 'tokenized')
    assert.equal(savedToken.includes('dsh-theme-map'), false, 'token 化页面无需覆盖块')
    assert.equal(savedToken.includes('自动主题映射'), false)
    assert.equal(count(savedToken, 'tianshu-ds:start'), 1)

    const hardHtml = '<style>.a{color:#222222;background:#ffffff}</style><p class="a">x</p>'
    const hardAdded = await tools.dsh_html_upsert_page.execute({ input: { id: 'fresh', title: 'Hard', html: hardHtml }, cwd })
    assert.ok(!hardAdded.isError, hardAdded.content)
    assert.match(hardAdded.content, /自动主题映射：已把 2 处硬编码皮肤样式/, hardAdded.content)
    const savedHard = pageFile(cwd, 'fresh')
    const block = mapBlock(savedHard)
    assert.match(block, /data-style="apple"/)
    assert.ok(block.includes('.a { color: var(--ts-color-text-primary); background: var(--ts-color-bg-surface); }'), block)
    assert.equal(savedHard.includes('<style>.a{color:#222222;background:#ffffff}</style>'), true, '原样式应保留')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：action=unmap 移除覆盖层但保留风格锁定', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-unmap-'))
  try {
    await tools.dsh_html_upsert_page.execute({ input: { html: HARDCODED_PAGE, title: 'Mapping' }, cwd })
    await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    assert.equal(pageFile(cwd).includes('dsh-theme-map'), true)

    const unmap = await tools.dsh_html_style.execute({ input: { action: 'unmap' }, cwd })
    assert.ok(!unmap.isError, unmap.content)
    assert.match(unmap.content, /已移除自动主题映射（1 个页面/)
    const saved = pageFile(cwd)
    assert.equal(saved.includes('dsh-theme-map'), false)
    assert.equal(saved.includes('data-dsh-tm'), false)
    assert.ok(saved.includes('id="tianshu-tokens"'), 'token 注入块应保留')
    assert.equal(projectFile(cwd).design?.styleId, 'apple', '风格锁定应保留')
    assert.ok(saved.includes('body { background: #ffffff; color: #1f2430;'), '原 CSS 保持原样')

    const again = await tools.dsh_html_style.execute({ input: { action: 'unmap' }, cwd })
    assert.ok(!again.isError, again.content)
    assert.match(again.content, /当前没有自动主题映射可移除/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：页面自定义变量、渐变、半透明与 SVG 配色', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-rich-'))
  const rich = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  :root { --brand: #3b6ef5; --ink: #1f2430; --accent: rgba(59,110,245,0.16); }
  body { background: #ffffff; color: var(--ink); }
  .btn { background-color: var(--brand); color: #ffffff; }
  .glass { background: rgba(255,255,255,0.8); border-color: var(--brand); }
  .mesh { background-image: radial-gradient(circle at 20% 20%, rgba(255,255,255,0.8), #764ba2 70%); }
  .photo { background: url("./x.png") no-repeat #ffffff; }
  svg path { stroke: #333333; }
</style>
</head>
<body>
  <button class="btn">Go</button>
  <svg viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="#3b6ef5" stroke="#777"></path><stop stop-color="#ffffff"></stop></svg>
</body>
</html>`
  try {
    await tools.dsh_html_upsert_page.execute({ input: { html: rich, title: 'Rich' }, cwd })
    const set = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    assert.ok(!set.isError, set.content)
    const saved = pageFile(cwd)
    const block = mapBlock(saved)
    // 页面自定义变量：按主要使用场景映射（--brand 用于背景/边框 → action-primary；--ink 用于文字 → text-primary）
    assert.match(block, /:root \{ --brand: var\(--ts-color-action-primary\); --ink: var\(--ts-color-text-primary\); --accent: color-mix\(in srgb, var\(--ts-color-action-primary\) 16%, transparent\); \}/, block)
    // 变量被映射后，引用它的规则保持 var(--brand) 原样也能随风格变化
    assert.ok(saved.includes('.btn { background-color: var(--brand); color: #ffffff; }'), '原 CSS 保持原样')
    // 半透明背景 → color-mix
    assert.ok(block.includes('.glass { background: color-mix(in srgb, var(--ts-color-bg-surface) 80%, transparent); }'), block)
    // 径向渐变内颜色停止点（含半透明）映射，方向与位置保留
    assert.match(block, /\.mesh \{ background-image: radial-gradient\(circle at 20% 20%, color-mix\(in srgb, var\(--ts-color-bg-surface\) 80%, transparent\), var\(--ts-color-action-primary\) 70%\); \}/, block)
    // 图片背景 url() 不映射并计入跳过
    assert.ok(!block.includes('.photo'), 'url() 背景应跳过')
    assert.match(block, /data-skipped="1"/)
    // SVG 呈现属性 fill / stroke / stop-color 加标记并覆盖
    assert.ok(saved.includes('fill="#3b6ef5" stroke="#777" data-dsh-tm="1"'), saved)
    assert.ok(saved.includes('stop-color="#ffffff" data-dsh-tm="2"'), saved)
    assert.match(block, /\[data-dsh-tm="1"\] \{ fill: var\(--ts-color-text-link\) !important; stroke: var\(--ts-color-text-secondary\) !important; \}/, block)
    assert.match(block, /\[data-dsh-tm="2"\] \{ stop-color: var\(--ts-color-bg-surface\) !important; \}/, block)
    // unmap 能完整还原（包括 SVG 标记）
    await tools.dsh_html_style.execute({ input: { action: 'unmap' }, cwd })
    const restored = pageFile(cwd)
    assert.equal(restored.includes('dsh-theme-map'), false)
    assert.equal(restored.includes('data-dsh-tm'), false)
    assert.ok(restored.includes('fill="#3b6ef5" stroke="#777"></path>'), 'SVG 属性应恢复原样无标记')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：action=unmap 可按页移除，其它页面保持不变', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-unmap-page-'))
  try {
    const hard = '<style>.a{color:#222222;background:#ffffff}</style><p class="a">x</p>'
    await tools.dsh_html_upsert_page.execute({ input: { html: hard, title: 'One' }, cwd })
    await tools.dsh_html_upsert_page.execute({ input: { id: 'two', html: hard, title: 'Two' }, cwd })
    await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
    assert.ok(pageFile(cwd, 'index').includes('dsh-theme-map'))
    assert.ok(pageFile(cwd, 'two').includes('dsh-theme-map'))

    const onePage = await tools.dsh_html_style.execute({ input: { action: 'unmap', page_id: 'two' }, cwd })
    assert.ok(!onePage.isError, onePage.content)
    assert.match(onePage.content, /已移除页面「two」的覆盖层/)
    assert.equal(pageFile(cwd, 'two').includes('dsh-theme-map'), false, '目标页映射应移除')
    assert.ok(pageFile(cwd, 'index').includes('dsh-theme-map'), '其它页映射应保留')
    assert.equal(projectFile(cwd).design?.styleId, 'apple', '风格锁定保留')

    const state = await tools.dsh_html_get_state.execute({ input: {}, cwd })
    assert.match(state.content, /涉及 One\(\d+\)/, state.content)
    assert.doesNotMatch(state.content, /Two\(/, state.content)

    const again = await tools.dsh_html_style.execute({ input: { action: 'unmap', page_id: 'two' }, cwd })
    assert.match(again.content, /当前没有页面「two」的自动主题映射可移除/)
    const missing = await tools.dsh_html_style.execute({ input: { action: 'unmap', page_id: 'nope' }, cwd })
    assert.equal(missing.isError, true)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('主题映射：get_state 与 style get 能读到当前映射状态与回退结果', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-tm-state-'))
  try {
    await tools.dsh_html_upsert_page.execute({ input: { html: HARDCODED_PAGE, title: 'Mapping' }, cwd })
    await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })

    const state = await tools.dsh_html_get_state.execute({ input: {}, cwd })
    assert.ok(!state.isError, state.content)
    assert.match(state.content, /主题映射：已把 \d+ 处硬编码皮肤样式/, state.content)
    assert.match(state.content, /跳过 0 处/, state.content)
    assert.match(state.content, /Mapping\(\d+\)/, state.content)

    const info = await tools.dsh_html_style.execute({ input: { action: 'get', style_id: 'apple' }, cwd })
    assert.ok(!info.isError, info.content)
    assert.match(info.content, /主题映射：已把 \d+ 处硬编码皮肤样式/, info.content)

    // 非当前风格不应把项目映射状态混进该风格的说明
    const other = await tools.dsh_html_style.execute({ input: { action: 'get', style_id: 'claude' }, cwd })
    assert.ok(!other.isError, other.content)
    assert.doesNotMatch(other.content, /主题映射：已把/, other.content)

    const unmap = await tools.dsh_html_style.execute({ input: { action: 'unmap' }, cwd })
    assert.ok(!unmap.isError, unmap.content)
    const after = await tools.dsh_html_get_state.execute({ input: {}, cwd })
    assert.match(after.content, /主题映射：当前没有覆盖层/, after.content)
    const infoAfter = await tools.dsh_html_style.execute({ input: { action: 'get', style_id: 'apple' }, cwd })
    assert.match(infoAfter.content, /主题映射：当前没有覆盖层/, infoAfter.content)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
