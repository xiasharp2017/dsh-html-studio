/**
 * 单页 PNG 导出：复用 browser.ts 的沙箱启动链路，直接打开 `/page/<id>` 截图。
 *
 * 不走工作台壳：只渲染页面本身，不包含工作台浮层；也不写本地 exports 目录，
 * 截图 Buffer 直接经 HTTP 返回给前端下载。并发调用串行排队，避免同时拉起多个浏览器。
 */
import { launchBrowser, resolveBrowser } from './browser.js'
import { InvalidInputError } from './ids.js'
import { readProject } from './project.js'
import { ensureServer } from './server.js'

/** 截图串行队列：同一时刻只允许一个无头浏览器。 */
let queue: Promise<unknown> = Promise.resolve()

export function exportPagePng(cwd: string, pageId: string): Promise<Buffer> {
  const run = queue.then(() => exportPagePngOnce(cwd, pageId))
  queue = run.catch(() => {})
  return run
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

async function exportPagePngOnce(cwd: string, pageId: string): Promise<Buffer> {
  const node = readProject(cwd).nodes.find((n) => n.id === pageId)
  if (!node) throw new InvalidInputError(`页面不存在：${pageId}`)

  const exe = resolveBrowser()
  if (!exe) {
    throw new InvalidInputError(
      '未找到 Chrome/Edge，无法导出 PNG。请安装 Chrome/Edge，或用环境变量 DSH_CANVAS_BROWSER 指定浏览器路径。',
    )
  }

  const { url } = await ensureServer(cwd)
  const base = new URL(url)
  const ws = base.searchParams.get('ws') ?? ''
  const secret = base.hash.replace(/^#/, '')
  const pageUrl = new URL(`${base.origin}${base.pathname}page/${encodeURIComponent(pageId)}`)
  pageUrl.searchParams.set('ws', ws)
  if (secret) pageUrl.searchParams.set('secret', secret)

  const width = clamp(node.width, 320, 2560)
  const height = clamp(node.height, 240, 4096)

  const { browser, dispose } = await launchBrowser(exe)
  try {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width, height, deviceScaleFactor: 2 })
      await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 30000 })
      await page.evaluate(async () => {
        const doc = (globalThis as unknown as { document: any }).document
        if (doc.fonts?.ready) await doc.fonts.ready
      })
      await new Promise((r) => setTimeout(r, 300))
      const shot = await page.screenshot({ fullPage: true, type: 'png' })
      return Buffer.from(shot as Uint8Array)
    } finally {
      await page.close().catch(() => {})
    }
  } finally {
    await dispose()
  }
}
