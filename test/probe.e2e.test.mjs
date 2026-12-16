/**
 * 端到端：真实浏览器验证 iframe 探针的两层选择。
 *
 * 链路：iframe 内点击 → 探针 → postMessage → 工作台前端 ProbeBridge → POST /api/selection
 *      → selection.json。
 *
 * 普通本机无浏览器可跳过；CI / 正式验收缺少浏览器必须失败。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'
import { resolveTestBrowser } from './helpers/browser.mjs'

const root = resolve(import.meta.dirname, '..')
const browserPath = resolveTestBrowser()

test('探针 e2e：两层选择', { skip: !browserPath && '未找到浏览器' }, async () => {
  const { tools } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const puppeteer = (await import('puppeteer-core')).default
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-e2e-'))
  let browser
  try {
    const open = await tools.dsh_html_open.execute({ input: { port: 0 }, cwd })
    const url = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)[0]
    const token = new URL(url).searchParams.get('ws')

    const pageHtml =
      '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
      '<div id="a" style="padding:20px"><button id="b">OK</button></div></body></html>'
    const add = await tools.dsh_html_upsert_page.execute({ input: { html: pageHtml, title: 'E2E' }, cwd })
    assert.ok(!add.isError, add.content)
    const id = add.content.match(/id=([\w-]+)/)[1]

    browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    })
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 800 })
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForSelector('.single-page__iframe', { timeout: 15000 })

    const frameEl = await page.$('.single-page__iframe')
    const frame = await frameEl.contentFrame()
    assert.ok(frame, '应能取得 iframe frame')
    await frame.waitForSelector('#b', { timeout: 10000 })

    async function readSelection() {
      const res = await fetch(`http://127.0.0.1:${new URL(url).port}/api/selection?ws=${token}`)
      return (await res.json()).selection
    }

    // 在 button 中心派发带指定修饰键的点击（真实浏览器 + 真实 elementFromPoint + 真实 postMessage）
    async function clickButtonWith(ctrlKey) {
      await frame.evaluate((ctrl) => {
        const el = document.querySelector('#b')
        const r = el.getBoundingClientRect()
        el.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            ctrlKey: ctrl,
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
          }),
        )
      }, ctrlKey)
      await new Promise((r) => setTimeout(r, 400))
    }

    // 1) 无修饰键点击 button：应选中「scope(body) 的直接子」= div#a
    await clickButtonWith(false)
    let sel = await readSelection()
    assert.ok(sel, '点击后应有选中')
    assert.equal(sel.kind, 'element')
    assert.match(sel.element.xpath, /div\[1\]$/, `无修饰键应选中 div，实际 ${sel.element.xpath}`)
    assert.equal(sel.element.tagName, 'div')

    // 2) Ctrl+点击 button：应选中最深元素 = button#b
    await clickButtonWith(true)
    sel = await readSelection()
    assert.ok(sel, 'Ctrl 点击后应有选中')
    assert.match(sel.element.xpath, /button\[1\]$/, `Ctrl 点击应选中 button，实际 ${sel.element.xpath}`)
    assert.equal(sel.element.tagName, 'button')

    // 3) 选中后面板出现，页面上没有任何编辑入口（只保留批注）
    await clickButtonWith(true) // 选中 button#b，面板显示
    await page.waitForSelector('.selection-panel', { timeout: 5000 })
    assert.equal(await page.$('.selection-panel input'), null, '面板不应有样式输入框')
    assert.ok(await page.$('.selection-panel__note-input'), '面板应有批注输入框')
    const saved = readFileSync(join(cwd, '.dsh-html-studio', 'pages', `${id}.html`), 'utf8')
    assert.doesNotMatch(saved, /color: rgb\(1, 2, 3\)/, '选中不应改动页面文件')
    assert.doesNotMatch(saved, /data-tianshu-probe/, '页面文件不应含探针')
    assert.doesNotMatch(saved, /__tianshu_probe__/, '页面文件不应含探针运行时')
    assert.doesNotMatch(saved, /data-tianshu-(hover|selected)/, '页面文件不应含高亮标记')

    console.log('OK 探针 e2e: 两层选择（div / button）+ 面板只读（无编辑入口）')
  } finally {
    if (browser) await browser.close().catch(() => {})
    rmSync(cwd, { recursive: true, force: true })
  }
})
