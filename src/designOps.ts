/**
 * 项目级设计风格操作：锁定、切换、解绑，以及服务端主题映射层的挂载/移除。
 *
 * 切换语义：
 *  - 只替换「可用的 token 与组件实现」，不改写页面自身的硬编码 CSS；
 *  - 页面硬编码的皮肤值（颜色/字体/圆角/阴影）由 themeMap 生成后置覆盖块
 *    `<style id="dsh-theme-map">`，指向当前风格的 --ts-* 变量，出问题可整块移除；
 *  - 解绑（free）去掉覆盖块，保留已注入的 token/组件块，避免页面突然失去样式；
 *    新页面不再注入。
 */
import { InvalidInputError } from './ids.js'
import { backfillNavigation } from './navigation.js'
import type { ResolvedStyle } from './design.js'
import { injectDesign, resolveDesignStyle, designStyleExists, designStyleSummary, stripDesign } from './design.js'
import { applyThemeMap, readThemeMap, stripThemeMap, type ThemeMapSkip } from './themeMap.js'
import {
  projectIssue,
  readPageHtml,
  readProject,
  writePageHtml,
  writeProject,
  type ProjectDesign,
  withProjectTransaction,
  type ProjectTransaction,
} from './project.js'

export interface StylePageUsage {
  id: string
  title: string
  /** 页面自身（不含注入块与主题映射块）是否引用设计系统变量或 ts-* 组件类。 */
  tokenized: boolean
}

export interface StyleThemeMapPage {
  id: string
  title: string
  mapped: number
  skipped: number
  applied: boolean
  /** 页面自身是否已引用设计系统变量或组件类（不含注入块与覆盖块）。 */
  tokenized: boolean
}

export interface ThemeMapSummary {
  mapped: number
  skipped: number
  pages: StyleThemeMapPage[]
}

export interface StyleChangeResult {
  styleId: string | null
  name: string | null
  pagesUpdated: number
  missingIcons: string[]
  scriptIcons: string[]
  warnings: string[]
  /** 每个非空页面的设计系统使用情况；切换风格时用于提示「硬编码页面」的处理结果。 */
  pageUsage: StylePageUsage[]
  /** 服务端主题映射统计：把硬编码皮肤值映射到当前风格变量的数量与跳过数量。 */
  themeMap: ThemeMapSummary
}

export interface ThemeMapUpdateResult {
  styleId: string | null
  pagesUpdated: number
  themeMap: ThemeMapSummary
}

