/**
 * 审计产物清理（Issue #10）。
 *
 * `dsh_html_audit` 会向工作区写三类产物：
 *   - review：`.dsh-html-studio/audit/review/<pageId>-<ts>-<rand>/`（每轮 3 张 PNG + review.json）；
 *   - drift 快照：`.dsh-html-studio/audit/snapshot.json`；
 *   - contract 落盘：`.dsh-html-studio/exports/audit/<pageId>.{html,audit.test.mjs}`。
 *
 * 长期使用后这些目录会持续膨胀（Issue 实测 1.6 GB / 14,420 文件），工作区被纳入宿主的
 * 文件监听时还会拖慢启动与遍历。这里补一个**显式**清理入口：默认 dry_run 只做只读预览，
 * 只有 `dryRun: false` 才真删。
 *
 * 安全约定：
 *   - 只清默认落点（review / snapshot / exports/audit，以及显式指定的 baseline 目录）；
 *   - 扫描与删除都不跟随符号链接 / Windows 目录联接：链接条目一律跳过；
 *   - 删除前用 realpath 复核「目标同时落在所选根目录与工作区内」，堵住扫描后被替换的竞态；
 *   - 单项失败只记录，不中断其余项，也不谎报成功；报告只出现相对路径。
 */
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, type Stats } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { redactErrorPaths } from '../errors.js'
import { InvalidInputError } from '../ids.js'
import { assertInsideWorkspace, isPathInside } from '../paths.js'
import { PROJECT_DIR_NAME } from '../project.js'
import { defaultReviewDir } from './review.js'
import { snapshotDir } from './drift.js'
import { defaultBaselineDir } from './visual.js'

export type CleanScope = 'all' | 'review' | 'snapshot' | 'contract' | 'baseline'

/** 实际承载产物的子范围（`all` 展开为 review + snapshot + contract）。 */
export type CleanArtifactScope = Exclude<CleanScope, 'all'>

export interface CleanOptions {
  /** 清理范围，默认 `all`（不含视觉基线）。 */
  scope?: CleanScope
  /** 默认 true：只预览；只有显式 false 才删除。 */
  dryRun?: boolean
  /** 只清理 mtime 早于此天数的条目。 */
  maxAgeDays?: number
  /** review 运行目录按页面保留最新 N 份（0 = 整组清理）。 */
  keepLatest?: number
  /** 应用其它条件后，若选中范围总体积仍超此上限（MB），从最旧开始删到不超过。 */
  maxTotalMb?: number
  /** `scope=baseline` 时覆盖默认基线目录；必须在工作区内。 */
  baselineDir?: string
}

export interface CleanItem {
  scope: CleanArtifactScope
  kind: 'dir' | 'file'
  /** cwd 相对路径，分隔符统一为正斜杠。 */
  path: string
  bytes: number
  mtimeMs: number
  /** review 运行目录名里的毫秒时间戳（解析失败时缺省）。 */
  ts?: number
  /** review 运行目录名解析出的页面 id；未识别命名时缺省。 */
  group?: string
  selected: boolean
}

export interface CleanReport {
  dryRun: boolean
  scope: CleanScope
  roots: { scope: CleanArtifactScope; dir: string; exists: boolean }[]
  items: CleanItem[]
  skipped: { path: string; reason: string }[]
  deleted: number
  freedBytes: number
  failures: { path: string; reason: string }[]
}

const DAY_MS = 86_400_000
const DETAIL_LIMIT = 5

const SCOPE_LABELS: Record<CleanArtifactScope, string> = {
  review: 'review',
  snapshot: '快照',
  contract: '契约产物',
  baseline: '视觉基线',
}

/** contract 落盘目录：`.dsh-html-studio/exports/audit`（与工具 contract 分支共用同一事实）。 */
export function contractAuditDir(cwd: string): string {
  return join(cwd, PROJECT_DIR_NAME, 'exports', 'audit')
}

/** review 运行目录名：`<pageId>-<毫秒时间戳>-<12 位随机十六进制>`（见 review.ts）。 */
const REVIEW_RUN_NAME = /^(?<group>.+)-(?<ts>\d{13})-(?<rand>[0-9a-f]{12})$/

