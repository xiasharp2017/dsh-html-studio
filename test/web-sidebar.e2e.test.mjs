/**
 * 工作台侧栏升级（宽度可拖动 + 页面名称可修改）真实浏览器验收。
 *
 * 起真实本地服务，打开带 fragment 凭证的画布地址，验证：
 *   - 拖动右缘把手改变侧栏宽度并同步预览区偏移，宽度写入 localStorage；
 *   - 悬停重命名按钮或双击标题进入内联编辑，提交后项目 title 更新而物理 htmlPath 不变。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'
import { resolveTestBrowser } from './helpers/browser.mjs'

const browserPath = resolveTestBrowser()
const root = resolve(import.meta.dirname, '..')
const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)

test('工作台侧栏：拖动宽度与页面内联重命名', { skip: !browserPath && '未找到浏览器' }, async () => {
  assert.ok(browserPath, '正式验收必须提供浏览器')
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-sidebar-'))
  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: true,
    args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
  })
  const errors = []
  try {
    const open = await tools.dsh_html_open.execute({ input: { port: 0 }, cwd })
    assert.ok(!open.isError, open.content)
    const url = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)?.[0]
    assert.ok(url, `未返回合法 URL: ${open.content}`)
    const add = await tools.dsh_html_upsert_page.execute({ input: { id: 'landing', html: '<h1>Hi</h1>', title: '首页' }, cwd })
    assert.ok(!add.isError, add.content)

    const page = await browser.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewport({ width: 1200, height: 820 })
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.sidebar__resizer')

    // 1) 拖动右缘把手：232 -> 约 320，预览区 left 同步，localStorage 持久化。
    const box = await page.$eval('.sidebar__resizer', (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await page.mouse.move(box.x, box.y)
    await page.mouse.down()
    await page.mouse.move(box.x + 88, box.y, { steps: 8 })
    await page.mouse.move(box.x + 88, box.y + 1)
    await page.waitForFunction(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width) === 320)
    await page.mouse.up()
    const width = await page.$eval('.sidebar', (el) => Math.round(el.getBoundingClientRect().width))
    assert.equal(width, 320)
    assert.equal(await page.$eval('.single-page', (el) => Math.round(el.getBoundingClientRect().left)), width)
    assert.equal(await page.evaluate(() => localStorage.getItem('dsh-html-studio:sidebar-width')), String(width))

    // 2) 双击标题（React 事件）与悬停重命名按钮都能进入内联编辑；回车提交后 title 更新且 htmlPath 不变。
    await page.evaluate(() => {
      document.querySelector('.sidebar__item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    await page.waitForSelector('.sidebar__rename-input')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.sidebar__rename-input'))
    await page.click('.sidebar__rename')
    await page.waitForSelector('.sidebar__rename-input')
    await page.$eval('.sidebar__rename-input', (el) => { el.value = '' })
    await page.type('.sidebar__rename-input', '产品首页')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.sidebar__title')?.textContent === '产品首页')
    const project = await (await fetch(`${new URL(url).origin}/api/project?ws=${encodeURIComponent(new URL(url).searchParams.get('ws'))}`, {
      headers: { Authorization: `Bearer ${decodeURIComponent(url.split('#')[1])}` },
    })).json()
    const node = project.nodes.find((n) => n.id === 'landing')
    assert.equal(node.title, '产品首页')
    assert.equal(node.htmlPath.replace(/\\/g, '/'), '.dsh-html-studio/pages/landing.html')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    rmSync(cwd, { recursive: true, force: true })
  }
})