/** 去掉插件注入的样式块（含主题映射覆盖块）后，页面自身是否引用了设计系统（var(--ts-*) 或 ts-* 组件类）。 */
export function pageUsesDesignSystem(html: string): boolean {
  const own = stripDesign(stripThemeMap(html))
  if (/var\(\s*--ts-[A-Za-z0-9-]+\s*\)/.test(own)) return true
  for (const match of own.matchAll(/class\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const value = match[1] ?? match[2] ?? ''
    if (/(?:^|\s)ts-[a-z][\w-]*/.test(value)) return true
  }
  return false
}

export function currentStyleId(cwd: string, tx?: ProjectTransaction): string | null {
  return readProject(cwd, tx).design?.styleId ?? null
}

/**
 * 从各页面现有的 `<style id="dsh-theme-map">` 元数据汇总主题映射状态。
 * 供 GET /api/project 与 AI 状态读取使用，不重新计算映射、没有副作用。
 */
export function projectThemeMapSummary(cwd: string, tx?: ProjectTransaction): ThemeMapSummary {
  const project = readProject(cwd, tx)
  const pages: StyleThemeMapPage[] = []
  for (const node of project.nodes) {
    const html = readPageHtml(cwd, node.id, tx)
    if (html === null || html.trim() === '') continue
    const meta = readThemeMap(html)
    const mapped = meta?.mapped ?? 0
    const skipped = meta?.skipped ?? 0
    pages.push({
      id: node.id,
      title: node.title || node.id,
      mapped,
      skipped,
      applied: meta !== null && mapped > 0,
      tokenized: pageUsesDesignSystem(html),
    })
  }
  return {
    mapped: pages.reduce((sum, page) => sum + page.mapped, 0),
    skipped: pages.reduce((sum, page) => sum + page.skipped, 0),
    pages,
  }
}

export function applyProjectStyle(cwd: string, styleId: string | null, tx?: ProjectTransaction, preparedStyle?: ResolvedStyle): StyleChangeResult {
  if (!tx) return withProjectTransaction(cwd, (transaction) => applyProjectStyle(cwd, styleId, transaction, preparedStyle))
  if (styleId !== null && !preparedStyle && !designStyleExists(cwd, styleId)) {
    throw new InvalidInputError(`未知的设计风格：${styleId}。可用 dsh_html_style（action=list）查看可选风格。`)
  }
  // 与 setViewport 同策略：项目文件损坏时不做破坏性写入。
  if (projectIssue(cwd, tx)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再切换设计风格。')
  }

  const project = readProject(cwd, tx)
  if (styleId === null) {
    delete project.design
  } else {
    const design: ProjectDesign = { styleId, updatedAt: Date.now() }
    project.design = design
  }

  const targetStyle = styleId === null ? null : (preparedStyle ?? resolveDesignStyle(cwd, styleId))
  const targetVars = targetStyle?.manifest.vars ?? []
  const missing = new Set<string>()
  const scriptIcons = new Set<string>()
  const pageUsage: StylePageUsage[] = []
  const themeMapPages: StyleThemeMapPage[] = []
  let pagesUpdated = 0
  const now = Date.now()
  for (const node of project.nodes) {
    const html = readPageHtml(cwd, node.id, tx)
    if (html === null || html.trim() === '') continue
    const title = node.title || node.id
    const tokenized = pageUsesDesignSystem(html)
    pageUsage.push({ id: node.id, title, tokenized })
    // 每次切换都先剥离旧映射与内联标记，再从页面原始样式重新映射（幂等、可回退）。
    const base = stripThemeMap(html)
    let nextHtml = base
    let mappedCount = 0
    let skippedCount = 0
    if (styleId !== null) {
      const injected = injectDesign(base, styleId, cwd, targetStyle ?? undefined)
      for (const name of injected.missingIcons) missing.add(name)
      for (const name of injected.scriptIcons) scriptIcons.add(name)
      nextHtml = injected.html
      if (targetStyle) {
        const mapped = applyThemeMap(injected.html, { styleId, vars: targetVars })
        nextHtml = mapped.html
        mappedCount = mapped.mapped
        skippedCount = mapped.skipped
      }
    }
    themeMapPages.push({ id: node.id, title, mapped: mappedCount, skipped: skippedCount, applied: mappedCount > 0, tokenized })
    if (nextHtml === html) continue
    writePageHtml(cwd, node.id, nextHtml, tx)
    node.htmlRev = Math.max(now, (node.htmlRev ?? 0) + 1)
    pagesUpdated++
  }

  writeProject(cwd, project, tx)
  const navigation = backfillNavigation(cwd, tx)
  return {
    styleId,
    name: styleId === null ? null : (targetStyle?.summary.name ?? designStyleSummary(cwd, styleId)?.name ?? styleId),
    pagesUpdated,
    missingIcons: [...missing],
    scriptIcons: [...scriptIcons],
    warnings: navigation.warnings,
    pageUsage,
    themeMap: {
      mapped: themeMapPages.reduce((sum, page) => sum + page.mapped, 0),
      skipped: themeMapPages.reduce((sum, page) => sum + page.skipped, 0),
      pages: themeMapPages,
    },
  }
}

/**
 * 一键移除所有页面的主题映射覆盖块与内联标记（保留当前风格锁定与已注入的 token 块）。
 * 页面回到自己的原始硬编码样式，相当于对「自动映射」的回退。
 */
export interface ThemeMapRemoveOptions {
  tx?: ProjectTransaction
  /** 只移除指定页面的覆盖层；省略则移除全部页面。 */
  pageId?: string
}

export interface StylePreviewPage {
  id: string
  title: string
  tokenized: boolean
  mapped: number
  skipped: number
  applied: boolean
  /** 切换到该风格后这一页的 HTML 是否会变化。 */
  changed: boolean
  skips: ThemeMapSkip[]
  /** 覆盖层 CSS 片段（截断），供预览查看。 */
  css: string
}

export interface StylePreviewResult {
  styleId: string | null
  name: string | null
  pagesUpdated: number
  missingIcons: string[]
  missingIconCount: number
  pageUsage: StylePageUsage[]
  themeMap: ThemeMapSummary
  pages: StylePreviewPage[]
}

const PREVIEW_CSS_LIMIT = 1600

/**
 * 「先预览、确认后写入」：只计算切换到目标风格后每个页面的变化，不修改任何文件。
 * 与 applyProjectStyle 使用同一套注入 + 主题映射流程，保证预览与实际结果一致。
 */
export function previewProjectStyle(cwd: string, styleId: string | null, preparedStyle?: ResolvedStyle): StylePreviewResult {
  if (styleId !== null && !preparedStyle && !designStyleExists(cwd, styleId)) {
    throw new InvalidInputError(`未知的设计风格：${styleId}。可用 dsh_html_style（action=list）查看可选风格。`)
  }
  if (projectIssue(cwd)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再切换设计风格。')
  }
  const project = readProject(cwd)
  const targetStyle = styleId === null ? null : (preparedStyle ?? resolveDesignStyle(cwd, styleId))
  const targetVars = targetStyle?.manifest.vars ?? []
  const missing = new Set<string>()
  const pageUsage: StylePageUsage[] = []
  const pages: StylePreviewPage[] = []
  let pagesUpdated = 0

  for (const node of project.nodes) {
    const html = readPageHtml(cwd, node.id)
    if (html === null || html.trim() === '') continue
    const title = node.title || node.id
    const tokenized = pageUsesDesignSystem(html)
    pageUsage.push({ id: node.id, title, tokenized })
    const base = stripThemeMap(html)
    let nextHtml = base
    let mappedCount = 0
    let skippedCount = 0
    let skips: ThemeMapSkip[] = []
    let css = ''
    if (styleId !== null) {
      const injected = injectDesign(base, styleId, cwd, targetStyle ?? undefined)
      for (const name of injected.missingIcons) missing.add(name)
      nextHtml = injected.html
      if (targetStyle) {
        const mapped = applyThemeMap(injected.html, { styleId, vars: targetVars })
        nextHtml = mapped.html
        mappedCount = mapped.mapped
        skippedCount = mapped.skipped
        skips = mapped.skips
        css = mapped.css
      }
    }
    const changed = nextHtml !== html
    if (changed) pagesUpdated++
    pages.push({
      id: node.id,
      title,
      tokenized,
      mapped: mappedCount,
      skipped: skippedCount,
      applied: mappedCount > 0,
      changed,
      skips,
      css: css.length > PREVIEW_CSS_LIMIT ? `${css.slice(0, PREVIEW_CSS_LIMIT)}\n…（已截断）` : css,
    })
  }

  const pageUsageThemeMap = {
    mapped: pages.reduce((sum, page) => sum + page.mapped, 0),
    skipped: pages.reduce((sum, page) => sum + page.skipped, 0),
  }
  return {
    styleId,
    name: styleId === null
      ? null
      : (targetStyle?.summary.name ?? designStyleSummary(cwd, styleId)?.name ?? styleId),
    pagesUpdated,
    missingIcons: [...missing].slice(0, 20),
    missingIconCount: missing.size,
    pageUsage,
    themeMap: {
      ...pageUsageThemeMap,
      pages: pages.map((page) => ({
        id: page.id,
        title: page.title,
        mapped: page.mapped,
        skipped: page.skipped,
        applied: page.applied,
        tokenized: page.tokenized,
      })),
    },
    pages,
  }
}

/**
 * 一键移除主题映射覆盖块与内联标记（保留当前风格锁定与已注入的 token 块）。
 * 传 pageId 时只处理该页，其余页面的映射保持不变。
 */
export function removeProjectThemeMap(cwd: string, options: ThemeMapRemoveOptions = {}): ThemeMapUpdateResult {
  const tx = options.tx
  if (!tx) return withProjectTransaction(cwd, (transaction) => removeProjectThemeMap(cwd, { ...options, tx: transaction }))
  if (projectIssue(cwd, tx)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再移除主题映射。')
  }
  const project = readProject(cwd, tx)
  if (options.pageId && !project.nodes.some((node) => node.id === options.pageId)) {
    throw new InvalidInputError(`页面不存在：${options.pageId}`)
  }
  const targets = options.pageId
    ? project.nodes.filter((node) => node.id === options.pageId)
    : project.nodes
  let pagesUpdated = 0
  const now = Date.now()
  for (const node of targets) {
    const html = readPageHtml(cwd, node.id, tx)
    if (html === null || html.trim() === '') continue
    const stripped = stripThemeMap(html)
    if (stripped === html) continue
    writePageHtml(cwd, node.id, stripped, tx)
    node.htmlRev = Math.max(now, (node.htmlRev ?? 0) + 1)
    pagesUpdated++
  }
  if (pagesUpdated > 0) writeProject(cwd, project, tx)
  return {
    styleId: project.design?.styleId ?? null,
    pagesUpdated,
    themeMap: projectThemeMapSummary(cwd, tx),
  }
}

/**
 * 为单个页面重新生成主题映射覆盖层（保留其它页面现状）。
 * 用于「按页移除映射」后的单页恢复；当前为自由发挥或风格不可用时抛出 InvalidInputError。
 */
export function applyPageThemeMap(cwd: string, pageId: string, tx?: ProjectTransaction): ThemeMapUpdateResult {
  if (!tx) return withProjectTransaction(cwd, (transaction) => applyPageThemeMap(cwd, pageId, transaction))
  if (projectIssue(cwd, tx)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再应用主题映射。')
  }
  const project = readProject(cwd, tx)
  const node = project.nodes.find((n) => n.id === pageId)
  if (!node) throw new InvalidInputError(`页面不存在：${pageId}`)
  const styleId = project.design?.styleId ?? null
  if (!styleId) throw new InvalidInputError('当前为自由发挥，没有可应用的风格')
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) throw new InvalidInputError(`未知的设计风格：${styleId}`)
  const html = readPageHtml(cwd, pageId, tx)
  let pagesUpdated = 0
  if (html !== null && html.trim() !== '') {
    const base = stripThemeMap(html)
    const injected = injectDesign(base, styleId, cwd, style)
    const mapped = applyThemeMap(injected.html, { styleId, vars: style.manifest.vars })
    if (mapped.html !== html) {
      writePageHtml(cwd, pageId, mapped.html, tx)
      node.htmlRev = Math.max(Date.now(), (node.htmlRev ?? 0) + 1)
      pagesUpdated = 1
    }
  }
  if (pagesUpdated > 0) writeProject(cwd, project, tx)
  return {
    styleId,
    pagesUpdated,
    themeMap: projectThemeMapSummary(cwd, tx),
  }
}