function relPosix(cwd: string, abs: string): string {
  return relative(cwd, abs).split('\\').join('/')
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[unit]}`
}

function sumBytes(items: CleanItem[]): number {
  return items.reduce((total, item) => total + item.bytes, 0)
}

/** 子树普通文件体积之和；不跟随链接，也不读文件内容。 */
function treeBytes(rootAbs: string): number {
  let bytes = 0
  const stack = [rootAbs]
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const abs = join(current, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        stack.push(abs)
      } else if (entry.isFile()) {
        try {
          bytes += lstatSync(abs).size
        } catch {
          /* 遍历中消失：不计入体积，删除阶段仍会如实报告 */
        }
      }
    }
  }
  return bytes
}

/** 取 lstat；遍历/扫描期间被删除时返回 null（不跟随链接）。 */
function statOrNull(abs: string): Stats | null {
  try {
    return lstatSync(abs)
  } catch {
    return null
  }
}

function validateOptions(options: CleanOptions): void {
  const scope = options.scope
  const scopes: CleanScope[] = ['all', 'review', 'snapshot', 'contract', 'baseline']
  if (scope !== undefined && !scopes.includes(scope)) {
    throw new InvalidInputError('scope 必须是 all / review / snapshot / contract / baseline。')
  }
  if (options.maxAgeDays !== undefined && !(Number.isFinite(options.maxAgeDays) && options.maxAgeDays > 0)) {
    throw new InvalidInputError('max_age_days 必须大于 0。')
  }
  if (options.maxTotalMb !== undefined && !(Number.isFinite(options.maxTotalMb) && options.maxTotalMb > 0)) {
    throw new InvalidInputError('max_total_mb 必须大于 0。')
  }
  if (options.keepLatest !== undefined) {
    if (!Number.isInteger(options.keepLatest) || options.keepLatest < 0) {
      throw new InvalidInputError('keep_latest 必须是不小于 0 的整数。')
    }
    if ((scope ?? 'all') !== 'all' && scope !== 'review') {
      throw new InvalidInputError('keep_latest 只适用于 review 产物（可传 scope=all 或 review）。')
    }
  }
  if (options.baselineDir !== undefined && options.baselineDir.length === 0) {
    throw new InvalidInputError('baseline_dir 必须是非空路径。')
  }
}

function rootsFor(cwd: string, options: CleanOptions): { scope: CleanArtifactScope; dir: string }[] {
  const scope = options.scope ?? 'all'
  // all 展开为 review + snapshot + contract；视觉基线必须显式 scope=baseline（见 docs/SKILL 约定）。
  const include = (candidate: CleanArtifactScope): boolean => (scope === 'all' ? candidate !== 'baseline' : scope === candidate)
  const roots: { scope: CleanArtifactScope; dir: string }[] = []
  if (include('review')) roots.push({ scope: 'review', dir: defaultReviewDir(cwd) })
  if (include('snapshot')) roots.push({ scope: 'snapshot', dir: snapshotDir(cwd) })
  if (include('contract')) roots.push({ scope: 'contract', dir: contractAuditDir(cwd) })
  if (include('baseline')) {
    roots.push({ scope: 'baseline', dir: resolve(options.baselineDir ?? defaultBaselineDir(cwd)) })
  }
  return roots
}

/**
 * 扫描单个根目录。`snapshot` 范围只认根目录下的 `snapshot.json`，
 * 其余范围把顶层条目（运行目录 / 基线目录 / 落盘文件）各算一项。
 */
function scanRoot(
  cwd: string,
  scope: CleanArtifactScope,
  dir: string,
  skipped: CleanReport['skipped'],
): CleanItem[] {
  // 根目录本身是链接/联接或真实路径越界 → 抛 PathBoundaryError，本次不删任何东西。
  assertInsideWorkspace(cwd, dir, '审计产物目录')
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    skipped.push({ path: relPosix(cwd, dir), reason: '不是目录或不可读（已跳过）' })
    return []
  }
  const items: CleanItem[] = []
  for (const entry of entries) {
    if (scope === 'snapshot' && entry.name !== 'snapshot.json') continue
    const abs = join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      skipped.push({ path: relPosix(cwd, abs), reason: '符号链接（已跳过）' })
      continue
    }
    if (!entry.isDirectory() && !entry.isFile()) {
      skipped.push({ path: relPosix(cwd, abs), reason: '非普通文件/目录（已跳过）' })
      continue
    }
    const info = statOrNull(abs)
    if (!info) {
      skipped.push({ path: relPosix(cwd, abs), reason: '扫描时已消失（已跳过）' })
      continue
    }
    const item: CleanItem = {
      scope,
      kind: entry.isDirectory() ? 'dir' : 'file',
      path: relPosix(cwd, abs),
      bytes: entry.isDirectory() ? treeBytes(abs) : info.size,
      mtimeMs: info.mtimeMs,
      selected: false,
    }
    if (scope === 'review' && entry.isDirectory()) {
      const match = REVIEW_RUN_NAME.exec(entry.name)
      if (match?.groups) {
        item.group = match.groups.group
        item.ts = Number(match.groups.ts)
      }
    }
    items.push(item)
  }
  return items
}

/** 按 keep_latest → max_age_days → max_total_mb 顺序标记待删项（条件取并集）。 */
function selectArtifacts(items: CleanItem[], options: CleanOptions): void {
  const hasCriterion = options.keepLatest !== undefined || options.maxAgeDays !== undefined || options.maxTotalMb !== undefined
  if (!hasCriterion) {
    // 没有任何条件 = 清空所选范围；是否真删仍由 dry_run 决定。
    for (const item of items) item.selected = true
    return
  }

  if (options.keepLatest !== undefined) {
    const groups = new Map<string, CleanItem[]>()
    for (const item of items) {
      if (item.scope !== 'review' || item.group === undefined) continue
      const list = groups.get(item.group) ?? []
      list.push(item)
      groups.set(item.group, list)
    }
    for (const list of groups.values()) {
      list.sort((a, b) => (b.ts ?? b.mtimeMs) - (a.ts ?? a.mtimeMs) || (a.path < b.path ? -1 : 1))
      list.forEach((item, index) => {
        if (index >= options.keepLatest!) item.selected = true
      })
    }
  }

  if (options.maxAgeDays !== undefined) {
    const cutoff = Date.now() - options.maxAgeDays * DAY_MS
    for (const item of items) {
      if (item.mtimeMs < cutoff) item.selected = true
    }
  }

  if (options.maxTotalMb !== undefined) {
    const budget = options.maxTotalMb * 1024 * 1024
    let keptBytes = sumBytes(items.filter((item) => !item.selected))
    const oldestFirst = items
      .filter((item) => !item.selected)
      .sort((a, b) => a.mtimeMs - b.mtimeMs || (a.path < b.path ? -1 : 1))
    for (const item of oldestFirst) {
      if (keptBytes <= budget) break
      item.selected = true
      keptBytes -= item.bytes
    }
  }
}

function failureReason(error: unknown): string {
  const err = error instanceof Error ? error : new Error(String(error))
  const code = typeof (err as NodeJS.ErrnoException).code === 'string' ? (err as NodeJS.ErrnoException).code : 'ERROR'
  return `${code}：${redactErrorPaths(err.message).slice(0, 160)}`
}

/** 删除选中项：删除前用真实路径复核包含关系；单项失败只记录。 */
function deleteSelected(cwd: string, rootReal: string, selected: CleanItem[], report: CleanReport): void {
  const workspaceReal = realpathSync(cwd)
  for (const item of selected) {
    const abs = resolve(cwd, item.path)
    try {
      const real = realpathSync(abs)
      if (!isPathInside(rootReal, real) || !isPathInside(workspaceReal, real)) {
        report.failures.push({ path: item.path, reason: '真实路径越出审计目录，已拒绝删除' })
        continue
      }
      rmSync(abs, { recursive: item.kind === 'dir', force: false, maxRetries: 2 })
      report.deleted += 1
      report.freedBytes += item.bytes
    } catch (error) {
      // 目标在扫描后被别的进程删掉：语义上已清理，不报失败也不重复计体积。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        report.deleted += 1
        continue
      }
      report.failures.push({ path: item.path, reason: failureReason(error) })
    }
  }
}

export function cleanAuditArtifacts(cwd: string, options: CleanOptions = {}): CleanReport {
  validateOptions(options)
  const scope = options.scope ?? 'all'
  const dryRun = options.dryRun !== false
  const report: CleanReport = { dryRun, scope, roots: [], items: [], skipped: [], deleted: 0, freedBytes: 0, failures: [] }

  const roots = rootsFor(cwd, options)
  // baseline 目录即使是用户显式指定的绝对路径，也必须落在工作区内（与 visual 的宽松口径刻意不同）。
  for (const root of roots) {
    if (root.scope === 'baseline') assertInsideWorkspace(cwd, root.dir, '基线目录')
  }

  for (const root of roots) {
    const exists = existsSync(root.dir)
    report.roots.push({ scope: root.scope, dir: relPosix(cwd, root.dir), exists })
    if (!exists) continue
    report.items.push(...scanRoot(cwd, root.scope, root.dir, report.skipped))
  }

  selectArtifacts(report.items, options)
  if (dryRun) return report

  for (const root of roots) {
    const selected = report.items.filter((item) => item.scope === root.scope && item.selected)
    if (selected.length === 0) continue
    let rootReal: string
    try {
      assertInsideWorkspace(cwd, root.dir, '审计产物目录')
      rootReal = realpathSync(root.dir)
    } catch (error) {
      for (const item of selected) report.failures.push({ path: item.path, reason: failureReason(error) })
      continue
    }
    deleteSelected(cwd, rootReal, selected, report)
  }
  return report
}

export function formatCleanReport(report: CleanReport): string {
  const selected = report.items.filter((item) => item.selected)
  const kept = report.items.filter((item) => !item.selected)
  const keptBytes = sumBytes(kept)
  const baselineHint = report.scope === 'all' ? '视觉基线不在默认范围；如需清理传 scope=baseline。' : ''

  if (report.items.length === 0) {
    const where = report.roots
      .map((root) => `${root.dir}（${root.exists ? (root.scope === 'snapshot' ? '无 snapshot.json' : '空') : '不存在'}）`)
      .join('、')
    const lines = [`没有可清理的审计产物：${where}。`]
    if (baselineHint) lines.push(baselineHint)
    return lines.join('\n')
  }

  const lines: string[] = [report.dryRun ? '审计产物清理（预览，未删除任何文件）' : '审计产物清理（已执行）']
  const scanned = report.roots
    .map((root) => {
      const list = report.items.filter((item) => item.scope === root.scope)
      return `${SCOPE_LABELS[root.scope]} ${root.exists ? `${list.length} 项 / ${formatBytes(sumBytes(list))}` : '不存在'}`
    })
    .join('；')
  lines.push(`  扫描：${scanned}`)

  if (report.dryRun) {
    lines.push(`  将删除 ${selected.length} 项 / ${formatBytes(sumBytes(selected))}；保留 ${kept.length} 项 / ${formatBytes(keptBytes)}`)
  } else {
    lines.push(`  已删除 ${report.deleted} 项，释放 ${formatBytes(report.freedBytes)}；保留 ${kept.length} 项 / ${formatBytes(keptBytes)}`)
  }

  if (selected.length > 0) {
    lines.push(`  ${report.dryRun ? '将删除' : '本次清理'}的最大 ${Math.min(selected.length, DETAIL_LIMIT)} 项：`)
    const detail = [...selected].sort((a, b) => b.bytes - a.bytes).slice(0, DETAIL_LIMIT)
    for (const item of detail) lines.push(`    ${item.path}  ${formatBytes(item.bytes)}`)
  } else {
    lines.push('  按当前条件没有需要清理的条目；可放宽 keep_latest / max_age_days，或提高 max_total_mb。')
  }

  if (report.skipped.length > 0) {
    const detail = report.skipped.slice(0, 3).map((entry) => `${entry.path}（${entry.reason}）`)
    lines.push(`  跳过 ${report.skipped.length} 项：${detail.join('、')}${report.skipped.length > 3 ? ' 等' : ''}`)
  }
  if (report.failures.length > 0) {
    const detail = report.failures.slice(0, DETAIL_LIMIT).map((entry) => `${entry.path}（${entry.reason}）`)
    lines.push(`  失败 ${report.failures.length} 项：${detail.join('、')}${report.failures.length > DETAIL_LIMIT ? ' 等' : ''}`)
  }

  if (report.dryRun && selected.length > 0) {
    lines.push('  确认后传 dry_run=false 执行；可先用 keep_latest / max_age_days / max_total_mb 收窄范围。')
  }
  if (baselineHint) lines.push(baselineHint)
  return lines.join('\n')
}
