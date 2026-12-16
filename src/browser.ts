/**
 * 无头浏览器启动辅助：供 reference 审计截图 / 视觉回归 / 工具复用。
 *
 * 自己 spawn Chromium、读 DevToolsActivePort 拿调试端点，再用 puppeteer-core 接入；
 * 保留浏览器进程沙箱，沙箱不可用时明确失败，不静默降级为 --no-sandbox。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { Browser } from 'puppeteer-core'
import { join } from 'node:path'
import { warnUser } from './host.js'

const BROWSER_CANDIDATES = [
  process.env.DSH_CANVAS_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((p): p is string => typeof p === 'string' && p.length > 0)

export function resolveBrowser(): string | null {
  return BROWSER_CANDIDATES.find((p) => existsSync(p)) ?? null
}

/**
 * Chromium 启动参数。**保留浏览器进程沙箱**：截图与视觉回归会渲染可能含脚本的原型，
 * 关掉沙箱（`--no-sandbox`）等于让这些脚本拿到当前用户全部权限。
 *
 * 环境确实无法启动沙箱时（Linux 上缺 SUID helper 且内核禁止非特权 user namespace），
 * 由 `launchBrowser` 抛出明确错误并**停止**截图/视觉回归，而不是静默降级为无沙箱。
 * 仅在此类已知受限环境下才通过 `DSH_CANVAS_ALLOW_NO_SANDBOX=1` 显式放开。
 */
const LAUNCH_ARGS = [
  '--remote-debugging-port=0',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--headless=new',
  '--hide-scrollbars',
  '--mute-audio',
  '--disable-background-networking',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-breakpad',
  '--disable-crash-reporter',
]

/** 沙箱相关启动失败的典型 stderr 片段。 */
const SANDBOX_FAILURE_PATTERN = /(?:No usable sandbox|Failed to move to new namespace|SUID sandbox helper|clone\(\)|Operation not permitted|namespace sandbox)/i

/** 是否显式允许在无法启动沙箱时降级（默认否）。 */
function sandboxOptOutAllowed(): boolean {
  return process.env.DSH_CANVAS_ALLOW_NO_SANDBOX === '1'
}

/** 组装本次启动参数；默认保留沙箱。 */
export function launchArgsFor(): string[] {
  return sandboxOptOutAllowed() ? [...LAUNCH_ARGS, '--no-sandbox'] : [...LAUNCH_ARGS]
}

/** 浏览器程序本身无法启动（路径错误、不可执行），重试没有意义。 */
class BrowserSpawnError extends Error {}

/** 沙箱无法启动：必须明确失败，绝不静默降级。 */
class SandboxUnavailableError extends Error {}