export interface TokenizeRequestPage {
  id: string
  title: string
  mapped: number
  skipped: number
  tokenized: boolean
}

export interface TokenizeRequestResult {
  styleId: string | null
  styleName: string | null
  /** 需要改写的页面（未 token 化或仍有跳过项）；全部完成时为空。 */
  pages: TokenizeRequestPage[]
  /** 可直接粘贴到对话里的改写请求；自由发挥模式下为空字符串。 */
  text: string
}

/**
 * 生成「让 AI 把页面改写为 token 页面」的请求文本（纯读取，无副作用）。
 * 页面自身未引用设计变量，或映射仍有跳过项（渐变/半透明/自定义变量等）时视为需要改写。
 */
export function buildTokenizeRequest(cwd: string, pageId?: string): TokenizeRequestResult {
  const project = readProject(cwd)
  const styleId = project.design?.styleId ?? null
  if (pageId && !project.nodes.some((n) => n.id === pageId)) {
    throw new InvalidInputError(`页面不存在：${pageId}`)
  }
  const summary = projectThemeMapSummary(cwd)
  const scoped = pageId ? summary.pages.filter((p) => p.id === pageId) : summary.pages
  const pages: TokenizeRequestPage[] = scoped
    .filter((p) => !p.tokenized || p.skipped > 0)
    .map((p) => ({ id: p.id, title: p.title, mapped: p.mapped, skipped: p.skipped, tokenized: p.tokenized }))
  if (!styleId) return { styleId: null, styleName: null, pages, text: '' }
  const styleName = designStyleSummary(cwd, styleId)?.name ?? styleId
  if (pages.length === 0) return { styleId, styleName, pages, text: '' }

  const scopeText = pageId
    ? `页面「${pages[0]!.title}」（id=${pages[0]!.id}）`
    : '以下页面：'
  const pageLines = pages.map((p) => {
    const state = p.tokenized
      ? `已使用设计变量，但仍有 ${p.skipped} 处硬编码样式未映射`
      : `未使用设计变量${p.mapped > 0 ? `（当前由主题映射临时覆盖 ${p.mapped} 处）` : ''}${p.skipped > 0 ? `，另有 ${p.skipped} 处未映射` : ''}`
    return pageId ? `- ${state}` : `- ${p.title}（id=${p.id}）：${state}`
  })

  const text = [
    `请把${scopeText}改写为完全使用当前设计系统的 token 页面，保持原有文案、信息结构、布局与交互不变：`,
    '',
    `当前风格：${styleName}（${styleId}）`,
    ...pageLines,
    '',
    '要求：',
    `1. 先调用 dsh_html_style（action=get, style_id=${styleId}）查看可用的 --ts-* 变量、组件类与字体；`,
    '2. 颜色、字体、圆角、阴影统一改为 var(--ts-*)，不要保留十六进制、rgb()、hsl() 或命名颜色等硬编码皮肤值；',
    '3. 渐变、半透明颜色和 SVG/图表的 fill、stroke 也改用风格变量组合（例如渐变里用 var(--ts-color-*)、半透明用 color-mix(in srgb, var(--ts-*) N%, transparent)）；',
    '4. 用 dsh_html_upsert_page 按原页面 id（或 html 传入）写回，不要改动文案、信息层级与功能；',
    '5. 写回后调用 dsh_html_check_style 检查，直到「未发现不符合项（0 处）」。',
    '',
    '说明：这些页面目前由「主题映射覆盖层」临时把硬编码样式映射到当前风格；改写为真正的 token 后不再需要该覆盖层。',
  ].join('\n')

  return { styleId, styleName, pages, text }
}

