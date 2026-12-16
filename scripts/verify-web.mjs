/**
 * 手动端到端验证：用无头浏览器（Edge/Chrome）打开 HTML 工作台，
 * 断言页面列表、切换/删除、可点击风格菜单、底部导出栏都真正可用。
 *
 * 为什么不能只用 `--dump-dom`：工作台页面持有 SSE 长连接，页面永不进入 "idle"，
 * 基于 load 事件的 dump-dom 会挂起。因此用 puppeteer 等具体 selector。
 *
 * 用法：node scripts/verify-web.mjs [浏览器可执行文件路径]
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const { loadBundle } = await import(pathToFileURL(join(root, 'test/helpers/dsh.mjs')).href)
const { tools, api } = await loadBundle(pathToFileURL(join(root, 'dist/index.mjs')).href)

const CHROME_CANDIDATES = [
  process.argv[2],
  process.env.DSH_CANVAS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const puppeteer = (await import('puppeteer-core')).default
const cwd = mkdtempSync(join(tmpdir(), 'tsc-web-'))
let browser
try {
  const open = await tools.dsh_html_open.execute({ input: { port: 0 }, cwd })
  const m = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)
  if (!m) throw new Error('未返回合法 URL: ' + open.content)
  const url = m[0]
  // 先锁定一套风格，验证右上角风格切换器与注入链路
  const styled = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'claude' }, cwd })
  if (styled.isError) throw new Error('锁定设计风格失败: ' + styled.content)

  // 自定义设计系统：创建后应出现在切换器，且注入 :root 与 .dark 两块
  const base = JSON.parse(readFileSync(join(root, 'design-systems/styles/apple/tokens.json'), 'utf8'))
  const tokens = structuredClone(base)
  tokens.modes = { light: true, dark: true }
  const dark = structuredClone(base.color.semantic)
  Object.assign(dark.bg, { canvas: 'neutral.900', surface: 'neutral.900', raised: 'neutral.700', sunken: 'neutral.900', inverse: 'neutral.0' })
  Object.assign(dark.text, { primary: 'neutral.0', secondary: 'neutral.100', muted: 'neutral.300', inverse: 'neutral.900' })
  Object.assign(dark.border, { default: 'neutral.700', strong: 'neutral.500', subtle: 'neutral.900' })
  Object.assign(dark.action, { primary: 'brand.300', primaryText: 'neutral.900', secondary: 'neutral.700', secondaryText: 'neutral.0' })
  tokens.color.semanticDark = dark
  const created = await tools.dsh_html_design_system.execute({
    input: {
      action: 'create',
      id: 'verifybrand',
      name: '验证品牌',
      tagline: 'e2e',
      description: 'e2e',
      tags: ['e2e'],
      swatches: ['#ffffff', '#1d1d1f', '#0071e3', '#8a8275'],
      iconStyle: { strokeWidth: 1.6 },
      tokens,
    },
    cwd,
  })
  if (created.isError) throw new Error('创建自定义设计系统失败: ' + created.content)
  // create 默认会把新风格设为当前风格；先切回 claude，保证后面从菜单点「验证品牌」是一次真实切换。
  const resetStyle = await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'claude' }, cwd })
  if (resetStyle.isError) throw new Error('重置当前风格失败: ' + resetStyle.content)

  const defaultPage = await tools.dsh_html_upsert_page.execute({
    input: { html: '<style>h1 { color: #1f2430; font-family: Georgia, serif; }</style><h1 id="probe">HELLO_WORKBENCH</h1>', title: 'Probe' },
    cwd,
  })
  if (defaultPage.isError) throw new Error('写入默认页面失败: ' + defaultPage.content)
  const secondPage = await tools.dsh_html_upsert_page.execute({
    input: { id: 'second', html: '<h1 id="second">SECOND_PAGE</h1>', title: 'Second' },
    cwd,
  })
  if (secondPage.isError) throw new Error('写入第二页失败: ' + secondPage.content)

  const projectFile = join(cwd, '.dsh-html-studio', 'project.json')
  const readProjectFile = () => JSON.parse(readFileSync(projectFile, 'utf8'))

  const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p))
  if (!executablePath) throw new Error('未找到可用浏览器，请传入路径：node scripts/verify-web.mjs <chrome.exe>')
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  })
  const page = await browser.newPage()
  // 桌面尺寸：选中检查器在右侧栏，验证风格菜单不会与它重叠。
  await page.setViewport({ width: 1280, height: 800 })
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console: ' + msg.text())
  })

  const clickByText = (selector, text) =>
    page.evaluate(
      (sel, needle) => {
        const el = [...document.querySelectorAll(sel)].find((node) => (node.textContent ?? '').includes(needle))
        if (!el) return false
        el.click()
        return true
      },
      selector,
      text,
    )

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
  await page.waitForSelector('.single-page__iframe', { timeout: 15000 })
  await page.waitForSelector('.style-switcher__chip', { timeout: 10000 })
  await page.waitForSelector('.sidebar__row', { timeout: 10000 })

  const initial = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.sidebar__row')]
    return {
      app: !!document.querySelector('.app'),
      sidebarOpen: !!document.querySelector('.sidebar'),
      pageRows: rows.map((r) => r.querySelector('.sidebar__title')?.textContent ?? ''),
      activeRow: document.querySelector('.sidebar__item.is-active .sidebar__title')?.textContent ?? '',
      deleteButtons: document.querySelectorAll('.sidebar__delete').length,
      iframe: !!document.querySelector('.single-page__iframe'),
      iframeSrc: document.querySelector('.single-page__iframe')?.getAttribute('src') ?? null,
      canvasLayer: !!document.querySelector('.react-flow, .page-node, .top-bar'),
      styleChip: document.querySelector('.style-switcher__chip')?.textContent ?? '',
      styleChipInSidebar: !!document.querySelector('.sidebar__foot .style-switcher--sidebar .style-switcher__chip'),
      styleSwatches: document.querySelectorAll('.style-switcher__chip .style-switcher__dot').length,
      lockIcon: !!document.querySelector('.style-switcher__lock'),
      caret: !!document.querySelector('.style-switcher__caret'),
      exportButtons: [...document.querySelectorAll('.studio-bottom-bar .studio-btn')].map((b) => b.textContent ?? ''),
      hasOldExportBtn: !!document.querySelector('.studio-tools__btn'),
    }
  })

  // 选中一个元素让右侧检查器出现，再打开风格菜单：菜单不能与检查器重叠。
  const selectionStatus = await page.evaluate(async () => {
    const secret = location.hash.slice(1)
    const ws = new URLSearchParams(location.search).get('ws')
    const rootPath = location.pathname.replace(/\/$/, '')
    const res = await fetch(`${rootPath}/api/selection`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-DSH-Html-Studio': '1',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({
        ws,
        pageId: 'index',
        kind: 'element',
        payload: { xpath: 'html/body/h1', tagName: 'h1', textContent: 'HELLO_WORKBENCH' },
      }),
    })
    return res.status
  })
  await page.waitForSelector('.selection-panel', { timeout: 5000 })
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__menu', { timeout: 5000 })
  const layout = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }
    }
    const menu = box('.style-switcher__menu')
    const panel = box('.selection-panel')
    const overlap = !!menu && !!panel && menu.left < panel.right && menu.right > panel.left && menu.top < panel.bottom && menu.bottom > panel.top
    const insideMenu = !!menu && !!document.elementFromPoint((menu.left + menu.right) / 2, (menu.top + menu.bottom) / 2)?.closest('.style-switcher__menu')
    return { overlap, insideMenu, menu, panel, backdrop: !!document.querySelector('.style-switcher__backdrop') }
  })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.style-switcher__menu'), { timeout: 5000 })

  // 打开风格菜单：应含「自由发挥」与自定义风格「验证品牌」
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__menu', { timeout: 5000 })
  const menu = await page.evaluate(() => ({
    options: [...document.querySelectorAll('.style-switcher__option')].map((el) => el.textContent ?? ''),
    active: [...document.querySelectorAll('.style-switcher__option.is-active')].map((el) => el.textContent ?? ''),
    hint: document.querySelector('.style-switcher__hint')?.textContent ?? '',
  }))

  // 通过菜单切到自定义风格「验证品牌」：先弹预览确认框（只读），确认后才写入
  if (!(await clickByText('.style-switcher__option', '验证品牌'))) throw new Error('菜单中未找到「验证品牌」')
  await page.waitForSelector('.style-preview', { timeout: 8000 })
  const previewBeforeConfirm = await page.evaluate(() => ({
    title: document.querySelector('.style-preview .confirm-dialog__title')?.textContent ?? '',
    stats: document.querySelector('.style-preview__stats')?.textContent ?? '',
    body: document.querySelector('.style-preview')?.textContent ?? '',
    note: document.querySelector('.style-preview__note')?.textContent ?? '',
  }))
  const styleBeforeConfirm = readProjectFile().design?.styleId
  const htmlBeforeConfirm = readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8')
  await page.click('.style-preview .btn--primary')
  await page.waitForFunction(
    () =>
      (document.querySelector('.style-switcher__chip')?.textContent ?? '').includes('验证品牌') &&
      !document.querySelector('.style-preview'),
    { timeout: 15000 },
  )
  const afterBrand = readProjectFile()
  const brandSwitched = afterBrand.design?.styleId === 'verifybrand'
  const brandSwatches = await page.evaluate(() => document.querySelectorAll('.style-switcher__chip .style-switcher__dot').length)
  // 测试页是硬编码样式：切换风格后由服务端主题映射层自动生成覆盖块，并提示映射数量。
  await page.waitForFunction(
    () => (document.querySelector('.app-toast')?.textContent ?? '').includes('自动映射'),
    { timeout: 8000 },
  )
  const styleToast = await page.evaluate(() => document.querySelector('.app-toast')?.textContent ?? '')
  const brandPageHtml = readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8')

  // 侧栏显示映射状态，可一键移除；菜单可重新应用；刷新后状态从页面数据恢复
  const sidebarMap = await page.evaluate(() => ({
    text: document.querySelector('.sidebar__map')?.textContent ?? '',
    hasButton: !!document.querySelector('.sidebar__map-btn'),
    perPageBadges: document.querySelectorAll('.sidebar__map-badge').length,
  }))

  // 风格菜单里的「复制 AI 改写请求」与改写请求 API
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__rewrite-btn', { timeout: 5000 })
  const rewriteUi = await page.evaluate(() => ({
    btn: document.querySelector('.style-switcher__rewrite-btn')?.textContent ?? '',
    sub: document.querySelector('.style-switcher__rewrite')?.textContent ?? '',
    perPageRemove: document.querySelectorAll('.style-switcher__map-page-btn').length,
  }))
  await page.click('.style-switcher__rewrite-btn')
  await page.waitForFunction(
    () => /已复制 AI 改写请求|复制失败/.test(document.querySelector('.app-toast')?.textContent ?? ''),
    { timeout: 8000 },
  )
  const rewriteToast = await page.evaluate(() => document.querySelector('.app-toast')?.textContent ?? '')
  const tokenizeReq = await page.evaluate(async () => {
    const secret = location.hash.slice(1)
    const ws = new URLSearchParams(location.search).get('ws')
    const rootPath = location.pathname.replace(/\/$/, '')
    const res = await fetch(`${rootPath}/api/tokenize-request?ws=${ws}&page=index`, {
      headers: { Authorization: `Bearer ${secret}` },
    })
    return { status: res.status, body: await res.json() }
  })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.style-switcher__menu'), { timeout: 5000 })

  // 导出 HTML 有映射时弹出选项：含当前风格 / 原始硬编码
  await page.click('.studio-bottom-bar .studio-btn')
  await page.waitForSelector('.export-menu', { timeout: 5000 })
  const exportMenu = await page.evaluate(() => ({
    items: [...document.querySelectorAll('.export-menu [data-export-mode]')].map((el) => el.getAttribute('data-export-mode')),
    text: document.querySelector('.export-menu')?.textContent ?? '',
  }))
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.export-menu'), { timeout: 5000 })

  await page.click('.sidebar__map-btn')
  await page.waitForFunction(
    () =>
      !document.querySelector('.sidebar__map') &&
      (document.querySelector('.app-toast')?.textContent ?? '').includes('已移除主题映射'),
    { timeout: 12000 },
  )
  const afterRemoveMap = {
    toast: await page.evaluate(() => document.querySelector('.app-toast')?.textContent ?? ''),
    html: readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8'),
    styleId: readProjectFile().design?.styleId,
  }
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__map', { timeout: 5000 })
  const mapPanelAfterRemove = await page.evaluate(() => document.querySelector('.style-switcher__map')?.textContent ?? '')
  if (!(await clickByText('.style-switcher__map-btn', '应用映射'))) throw new Error('菜单中未找到「应用映射」')
  await page.waitForFunction(
    () =>
      (document.querySelector('.sidebar__map')?.textContent ?? '').includes('已映射') &&
      (document.querySelector('.app-toast')?.textContent ?? '').includes('已应用主题映射'),
    { timeout: 12000 },
  )
  const afterReapply = {
    toast: await page.evaluate(() => document.querySelector('.app-toast')?.textContent ?? ''),
    html: readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8'),
  }
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 })
  await page.waitForSelector('.sidebar__row', { timeout: 10000 })
  await page.waitForSelector('.style-switcher__chip', { timeout: 10000 })
  await page.waitForFunction(
    () => (document.querySelector('.sidebar__map')?.textContent ?? '').includes('已映射'),
    { timeout: 10000 },
  )
  const mapAfterReload = await page.evaluate(() => document.querySelector('.sidebar__map')?.textContent ?? '')

  // 按页移除映射：菜单中的每页「移除」只恢复该页；再用全局「应用映射」恢复
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__map-page-btn', { timeout: 5000 })
  await page.click('.style-switcher__map-page-btn')
  await page.waitForFunction(
    () =>
      (document.querySelector('.app-toast')?.textContent ?? '').includes('已移除「Probe」的主题映射') &&
      !document.querySelector('.sidebar__map'),
    { timeout: 12000 },
  )
  const perPageRemove = {
    toast: await page.evaluate(() => document.querySelector('.app-toast')?.textContent ?? ''),
    html: readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8'),
    styleId: readProjectFile().design?.styleId,
    menuOpen: await page.evaluate(() => !!document.querySelector('.style-switcher__menu')),
  }
  await page.waitForSelector('.style-switcher__map-btn', { timeout: 5000 })
  if (!(await clickByText('.style-switcher__map-btn', '应用映射'))) throw new Error('菜单中未找到「应用映射」')
  await page.waitForFunction(
    () =>
      (document.querySelector('.sidebar__map')?.textContent ?? '').includes('已映射') &&
      (document.querySelector('.app-toast')?.textContent ?? '').includes('已应用主题映射'),
    { timeout: 12000 },
  )
  const afterPerPageRestore = readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8')

  // 收起侧栏时，紧凑风格按钮上应带映射徽标
  await page.click('.sidebar__collapse')
  await page.waitForFunction(() => !document.querySelector('.sidebar') && !!document.querySelector('.sidebar-reopen'), { timeout: 5000 })
  const collapsedBadge = await page.evaluate(
    () => document.querySelector('.sidebar-tools .style-switcher__map-badge')?.textContent ?? '',
  )
  await page.click('.sidebar-reopen')
  await page.waitForSelector('.sidebar', { timeout: 5000 })

  // 再通过菜单切回「自由发挥」：也要先预览确认
  await page.click('.style-switcher__chip')
  await page.waitForSelector('.style-switcher__menu', { timeout: 5000 })
  if (!(await clickByText('.style-switcher__option', '自由发挥'))) throw new Error('菜单中未找到「自由发挥」')
  await page.waitForSelector('.style-preview', { timeout: 8000 })
  const freePreviewText = await page.evaluate(() => document.querySelector('.style-preview')?.textContent ?? '')
  const styleBeforeFreeConfirm = readProjectFile().design?.styleId
  await page.click('.style-preview .btn--primary')
  await page.waitForFunction(
    () => (document.querySelector('.style-switcher__chip')?.textContent ?? '').trim() === '自由发挥',
    { timeout: 15000 },
  )
  const freeSwitched = readProjectFile().design === undefined
  const freedPageHtml = readFileSync(join(cwd, '.dsh-html-studio', 'pages', 'index.html'), 'utf8')
  const freedSidebarMap = await page.evaluate(() => !!document.querySelector('.sidebar__map'))

  // 点击左侧第二页：右侧 iframe 切到 second
  if (!(await clickByText('.sidebar__item', 'Second'))) throw new Error('侧栏未找到第二页')
  await page.waitForFunction(
    () => (document.querySelector('.single-page__iframe')?.getAttribute('src') ?? '').includes('/page/second'),
    { timeout: 10000 },
  )
  const switched = await page.evaluate(() => ({
    src: document.querySelector('.single-page__iframe')?.getAttribute('src') ?? '',
    activeRow: document.querySelector('.sidebar__item.is-active .sidebar__title')?.textContent ?? '',
  }))

  // 删除第二页：点击悬停删除按钮 → 确认弹窗 → 确认后回退到 index
  if (!(await page.evaluate(() => {
    const row = [...document.querySelectorAll('.sidebar__row')].find((r) => (r.textContent ?? '').includes('Second'))
    const btn = row?.querySelector('.sidebar__delete')
    if (!btn) return false
    btn.click()
    return true
  }))) throw new Error('未找到第二页的删除按钮')
  await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
  const dialogText = await page.evaluate(() => document.querySelector('.confirm-dialog')?.textContent ?? '')
  await page.click('.confirm-dialog .btn--danger')
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.sidebar__row').length === 1 &&
      (document.querySelector('.single-page__iframe')?.getAttribute('src') ?? '').includes('/page/index'),
    { timeout: 15000 },
  )
  const afterDelete = {
    rows: readProjectFile().nodes.length,
    dialogText,
  }

  // 手动收起侧栏：侧栏消失、展开把手出现；再展开恢复
  await page.click('.sidebar__collapse')
  await page.waitForFunction(() => !document.querySelector('.sidebar') && !!document.querySelector('.sidebar-reopen'), { timeout: 5000 })
  const collapsed = await page.evaluate(() => ({
    sidebar: !!document.querySelector('.sidebar'),
    reopen: !!document.querySelector('.sidebar-reopen'),
    compactStyle: !!document.querySelector('.sidebar-tools .style-switcher--collapsed .style-switcher__chip'),
    iframeLeft: document.querySelector('.single-page')?.getBoundingClientRect().left ?? -1,
  }))
  await page.click('.sidebar-tools .style-switcher--collapsed .style-switcher__chip')
  await page.waitForSelector('.style-switcher__menu', { timeout: 5000 })
  const collapsedMenu = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }
    }
    const chip = box('.sidebar-tools .style-switcher__chip')
    const menu = box('.style-switcher__menu')
    return {
      opensBelow: !!chip && !!menu && menu.top >= chip.bottom + 4 && menu.left <= chip.left + 4,
      inViewport: !!menu && menu.right <= window.innerWidth && menu.bottom <= window.innerHeight,
    }
  })
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.style-switcher__menu'), { timeout: 5000 })
  await page.click('.sidebar-reopen')
  await page.waitForSelector('.sidebar', { timeout: 5000 })
  const reopened = !!(await page.$('.sidebar'))

  const checks = {
    'React 已挂载(.app)': initial.app,
    '单页 iframe 已渲染(.single-page__iframe)': initial.iframe,
    '无画布层(.react-flow/.page-node)': !initial.canvasLayer,
    'iframe 指向 /page/index': /\/page\/index(\?|$)/.test(initial.iframeSrc ?? ''),
    '左侧页面列表显示两页': initial.sidebarOpen && initial.pageRows.includes('Probe') && initial.pageRows.includes('Second'),
    '默认高亮首页': initial.activeRow === 'Probe',
    '每页都有删除按钮': initial.deleteButtons === 2,
    '风格 chip 位于左侧页面列表底部': initial.styleChipInSidebar,
    '风格 chip 渲染且非只读锁图标': (initial.styleChip ?? '').length > 0 && !initial.lockIcon && initial.caret,
    '风格 chip 显示色卡': initial.styleSwatches === 4,
    '风格菜单可打开': menu.options.length >= 2,
    '风格菜单不遮挡选中检查器面板': selectionStatus === 200 && !!layout.backdrop && !layout.overlap && layout.insideMenu,
    '菜单包含自由发挥与验证品牌': menu.options.some((t) => t.includes('自由发挥')) && menu.options.some((t) => t.includes('验证品牌')),
    '菜单标出当前风格': menu.active.length === 1,
    '菜单保留 AI 设定提示': menu.hint.includes('AI'),
    '点击切换到验证品牌前先预览且未写盘': previewBeforeConfirm.title.includes('验证品牌') &&
      previewBeforeConfirm.stats.includes('映射') &&
      previewBeforeConfirm.note.includes('确认前不会修改任何文件') &&
      previewBeforeConfirm.body.includes('Probe') &&
      styleBeforeConfirm === 'claude' &&
      !htmlBeforeConfirm.includes('data-style="verifybrand"'),
    '点击切换到验证品牌': brandSwitched && brandSwatches === 4,
    '硬编码页面切风格自动映射并提示': styleToast.includes('自动映射') && styleToast.includes('验证品牌'),
    '主题映射覆盖块写入页面且不破坏原样式': brandPageHtml.includes('<style id="dsh-theme-map"') && brandPageHtml.includes('data-style="verifybrand"') && brandPageHtml.includes('color: #1f2430'),
    '侧栏显示映射状态与移除入口': sidebarMap.text.includes('已映射') && sidebarMap.hasButton && sidebarMap.perPageBadges >= 1,
    '菜单提供按页移除与复制改写请求入口': rewriteUi.btn.includes('复制 AI 改写请求') && rewriteUi.sub.includes('未完全 token 化') && rewriteUi.perPageRemove >= 1,
    '点击复制改写请求给出反馈': /已复制 AI 改写请求|复制失败/.test(rewriteToast),
    '改写请求 API 返回当前风格与页面': tokenizeReq.status === 200 &&
      tokenizeReq.body.styleId === 'verifybrand' &&
      tokenizeReq.body.text.includes('当前风格：验证品牌（verifybrand）') &&
      tokenizeReq.body.text.includes('dsh_html_style（action=get, style_id=verifybrand）'),
    '导出 HTML 有映射时提供含/不含映射选项': exportMenu.items.length === 2 &&
      exportMenu.items.includes('with-map') && exportMenu.items.includes('without-map') &&
      exportMenu.text.includes('不含映射'),
    '点击移除映射后覆盖块消失且保留风格锁定': afterRemoveMap.toast.includes('已移除主题映射') && !afterRemoveMap.html.includes('dsh-theme-map') && afterRemoveMap.styleId === 'verifybrand',
    '菜单可重新应用映射': mapPanelAfterRemove.includes('未应用主题映射') && mapPanelAfterRemove.includes('应用映射') && afterReapply.toast.includes('已应用主题映射') && afterReapply.html.includes('dsh-theme-map'),
    '刷新后恢复映射状态': mapAfterReload.includes('已映射'),
    '按页移除映射只恢复该页且保留锁定': perPageRemove.toast.includes('已移除「Probe」的主题映射') &&
      !perPageRemove.html.includes('dsh-theme-map') &&
      perPageRemove.styleId === 'verifybrand' &&
      perPageRemove.menuOpen,
    '再次应用映射可恢复整页覆盖': afterPerPageRestore.includes('dsh-theme-map'),
    '收起侧栏时紧凑按钮带映射徽标': collapsedBadge.includes('映射'),
    '切回自由发挥也要先预览确认': freePreviewText.includes('切换到「自由发挥」') &&
      freePreviewText.includes('确认后才会写入') &&
      styleBeforeFreeConfirm === 'verifybrand',
    '点击切回自由发挥解除锁定并移除映射': freeSwitched && !freedPageHtml.includes('dsh-theme-map') && freedPageHtml.includes('color: #1f2430') && !freedSidebarMap,
    '点击侧栏切换第二页': switched.src.includes('/page/second') && switched.activeRow === 'Second',
    '删除确认弹窗与删除生效': afterDelete.dialogText.includes('不可撤销') && afterDelete.rows === 1,
    '收起侧栏后预览铺满且保留展开把手': !collapsed.sidebar && collapsed.reopen && collapsed.iframeLeft <= 0.5,
    '侧栏收起后左上角保留紧凑风格按钮并可展开菜单': collapsed.compactStyle && collapsedMenu.opensBelow && collapsedMenu.inViewport,
    '展开把手可恢复侧栏': reopened,
    '底部导出 HTML / PNG 两个按钮': initial.exportButtons.length === 2 && initial.exportButtons.some((t) => t.includes('导出 HTML')) && initial.exportButtons.some((t) => t.includes('导出 PNG')),
    '已无右上角导出按钮(.studio-tools__btn)': !initial.hasOldExportBtn,
    '无 JS 报错': errors.length === 0,
  }
  // 注入产物：页面里应有 :root 与 .dark 两块（自定义风格的浅/深色）
  const pagesDir = join(cwd, '.dsh-html-studio', 'pages')
  const injected = readdirSync(pagesDir).map((f) => readFileSync(join(pagesDir, f), 'utf8')).join('\n')
  checks['注入 :root 块'] = injected.includes(':root {')
  checks['注入 .dark 块'] = injected.includes('.dark {')

  let ok = true
  for (const [k, v] of Object.entries(checks)) {
    console.log((v ? 'PASS' : 'FAIL') + '  ' + k)
    if (!v) ok = false
  }
  if (errors.length) console.log('errors:', errors)
  process.exit(ok ? 0 : 1)
} finally {
  if (browser) await browser.close().catch(() => {})
  await api.dispose()
  rmSync(cwd, { recursive: true, force: true })
}