/** 等待 DevToolsActivePort 出现并读出 `端口 + ws 路径`（Chromium 成功绑定调试端口后才会写此文件）。 */
async function readDevToolsEndpoint(userDataDir: string, proc: ChildProcess, timeoutMs: number): Promise<string> {
  const portFile = join(userDataDir, 'DevToolsActivePort')
  const deadline = Date.now() + timeoutMs
  let stderr = ''
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  let exitCode: number | null = null
  proc.once('exit', (code) => {
    exitCode = code
  })
  // 启动失败只触发 error、不触发 exit；不监听会变成未捕获异常打垮宿主。
  let spawnError: Error | null = null
  proc.on('error', (err) => {
    spawnError = err
  })
  while (Date.now() < deadline) {
    if (spawnError) throw new BrowserSpawnError(`无法启动浏览器 ${proc.spawnfile}：${(spawnError as Error).message}`)
    // 沙箱启动失败会让 Chromium 立刻退出；识别出来并给出可操作的错误，不做无沙箱重试。
    if (exitCode !== null) {
      if (SANDBOX_FAILURE_PATTERN.test(stderr)) {
        throw new SandboxUnavailableError(
          `Chromium 沙箱无法启动，已停止截图与视觉回归（不会以 --no-sandbox 降级）：${stderr.trim()}`,
        )
      }
      throw new Error(`浏览器进程已退出（exit code ${exitCode}）${stderr ? `：${stderr.trim()}` : ''}`)
    }
    if (existsSync(portFile)) {
      // Windows 上 Chrome 刚写出该文件时可能仍被独占锁住（EBUSY/EPERM/EACCES）。
      // 这属于「端点暂时读不到」而不是「启动失败」：继续轮询即可，否则一次偶发
      // 占用就会让整次截图/视觉评审失败（重试只会换 profile 从头再来）。
      let content: string | null = null
      try {
        content = readFileSync(portFile, 'utf8')
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw err
      }
      if (content !== null) {
        const lines = content.split('\n')
        const port = lines[0]?.trim()
        const wsPath = lines[1]?.trim()
        if (port && wsPath) return `ws://127.0.0.1:${port}${wsPath}`
      }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`等待浏览器调试端口超时（${timeoutMs}ms）${stderr ? `：${stderr.trim()}` : ''}`)
}

/** 强杀浏览器进程树（Windows 用 taskkill /T，其余平台用进程组）。 */
function killTree(proc: ChildProcess): void {
  if (proc.exitCode !== null || !proc.pid) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {
        /* 系统里没有 taskkill 时无法强杀，不影响后续清理 */
      })
    } else {
      process.kill(-proc.pid, 'SIGKILL')
    }
  } catch {
    /* 进程可能已自行退出 */
  }
}

/** 清理临时 profile：进程占用文件时重试若干次，最终失败则记日志而非静默吞掉。 */
function removeProfile(userDataDir: string): void {
  try {
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch (err) {
    warnUser(`临时 profile 未能删除：${userDataDir}（${(err as Error).message}）`)
  }
}

/**
 * 启动无头浏览器：**自己 spawn Chromium，读 DevToolsActivePort 拿调试端点，再用 puppeteer.connect 接入**。
 *
 * 为什么不直接用 puppeteer.launch：它靠等 Chromium 往 stdout 打印 `DevTools listening on ws://…`
 * 来判断启动成功（@puppeteer/browsers launch.js 的 CDP_WEBSOCKET_ENDPOINT_REGEX）。在DSH 宿主进程内
 * 该行拿不到，于是 Chromium 明明已启动（profile 里写下了 DevToolsActivePort）却抛出
 * `Failed to launch the browser process: Code: 0` 且 stderr 为空。
 * 走 DevToolsActivePort 则不依赖任何 stdout 文本。
 *
 * 每次尝试使用独立临时 profile，失败自动强杀进程树并清理，最多重试 3 次。
 */
export async function launchBrowser(exe: string): Promise<{ browser: Browser; dispose: () => Promise<void> }> {
  const puppeteer = (await import('puppeteer-core')).default
  let lastErr: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    const userDataDir = mkdtempSync(join(tmpdir(), 'tsc-png-'))
    const proc = spawn(exe, [...launchArgsFor(), `--user-data-dir=${userDataDir}`, 'about:blank'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
    try {
      const wsEndpoint = await readDevToolsEndpoint(userDataDir, proc, 60000)
      const browser = await puppeteer.connect({
        browserWSEndpoint: wsEndpoint,
        protocolTimeout: 120000,
        defaultViewport: null,
      })
      const dispose = async (): Promise<void> => {
        await Promise.race([browser.close().catch(() => {}), new Promise<void>((r) => setTimeout(r, 10000))])
        killTree(proc)
        await new Promise<void>((r) => setTimeout(r, 500))
        removeProfile(userDataDir)
      }
      return { browser, dispose }
    } catch (err) {
      lastErr = err
      killTree(proc)
      await new Promise<void>((r) => setTimeout(r, 500))
      removeProfile(userDataDir)
      // 路径错误 / 沙箱不可用重试没有意义。
      if (err instanceof BrowserSpawnError || err instanceof SandboxUnavailableError) break
      await new Promise<void>((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
  throw lastErr
}
