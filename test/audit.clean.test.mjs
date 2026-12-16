/**
 * Issue #10 回归：`dsh_html_audit` 的 `clean` 动作。
 *
 * 复现前提：`dsh_html_audit` 会往工作区写 review 截图、drift 快照与 contract 落盘产物，
 * 修复前没有任何清理入口（`{action:'clean'}` 返回「未知的 action」）。这里锁定：
 *   - 默认 dry_run 只预览，磁盘零改动；
 *   - `dry_run=false` 才真删，且只删所选范围；
 *   - `keep_latest` / `max_age_days` / `max_total_mb` 的口径；
 *   - 视觉基线默认受保护；
 *   - 清理快照后 drift 仍能重建（不破坏后续审计链路）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'
import { loadBundle } from './helpers/dsh.mjs'

const root = resolve(import.meta.dirname, '..')
const { tools, api } = await loadBundle(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
after(async () => {
  await api.dispose()
})

const DAY = 86_400_000
const audit = (cwd, args) => tools.dsh_html_audit.execute({ input: args, cwd })

function workspace(prefix = 'tsc-clean-') {
  const cwd = mkdtempSync(join(tmpdir(), prefix))
  mkdirSync(join(cwd, '.dsh-html-studio', 'audit'), { recursive: true })
  return cwd
}

function hex12(ts) {
  return ts.toString(16).padStart(12, '0').slice(-12)
}

/** 造一份 review 运行目录（命名与 review.ts 的 `<pageId>-<ts>-<rand>` 一致）。 */
function createRun(cwd, page, ts, { bytes = 2048, ageDays } = {}) {
  const dir = join(cwd, '.dsh-html-studio', 'audit', 'review', `${page}-${ts}-${hex12(ts)}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${page}-1440.png`), Buffer.alloc(bytes, 7))
  writeFileSync(join(dir, 'review.json'), JSON.stringify({ pageId: page }))
  if (ageDays !== undefined) {
    const stamp = new Date(Date.now() - ageDays * DAY)
    utimesSync(dir, stamp, stamp)
  }
  return dir
}

