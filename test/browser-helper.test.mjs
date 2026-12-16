import assert from 'node:assert/strict'
import test from 'node:test'
import { launchTestBrowser, resolveTestBrowser } from './helpers/browser.mjs'

test('浏览器显式路径优先，不受默认安装位置影响', () => {
  const checked = []
  const customPath = 'D:/Browsers/Edge/msedge.exe'
  const actual = resolveTestBrowser({
    env: { DSH_CANVAS_BROWSER: customPath, CI: 'true' },
    exists: (path) => { checked.push(path); return true },
  })
  assert.equal(actual, customPath)
  assert.deepEqual(checked, [customPath])
})

test('显式浏览器路径错误时不静默回退到其他浏览器', () => {
  const configured = 'D:/missing-browser.exe'
  assert.throws(() => resolveTestBrowser({
    env: { DSH_CANVAS_BROWSER: configured },
    exists: (path) => path !== configured,
  }), /DSH_CANVAS_BROWSER.*无效/)
  for (const value of ['', '   ']) {
    assert.throws(() => resolveTestBrowser({
      env: { DSH_CANVAS_BROWSER: value }, exists: () => true,
    }), /DSH_CANVAS_BROWSER.*无效/)
  }
})

test('兼容 Windows Edge 与 Linux Chromium 默认安装位置', () => {
  for (const installed of [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
  ]) {
    assert.equal(resolveTestBrowser({
      env: { CI: 'true' }, exists: (path) => path === installed,
    }), installed)
  }
})

test('CI 与正式验收模式缺少浏览器必须失败', () => {
  for (const env of [{ CI: 'true' }, { DSH_CANVAS_REQUIRE_BROWSER: '1' }]) {
    assert.throws(() => resolveTestBrowser({ env, exists: () => false }), /浏览器 E2E 不允许跳过/)
  }
})

test('普通本机无浏览器时返回 undefined，由调用方明确跳过', () => {
  for (const env of [{}, { CI: 'false', DSH_CANVAS_REQUIRE_BROWSER: '0' }]) {
    assert.equal(resolveTestBrowser({ env, exists: () => false }), undefined)
  }
})

test('启动期 profile 被占用（EBUSY/DevToolsActivePort）时重试', async () => {
  let calls = 0
  const flaky = {
    launch: async () => {
      calls++
      if (calls < 3) {
        throw new Error("Failed to launch the browser process: EBUSY: resource busy or locked, open '/tmp/profile/DevToolsActivePort'")
      }
      return { launched: true }
    },
  }
  assert.deepEqual(await launchTestBrowser(flaky, {}), { launched: true })
  assert.equal(calls, 3, '前两次启动期占用应被重试')
})

test('浏览器路径等确定性失败不重试，避免把真问题盖掉', async () => {
  let calls = 0
  const broken = {
    launch: async () => {
      calls++
      throw new Error('Browser was not found at the configured executablePath')
    },
  }
  await assert.rejects(() => launchTestBrowser(broken, {}), /was not found/)
  assert.equal(calls, 1, '确定性失败只尝试一次')
})
