/**
 * 本地服务测试：起服务 → GET /、/api/project → add 页 → 断言节点出现 → GET /page/:id。
 * 用 port:0 避免与真实端口冲突。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadBundle, rawFetch, testCredential } from './helpers/dsh.mjs'

const root = resolve(import.meta.dirname, '..')
const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)

const cwd = mkdtempSync(join(tmpdir(), 'tsc-srv-'))
try {
  const open = await tools.dsh_html_open.execute({ input: { port: 0 }, cwd })
  assert.ok(!open.isError, open.content)
  const m = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)
  assert.ok(m, `未返回合法 URL: ${open.content}`)
  const parsed = new URL(m[0])
  const token = parsed.searchParams.get('ws')
  const base = parsed.origin
  const ws = encodeURIComponent(token)

  // healthz
  assert.equal((await fetch(`${base}/healthz`)).status, 200)

  // 首页（画布 SPA）
  const home = await fetch(`${base}/?ws=${ws}`)
  assert.equal(home.status, 200)
  assert.match(await home.text(), /canvas\.js/)

  // 静态资源白名单
  assert.equal((await fetch(`${base}/assets/canvas.js`)).status, 200)
  assert.equal((await fetch(`${base}/assets/canvas.css`)).status, 200)
  assert.equal((await fetch(`${base}/assets/../index.html`)).status, 404)
  assert.equal((await fetch(`${base}/assets/secret.txt`)).status, 404)

  // 项目（空）
  const apiProject = `${base}/api/project?ws=${ws}`
  const before = await (await fetch(apiProject)).json()
  assert.equal(before.nodes.length, 0)
  assert.equal(before.navLinks, undefined, '单页工作台不再返回派生跳转连线')
  assert.deepEqual(before.themeMap, { mapped: 0, skipped: 0, pages: [] }, '空项目的主题映射汇总应为零')

  // 添加一页
  const add = await tools.dsh_html_upsert_page.execute({ input: { html: '<h1>P</h1>', title: 'P' }, cwd })
  assert.ok(!add.isError, add.content)

  // 项目里出现该节点
  const after = await (await fetch(apiProject)).json()
  assert.equal(after.nodes.length, 1)
  const id = after.nodes[0].id
  assert.equal(id, 'index', '不传 id 时默认写入固定页面 index')

  // 原型页可访问，且带沙箱 CSP + 注入探针
  const pageRes = await fetch(`${base}/page/${id}?ws=${ws}`)
  assert.equal(pageRes.status, 200)
  assert.match(pageRes.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  const pageHtml = await pageRes.text()
  assert.match(pageHtml, /<h1>P<\/h1>/)
  assert.match(pageHtml, /data-tianshu-probe/, '原型页应注入探针')

  // 缺失页面/脚本相对跳转丢掉 ws 时：返回不含工作区信息的友好 404 HTML。
  const scopeRootForMissing = parsed.pathname.replace(/\/$/, '')
  for (const [label, missingUrl] of [
    ['with-ws', `${base}${scopeRootForMissing}/page/no-such-page?ws=${ws}`],
    ['without-ws', `${base}${scopeRootForMissing}/page/no-such-page`],
  ]) {
    const missingRes = await fetch(missingUrl)
    assert.equal(missingRes.status, 404, `${label} 缺失页应 404`)
    assert.match(missingRes.headers.get('content-type') ?? '', /text\/html/)
    assert.match(missingRes.headers.get('content-security-policy') ?? '', /script-src 'unsafe-inline'/)
    const missingBody = await missingRes.text()
    assert.match(missingBody, /data-dsh-html-studio-missing-page/, `${label} 应是友好 404 页`)
    assert.match(missingBody, /__vd_page_missing/, `${label} 应通知父画布恢复`)
    assert.doesNotMatch(missingBody, new RegExp(token), `${label} 正文不得泄露凭证`)
    assert.doesNotMatch(missingBody, /unknown workspace/, `${label} 不应显示内部错误`)
  }

  // Issue #7 修的是链接拦截，不能用放宽 workspace 鉴权掩盖 iframe 导航错误。
  // rawFetch 绕过测试宿主自动注入的 Bearer，覆盖编辑态和预览态的真实拒绝路径。
  const scopeRoot = parsed.pathname.replace(/\/$/, '')
  const wrongScope = parsed.pathname.split('/')[2] === '0'.repeat(32) ? '1'.repeat(32) : '0'.repeat(32)
  for (const mode of ['', '&preview=1']) {
    const scopedPage = `${base}${scopeRoot}/page/${id}?ws=${ws}${mode}`
    assert.equal((await rawFetch(scopedPage)).status, 404, '无凭证不得读取原型')
    assert.equal((await rawFetch(scopedPage, {
      headers: { Authorization: `Bearer ${'0'.repeat(64)}` },
    })).status, 404, '错误凭证不得读取原型')
    assert.equal((await rawFetch(`${base}/w/${wrongScope}/page/${id}?ws=${ws}${mode}`, {
      headers: { Authorization: `Bearer ${testCredential(token)}` },
    })).status, 404, '有效凭证也不得跨 scope 访问')
    const authorized = await rawFetch(scopedPage, {
      headers: { Authorization: `Bearer ${testCredential(token)}` },
    })
    assert.equal(authorized.status, 200, '正确 scope 与凭证应可读取原型')
    assert.match(authorized.headers.get('content-security-policy') ?? '', /form-action 'none'/)
  }

  // 选中：写 → 读
  const selRes = await fetch(`${base}/api/selection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' },
    body: JSON.stringify({
      ws: token,
      pageId: id,
      kind: 'element',
      payload: { xpath: '/html[1]/body[1]/h1[1]', tagName: 'h1', textContent: 'P', computedStyles: { color: 'red' } },
    }),
  })
  assert.equal(selRes.status, 200)
  const gotSel = await (await fetch(`${base}/api/selection?ws=${ws}`)).json()
  assert.equal(gotSel.selection.pageId, id)
  assert.equal(gotSel.selection.kind, 'element')
  assert.equal(gotSel.selection.element.xpath, '/html[1]/body[1]/h1[1]')

  // 选中缺头 → 403
  const selNoHeader = await fetch(`${base}/api/selection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ws: token, pageId: id, kind: 'page' }),
  })
  assert.equal(selNoHeader.status, 403)

  // 未知 token 拒绝
  assert.equal((await fetch(`${base}/api/project?ws=deadbeefdeadbeef`)).status, 404)

  // 变更路由缺自定义头 → 403；带自定义头写批注 → 200
  const noHeader = await fetch(`${base}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ws: token, op: 'add', pageId: id, xpath: '/html[1]/body[1]/h1[1]', tagName: 'h1', note: 'x' }),
  })
  assert.equal(noHeader.status, 403)

  const okHeader = await fetch(`${base}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' },
    body: JSON.stringify({ ws: token, op: 'add', pageId: id, xpath: '/html[1]/body[1]/h1[1]', tagName: 'h1', note: 'x' }),
  })
  assert.equal(okHeader.status, 200)

  // 已移除的画布路由不再存在（带合法头 → 404）
  for (const gone of ['/api/viewport', '/api/nodes', '/api/edges', '/api/export']) {
    const res = await fetch(`${base}${gone}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' },
      body: JSON.stringify({ ws: token }),
    })
    assert.equal(res.status, 404, `${gone} 应已移除`)
  }

  // 导出当前 HTML：原始页面、不注入探针；无凭证拒绝
  const exportRes = await fetch(`${base}/api/page-html?ws=${ws}&id=${id}`)
  assert.equal(exportRes.status, 200)
  const exported = await exportRes.text()
  assert.match(exported, /<h1>P<\/h1>/)
  assert.doesNotMatch(exported, /data-tianshu-probe/, '导出 HTML 不应注入探针')
  assert.equal((await fetch(`${base}/api/page-html?id=${id}`)).status, 404)
  assert.equal((await rawFetch(`${base}/api/page-html?ws=${ws}&id=${id}`)).status, 404, '导出也需要凭证')

  // 多页：显式 id 新建第二页，列表可见，可单独导出 HTML
  const second = await tools.dsh_html_upsert_page.execute({ input: { id: 'second', title: '第二页', html: '<h1>SECOND</h1>' }, cwd })
  assert.ok(!second.isError, second.content)
  let multiProject = await (await fetch(apiProject)).json()
  assert.deepEqual(multiProject.nodes.map((n) => n.id).sort(), ['index', 'second'], '应同时保留 index 与 second 两页')
  assert.match(await (await fetch(`${base}/api/page-html?ws=${ws}&id=second`)).text(), /<h1>SECOND<\/h1>/)
  const secondComment = await fetch(`${base}/api/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' },
    body: JSON.stringify({ ws: token, op: 'add', pageId: 'second', xpath: '/html[1]/body[1]/h1[1]', tagName: 'h1', note: 'second note' }),
  })
  assert.equal(secondComment.status, 200)

  // 删除页面：缺头 403、缺 id 400、不存在 404；成功时连带清理批注与页面 HTML
  assert.equal((await fetch(`${base}/api/page-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: token, id: 'second' }),
  })).status, 403)
  assert.equal((await fetch(`${base}/api/page-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }, body: JSON.stringify({ ws: token }),
  })).status, 400)
  assert.equal((await fetch(`${base}/api/page-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }, body: JSON.stringify({ ws: token, id: 'no-such-page' }),
  })).status, 404)
  const deleted = await fetch(`${base}/api/page-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }, body: JSON.stringify({ ws: token, id: 'second' }),
  })
  assert.equal(deleted.status, 200)
  assert.equal((await deleted.json()).remaining, 1)
  multiProject = await (await fetch(apiProject)).json()
  assert.deepEqual(multiProject.nodes.map((n) => n.id), ['index'])
  assert.equal((multiProject.comments ?? []).some((c) => c.pageId === 'second'), false, '删除页面应连带清理它的批注')
  assert.equal((await fetch(`${base}/api/page-html?ws=${ws}&id=second`)).status, 404, '删除后页面 HTML 不可再读取')

  // 设计风格：缺头 403、未知风格 400、切换成功、自由发挥解除锁定且保留旧样式块
  const styleUrl = `${base}/api/design-style`
  const styleHeaders = { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }
  assert.equal((await fetch(styleUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })).status, 403)
  const badStyle = await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'no-such-style' }),
  })
  assert.equal(badStyle.status, 400)
  assert.match((await badStyle.json()).error, /未知的设计风格/)
  assert.equal((await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 123 }),
  })).status, 400)
  const setStyle = await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })
  assert.equal(setStyle.status, 200)
  const setStyleBody = await setStyle.json()
  assert.equal(setStyleBody.styleId, 'claude')
  assert.ok(setStyleBody.name)
  assert.deepEqual(
    setStyleBody.pageUsage,
    [{ id: 'index', title: 'P', tokenized: false }],
    '硬编码页面应标记为未引用设计变量',
  )
  const tokenPage = await tools.dsh_html_upsert_page.execute({
    input: { id: 'tokenpage', title: 'Token 页', html: '<p style="color:var(--ts-color-text-primary)">正文</p>' },
    cwd,
  })
  assert.ok(!tokenPage.isError, tokenPage.content)
  const reStyle = await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'google' }),
  })
  assert.equal(reStyle.status, 200)
  const reStyleBody = await reStyle.json()
  assert.deepEqual(
    reStyleBody.pageUsage.map((p) => ({ id: p.id, title: p.title, tokenized: p.tokenized })),
    [
      { id: 'index', title: 'P', tokenized: false },
      { id: 'tokenpage', title: 'Token 页', tokenized: true },
    ],
    '引用 var(--ts-*) 的页面应标记为已使用设计变量',
  )
  await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })
  assert.equal((await (await fetch(apiProject)).json()).design.styleId, 'claude')
  assert.match(await (await fetch(`${base}/api/page-html?ws=${ws}&id=index`)).text(), /--ts-color-/, '锁定风格后页面应注入设计 token')
  const freeStyle = await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: null }),
  })
  assert.equal(freeStyle.status, 200)
  assert.equal((await freeStyle.json()).styleId, null)
  assert.equal((await (await fetch(apiProject)).json()).design, undefined, '自由发挥应解除项目风格锁定')
  assert.match(await (await fetch(`${base}/api/page-html?ws=${ws}&id=index`)).text(), /--ts-color-/, '解除锁定不应剥离已有样式块')

  // 主题映射层：硬编码页面切换风格后生成覆盖块；/api/theme-map 可移除/重建
  const themePage = await tools.dsh_html_upsert_page.execute({
    input: {
      id: 'theme',
      title: '主题页',
      html: '<style>p { color: #222222; background: #ffffff; }</style><p style="color:#333333">主题</p>',
    },
    cwd,
  })
  assert.ok(!themePage.isError, themePage.content)
  const themeSet = await fetch(styleUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'apple' }),
  })
  assert.equal(themeSet.status, 200)
  const themeSetBody = await themeSet.json()
  assert.equal(themeSetBody.themeMap.mapped, 3, '2 条样式声明 + 1 条内联声明应被映射')
  assert.equal(themeSetBody.themeMap.skipped, 0)
  assert.equal(themeSetBody.themeMap.pages.find((p) => p.id === 'theme')?.applied, true)
  let themeHtml = await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text()
  assert.match(themeHtml, /<style id="dsh-theme-map"[^>]*data-style="apple"/)
  assert.match(themeHtml, /p \{ color: var\(--ts-color-text-primary\); background: var\(--ts-color-bg-surface\); \}/)
  assert.match(themeHtml, /data-dsh-tm="1"/)
  const mappedProject = await (await fetch(apiProject)).json()
  assert.equal(mappedProject.themeMap.mapped, 3, 'GET /api/project 应汇总映射数量')
  assert.equal(mappedProject.themeMap.skipped, 0)
  const mappedPage = mappedProject.themeMap.pages.find((p) => p.id === 'theme')
  assert.deepEqual(
    { mapped: mappedPage?.mapped, skipped: mappedPage?.skipped, applied: mappedPage?.applied },
    { mapped: 3, skipped: 0, applied: true },
    'GET /api/project 应给出每页映射状态',
  )

  const themeMapUrl = `${base}/api/theme-map`
  assert.equal((await fetch(themeMapUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: token, action: 'remove' }),
  })).status, 403)
  assert.equal((await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'bogus' }),
  })).status, 400)
  const removedMap = await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'remove' }),
  })
  assert.equal(removedMap.status, 200)
  assert.ok((await removedMap.json()).pagesUpdated >= 1)
  themeHtml = await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text()
  assert.doesNotMatch(themeHtml, /dsh-theme-map/)
  assert.doesNotMatch(themeHtml, /data-dsh-tm/)
  assert.match(themeHtml, /id="tianshu-tokens"/, '移除映射应保留 token 块')
  const clearedProject = await (await fetch(apiProject)).json()
  assert.equal(clearedProject.themeMap.mapped, 0, '移除映射后 GET /api/project 的汇总应归零')
  assert.equal(clearedProject.themeMap.pages.find((p) => p.id === 'theme')?.applied, false)
  const reappliedMap = await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'apply' }),
  })
  assert.equal(reappliedMap.status, 200)
  assert.equal((await reappliedMap.json()).themeMap.mapped, 3)
  const mappedHtml = await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text()
  assert.match(mappedHtml, /dsh-theme-map/)

  // 导出 HTML 可选是否包含覆盖块：map=0 剥离覆盖块与内联标记，默认保留
  assert.doesNotMatch(await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme&map=0`)).text(), /dsh-theme-map|data-dsh-tm/)
  assert.match(await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text(), /dsh-theme-map/)

  // 按页移除 / 恢复映射：只影响指定页面，其它页面保持不变
  const themePage2 = await tools.dsh_html_upsert_page.execute({
    input: { id: 'theme2', title: '主题页2', html: '<style>p { color: #222222; }</style><p style="color:#333333">第二页</p>' },
    cwd,
  })
  assert.ok(!themePage2.isError, themePage2.content)
  const perPageRemove = await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'remove', pageId: 'theme2' }),
  })
  assert.equal(perPageRemove.status, 200)
  const perPageRemoveBody = await perPageRemove.json()
  assert.equal(perPageRemoveBody.pageId, 'theme2')
  assert.equal(perPageRemoveBody.pagesUpdated, 1)
  assert.equal(perPageRemoveBody.themeMap.pages.find((p) => p.id === 'theme')?.applied, true, '其它页映射应保留')
  assert.equal(perPageRemoveBody.themeMap.pages.find((p) => p.id === 'theme2')?.applied, false)
  assert.doesNotMatch(await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme2`)).text(), /dsh-theme-map/)
  assert.match(await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text(), /dsh-theme-map/)
  const perPageApply = await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'apply', pageId: 'theme2' }),
  })
  assert.equal(perPageApply.status, 200)
  const perPageApplyBody = await perPageApply.json()
  assert.equal(perPageApplyBody.themeMap.pages.find((p) => p.id === 'theme2')?.mapped, 2, '单页重新应用应恢复该页映射')
  assert.equal(perPageApplyBody.themeMap.pages.find((p) => p.id === 'theme')?.mapped, 3, '单页应用不应改变其它页')
  assert.equal((await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'remove', pageId: 'no-such-page' }),
  })).status, 400)

  // 一键复制 AI 改写请求：返回当前风格、未 token 化页面与可粘贴的请求文本
  const rewriteRes = await fetch(`${base}/api/tokenize-request?ws=${ws}&page=theme`)
  assert.equal(rewriteRes.status, 200)
  const rewrite = await rewriteRes.json()
  assert.equal(rewrite.styleId, 'apple')
  assert.match(rewrite.text, /当前风格：苹果风（apple）/)
  assert.match(rewrite.text, /页面「主题页」（id=theme）/)
  assert.match(rewrite.text, /dsh_html_style（action=get, style_id=apple）/)
  assert.match(rewrite.text, /dsh_html_check_style/)
  assert.deepEqual(rewrite.pages.map((p) => p.id), ['theme'])
  // 未带凭证访问改写请求被拒绝
  assert.equal((await rawFetch(`${base}/api/tokenize-request?ws=${ws}&page=theme`)).status, 404)

  // 先预览、确认后写入：preview 不修改任何文件，只返回变化摘要
  const beforePreview = await (await fetch(apiProject)).json()
  const beforePreviewHtml = await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text()
  const previewUrl = `${base}/api/design-style-preview`
  assert.equal((await fetch(previewUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })).status, 403)
  const previewRes = await fetch(previewUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })
  assert.equal(previewRes.status, 200)
  const preview = await previewRes.json()
  assert.equal(preview.styleId, 'claude')
  assert.equal(preview.name, 'Claude 风')
  assert.ok(preview.pagesUpdated >= 1)
  assert.ok(preview.themeMap.mapped >= 5, '预览应汇总各页映射数')
  const previewTheme = preview.pages.find((p) => p.id === 'theme')
  assert.equal(previewTheme?.mapped, 3)
  assert.equal(previewTheme?.applied, true)
  assert.equal(previewTheme?.tokenized, false)
  assert.match(previewTheme?.css ?? '', /--ts-|dsh-theme-map|color: var\(--ts-/)
  assert.equal((await (await fetch(apiProject)).json()).design?.styleId, 'apple', '预览不应改变当前风格锁定')
  assert.equal(await (await fetch(`${base}/api/page-html?ws=${ws}&id=theme`)).text(), beforePreviewHtml, '预览不应修改页面文件')
  assert.equal((await fetch(previewUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: 'no-such-style' }),
  })).status, 400)
  assert.equal(beforePreview.design?.styleId, 'apple')

  await fetch(styleUrl, { method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, styleId: null }) })
  const applyWithoutStyle = await fetch(themeMapUrl, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, action: 'apply' }),
  })
  assert.equal(applyWithoutStyle.status, 400)
  assert.match((await applyWithoutStyle.json()).error, /自由发挥/)
  await fetch(`${base}/api/page-delete`, {
    method: 'POST', headers: styleHeaders, body: JSON.stringify({ ws: token, id: 'theme' }),
  })

  // PNG 导出：缺头 403、无凭证 404、未知页 404；有浏览器时返回 PNG 签名，无浏览器时给出明确提示
  const pngUrl = `${base}/api/page-png`
  const pngHeaders = { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' }
  assert.equal((await fetch(pngUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: token, id: 'index' }),
  })).status, 403)
  assert.equal((await rawFetch(pngUrl, {
    method: 'POST', headers: pngHeaders, body: JSON.stringify({ ws: token, id: 'index' }),
  })).status, 404, 'PNG 导出同样需要凭证')
  assert.equal((await fetch(pngUrl, {
    method: 'POST', headers: pngHeaders, body: JSON.stringify({ ws: token, id: 'no-such-page' }),
  })).status, 404)
  const pngRes = await fetch(pngUrl, {
    method: 'POST', headers: pngHeaders, body: JSON.stringify({ ws: token, id: 'index' }),
  })
  if (pngRes.status === 200) {
    assert.equal(pngRes.headers.get('content-type'), 'image/png')
    const bytes = Buffer.from(await pngRes.arrayBuffer())
    assert.ok(bytes.length > 100, 'PNG 截图不应为空')
    assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], '应返回合法 PNG 签名')
  } else {
    assert.equal(pngRes.status, 400, await pngRes.clone().text())
    assert.match((await pngRes.json()).error, /未找到 Chrome\/Edge/)
  }

  // 设计系统目录
  const catalogRes = await fetch(`${base}/api/design-systems`)
  assert.equal(catalogRes.status, 200)
  const catalog = await catalogRes.json()
  assert.deepEqual(catalog.styles.map((s) => s.id), [
    'apple',
    'google',
    'claude',
    'tianshu-original',
    'barbie',
    'nerv',
    'minimalist',
    'tianshu-inkstone',
    'tianshu-vapor',
    'tianshu-saffron',
    'tianshu-aurora',
  ])
  assert.ok(catalog.notice.includes('无隶属'))

  // 旧接口 /api/design 已移除（改用 POST /api/design-style，AI 侧仍走 dsh_html_style 工具）
  const designGone = await fetch(`${base}/api/design`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Html-Studio': '1' },
    body: JSON.stringify({ ws: token, styleId: 'claude' }),
  })
  assert.equal(designGone.status, 404)

  console.log('OK 服务: /、/api/project、/page/:id（含探针）、/api/selection、/api/design-systems、CSRF 头、越界 id 全部通过')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