function writeContract(cwd, id) {
  const dir = join(cwd, '.dsh-html-studio', 'exports', 'audit')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.html`), '<!doctype html><p>x</p>')
  writeFileSync(join(dir, `${id}.audit.test.mjs`), '// audit test\n')
  return dir
}

/** 只读快照：相对路径 → 大小 + 内容摘要。用于证明预览/跳过路径没有改动磁盘。 */
function treeDigest(base) {
  const out = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(abs)
        continue
      }
      if (!entry.isFile()) continue
      out.set(abs.slice(base.length), `${statSync(abs).size}:${createHash('sha256').update(readFileSync(abs)).digest('hex')}`)
    }
  }
  if (existsSync(base)) walk(base)
  return out
}

function runDirs(cwd) {
  try {
    return readdirSync(join(cwd, '.dsh-html-studio', 'audit', 'review')).sort()
  } catch {
    return []
  }
}

function dirBytes(dir) {
  let bytes = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) bytes += dirBytes(abs)
    else if (entry.isFile()) bytes += statSync(abs).size
  }
  return bytes
}

test('默认 dry_run 只预览：条目/体积可见，磁盘零改动', async () => {
  const cwd = workspace('tsc-clean-dry-')
  createRun(cwd, 'home', 1764700000000)
  writeContract(cwd, 'home')
  writeFileSync(join(cwd, '.dsh-html-studio', 'audit', 'snapshot.json'), '{"schemaVersion":1}\n')
  const before = treeDigest(join(cwd, '.dsh-html-studio'))

  const res = await audit(cwd, { action: 'clean' })
  assert.equal(res.isError, undefined, res.content)
  assert.match(res.content, /预览/)
  assert.match(res.content, /未删除/)
  assert.match(res.content, /review 1 项/)
  assert.match(res.content, /契约产物 2 项/)
  assert.match(res.content, /快照 1 项/)
  assert.match(res.content, /dry_run=false/)
  assert.deepEqual(treeDigest(join(cwd, '.dsh-html-studio')), before, '预览不得删除或改写任何文件')

  // 幂等：连续两次预览的条目与体积一致。
  const second = await audit(cwd, { action: 'clean' })
  assert.equal(second.content, res.content)
})

test('dry_run=false 清空默认范围，且不碰项目/页面/自定义设计系统', async () => {
  const cwd = workspace('tsc-clean-all-')
  const run1 = createRun(cwd, 'home', 1764700000000)
  const run2 = createRun(cwd, 'home', 1764700001000)
  const contractDir = writeContract(cwd, 'home')
  const snapshot = join(cwd, '.dsh-html-studio', 'audit', 'snapshot.json')
  writeFileSync(snapshot, '{"schemaVersion":1}\n')
  mkdirSync(join(cwd, '.dsh-html-studio', 'pages'), { recursive: true })
  writeFileSync(join(cwd, '.dsh-html-studio', 'pages', 'keep.html'), '<h1>keep</h1>')
  writeFileSync(join(cwd, '.dsh-html-studio', 'project.json'), '{"version":1,"nodes":[],"edges":[]}')
  mkdirSync(join(cwd, '.dsh-html-studio', 'library', 'brand'), { recursive: true })
  writeFileSync(join(cwd, '.dsh-html-studio', 'library', 'brand', 'tokens.json'), '{}')

  const res = await audit(cwd, { action: 'clean', dry_run: false })
  assert.equal(res.isError, undefined, res.content)
  assert.match(res.content, /已执行/)
  assert.equal(existsSync(run1), false)
  assert.equal(existsSync(run2), false)
  assert.equal(existsSync(snapshot), false)
  assert.deepEqual(readdirSync(contractDir), [])
  for (const keep of ['.dsh-html-studio/pages/keep.html', '.dsh-html-studio/project.json', '.dsh-html-studio/library/brand/tokens.json']) {
    assert.ok(existsSync(join(cwd, ...keep.split('/'))), `不得删除 ${keep}`)
  }

  // 再跑一次：没有产物时幂等、不报错。
  const again = await audit(cwd, { action: 'clean', dry_run: false })
  assert.equal(again.isError, undefined, again.content)
  assert.match(again.content, /没有可清理的审计产物/)
})

test('keep_latest=1：每页只留最新一份，其它页面互不影响；0=整组清理', async () => {
  const cwd = workspace('tsc-clean-keep-')
  createRun(cwd, 'home', 1764700000000)
  createRun(cwd, 'home', 1764700001000)
  createRun(cwd, 'home', 1764700002000)
  const other = createRun(cwd, 'about', 1764700000000)

  const res = await audit(cwd, { action: 'clean', scope: 'review', keep_latest: 1, dry_run: false })
  assert.equal(res.isError, undefined, res.content)
  assert.deepEqual(runDirs(cwd), [
    `about-1764700000000-${hex12(1764700000000)}`,
    `home-1764700002000-${hex12(1764700002000)}`,
  ].sort())
  assert.equal(existsSync(other), true)
  assert.match(res.content, /已删除 2 项/)

  const cleared = await audit(cwd, { action: 'clean', scope: 'review', keep_latest: 0, dry_run: false })
  assert.equal(cleared.isError, undefined, cleared.content)
  assert.deepEqual(runDirs(cwd), [])
})

test('max_age_days 只清旧产物，新产物保留', async () => {
  const cwd = workspace('tsc-clean-age-')
  const oldRun = createRun(cwd, 'home', 1764700000000, { ageDays: 30 })
  const newRun = createRun(cwd, 'home', Date.now(), { ageDays: 1 })

  const res = await audit(cwd, { action: 'clean', scope: 'review', max_age_days: 7, dry_run: false })
  assert.equal(res.isError, undefined, res.content)
  assert.equal(existsSync(oldRun), false)
  assert.equal(existsSync(newRun), true)
  assert.match(res.content, /已删除 1 项/)
})

test('max_total_mb：从最旧开始删到不超过预算', async () => {
  const cwd = workspace('tsc-clean-budget-')
  const start = Date.now() - 3 * DAY
  const dirs = [0, 1, 2].map((index) => {
    const dir = createRun(cwd, 'home', Date.now() - (3 - index) * 60_000, { bytes: 30 * 1024 })
    const stamp = new Date(start + index * 60_000)
    utimesSync(dir, stamp, stamp)
    return dir
  })

  const res = await audit(cwd, { action: 'clean', scope: 'review', max_total_mb: 0.05, dry_run: false })
  assert.equal(res.isError, undefined, res.content)
  const remainingBytes = dirBytes(join(cwd, '.dsh-html-studio', 'audit', 'review'))
  assert.ok(remainingBytes <= 0.05 * 1024 * 1024, `剩余 ${remainingBytes} 字节应不超过预算`)
  assert.equal(existsSync(dirs[0]), false, '最旧的一份必须被删')
  assert.equal(existsSync(dirs[1]), false, '第二旧的也要删到不超预算')
  assert.equal(existsSync(dirs[2]), true, '最新一份保留')
})

test('视觉基线默认受保护，scope=baseline 才清（仍先预览）', async () => {
  const cwd = workspace('tsc-clean-baseline-')
  const styleDir = join(cwd, '.dsh-html-studio', 'audit', 'baseline', 'apple')
  mkdirSync(styleDir, { recursive: true })
  const baseline = join(styleDir, 'home@desktop@2x.png')
  writeFileSync(baseline, Buffer.alloc(64, 1))

  const kept = await audit(cwd, { action: 'clean', dry_run: false })
  assert.equal(kept.isError, undefined, kept.content)
  assert.equal(existsSync(baseline), true, '默认范围不含视觉基线')

  const preview = await audit(cwd, { action: 'clean', scope: 'baseline' })
  assert.equal(preview.isError, undefined, preview.content)
  assert.match(preview.content, /将删除 1 项/)
  assert.equal(existsSync(baseline), true, '预览不得删基线')

  const cleared = await audit(cwd, { action: 'clean', scope: 'baseline', dry_run: false })
  assert.equal(cleared.isError, undefined, cleared.content)
  assert.equal(existsSync(baseline), false)
  assert.equal(existsSync(join(cwd, '.dsh-html-studio', 'audit', 'baseline')), true, '只删条目，不删基线目录本身')
})

test('没有产物时给出可读文案而不是错误', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-clean-empty-'))
  const res = await audit(cwd, { action: 'clean' })
  assert.equal(res.isError, undefined, res.content)
  assert.match(res.content, /没有可清理的审计产物/)
  assert.match(res.content, /不存在/)
  assert.match(res.content, /scope=baseline/)
})

test('非法参数逐条拒绝，且不回显绝对路径', async () => {
  const cwd = workspace('tsc-clean-invalid-')
  const cases = [
    [{ action: 'clean', max_age_days: 0 }, /max_age_days 必须大于 0/],
    [{ action: 'clean', max_total_mb: 0 }, /max_total_mb 必须大于 0/],
    [{ action: 'clean', keep_latest: -1 }, /keep_latest 必须是不小于 0 的整数/],
    [{ action: 'clean', keep_latest: 1.5 }, /keep_latest 必须是不小于 0 的整数/],
    [{ action: 'clean', scope: 'nope' }, /scope 必须是/],
    [{ action: 'clean', scope: 'snapshot', keep_latest: 1 }, /keep_latest 只适用于 review/],
    [{ action: 'clean', scope: 'baseline', baseline_dir: join(cwd, '..', 'outside-baseline') }, /工作区|符号链接/],
  ]
  for (const [args, pattern] of cases) {
    const res = await audit(cwd, args)
    assert.equal(res.isError, true, JSON.stringify(args))
    assert.match(res.content, pattern, res.content)
    assert.equal(res.content.includes(cwd), false, `错误文案不得包含工作区绝对路径：${res.content}`)
  }
})

test('清理快照后 drift 仍能重建（不破坏后续审计链路）', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-clean-drift-'))
  await tools.dsh_html_style.execute({ input: { action: 'set', style_id: 'apple' }, cwd })
  const page = await tools.dsh_html_upsert_page.execute({ input: { html: '<!doctype html><html><body><div class="ts-app"></div></body></html>', title: '重建' }, cwd })
  assert.equal(page.isError, undefined, page.content)

  const first = await audit(cwd, { action: 'drift' })
  assert.equal(first.isError, undefined, first.content)
  assert.match(first.content, /已写入首个设计快照/)
  const snapshot = join(cwd, '.dsh-html-studio', 'audit', 'snapshot.json')
  assert.ok(existsSync(snapshot))

  const cleaned = await audit(cwd, { action: 'clean', scope: 'snapshot', dry_run: false })
  assert.equal(cleaned.isError, undefined, cleaned.content)
  assert.equal(existsSync(snapshot), false)

  const rebuilt = await audit(cwd, { action: 'drift' })
  assert.equal(rebuilt.isError, undefined, rebuilt.content)
  assert.match(rebuilt.content, /已写入首个设计快照/)
  assert.ok(existsSync(snapshot))
})

console.log('OK Issue #10：clean 默认预览、真删范围、保留策略与基线保护全部通过')