/** 取一份模板，组装成可直接交给 dsh_html_upsert_page 的完整 HTML。 */
export function templateDocument(cwd: string, styleId: string, templateId: string): { html: string; device: string; name: string } | null {
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) return null
  const template = style.templates[templateId]
  if (!template) return null
  const html =
    '<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="utf-8" />\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />\n' +
    `  <title>${template.name}</title>\n</head>\n<body>\n` +
    `${template.html.trim()}\n</body>\n</html>\n`
  return { html, device: template.device, name: template.name }
}

/** 取一个交互模式的骨架与用法说明（供 dsh_html_style action=interaction）。 */
export function interactionDocument(cwd: string, styleId: string, interactionId: string): {
  name: string
  category: string
  requiresScript: boolean
  rootAttr: string
  requiredStructure: string[]
  requiredAttrs: string[]
  api: string
  classes: string[]
  skeletonHtml: string
} | null {
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) return null
  const entry = style.interactions.catalog[interactionId]
  if (!entry) return null
  return {
    name: entry.name,
    category: entry.category,
    requiresScript: entry.requiresScript,
    rootAttr: entry.rootAttr,
    requiredStructure: entry.requiredStructure ?? [],
    requiredAttrs: entry.requiredAttrs ?? [],
    api: entry.api ?? '',
    classes: entry.classes ?? [],
    skeletonHtml: entry.skeletonHtml ?? '',
  }
}
