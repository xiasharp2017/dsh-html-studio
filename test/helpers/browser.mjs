/** 浏览器 E2E 共用入口：正式验收缺少浏览器必须失败，不能以 skip 假绿。 */
import { existsSync } from 'node:fs'

const BROWSER_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]

export function resolveTestBrowser({ env = process.env, exists = existsSync } = {}) {
  const configured = env.DSH_CANVAS_BROWSER
  if (configured !== undefined) {
    if (typeof configured !== 'string' || !configured.trim() || !exists(configured)) {
      throw new Error('DSH_CANVAS_BROWSER 指定的浏览器路径无效：' + String(configured))
    }
    return configured
  }

  const browser = BROWSER_CANDIDATES.find((candidate) => exists(candidate))
  if (!browser && (env.CI === 'true' || env.DSH_CANVAS_REQUIRE_BROWSER === '1')) {
    throw new Error('正式验收必须提供可用浏览器，请设置 DSH_CANVAS_BROWSER；浏览器 E2E 不允许跳过。')
  }
  return browser
}

/**
 * 启动测试用浏览器：只有「启动期资源竞争」才重试。
 *
 * Windows 上 puppeteer 每次都会在 %TEMP% 建一个 profile；整轮 E2E 刚结束（大量
 * Chromium 进程还在退出、杀软还在扫）时，新建 profile 的 DevToolsActivePort 可能
 * 被独占锁住（EBUSY/EPERM/EACCES），表现为 `Failed to launch the browser process`。
 * 这属于环境抖动而非被测行为，重试即可；浏览器路径错误等确定性失败不重试，
 * 避免把真问题盖成「重试就好了」。
 */
export async function launchTestBrowser(puppeteer, options, attempts = 3) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await puppeteer.launch(options)
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : String(error)
      if (!/EBUSY|EPERM|EACCES|Failed to launch|DevToolsActivePort/.test(message)) throw error
      if (attempt === attempts - 1) break
      await new Promise((done) => setTimeout(done, 500 * (attempt + 1)))
    }
  }
  throw lastError
}
