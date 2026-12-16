/**
 * 服务端主题映射层（方案 2）：把页面自身硬编码的皮肤值（颜色 / 字体 / 圆角 / 阴影）
 * 映射到当前设计风格的 --ts-* 变量，生成一个后置覆盖块
 * `<style id="dsh-theme-map" data-dsh-theme-map="1" ...>`。
 *
 * 约束：
 *  - 不修改页面原有 CSS：覆盖规则沿用原选择器与 @media 上下文，书写位置更靠后，
 *    同优先级时后者生效；整块可移除（`dsh_html_style action=unmap` / 切自由发挥）。
 *  - 只映射白名单皮肤属性：color、background(-color)、border 系列 / outline 系列、
 *    border-radius、font-family、box-shadow。布局、宽高、间距、字号一律不动。
 *  - 跳过已有 var()、渐变 / 图片、半透明颜色、SVG 与图表选择器、@keyframes。
 *  - 内联 style 无法被普通规则覆盖：给元素加 `data-dsh-tm` 标记，用属性选择器 +
 *    !important 覆盖；移除映射时一并去掉标记，恢复原页面。
 *  - 纯函数、无 IO、确定性：同一 HTML + 同一组 vars 输出逐字节一致。
 */

export interface ThemeMapTarget {
  styleId: string
  /** 目标风格可用的 CSS 变量名（manifest.vars），用于挑选实际存在的语义变量。 */
  vars: readonly string[]
}

export interface ThemeMapSkip {
  selector: string
  prop: string
  value: string
  reason: string
}

export interface ThemeMapMeta {
  styleId: string
  mapped: number
  skipped: number
}

export interface ThemeMapApplyResult {
  html: string
  applied: boolean
  mapped: number
  skipped: number
  skips: ThemeMapSkip[]
  css: string
}

const MAP_STYLE_RE =
  /\n?<style\b[^>]*(?:\bid\s*=\s*["']dsh-theme-map["']|data-dsh-theme-map)[^>]*>[\s\S]*?<\/style\s*>\n?/gi
const MAP_OPEN_RE = /<style\b[^>]*(?:\bid\s*=\s*["']dsh-theme-map["']|data-dsh-theme-map)[^>]*>/i
const INLINE_ATTR_RE = /\s+data-dsh-tm\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi
const INLINE_ATTR = 'data-dsh-tm'

/** 删除主题映射覆盖块与内联标记属性，返回页面原始字节（除空白外）。 */
export function stripThemeMap(html: string): string {
  return html.replace(MAP_STYLE_RE, '').replace(INLINE_ATTR_RE, '')
}

/** 读取页面里的主题映射元数据（不存在返回 null）。 */
export function readThemeMap(html: string): ThemeMapMeta | null {
  const open = MAP_OPEN_RE.exec(html)
  if (!open) return null
  const tag = open[0]
  const styleId = /\bdata-style\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? ''
  const mapped = Number(/\bdata-mapped\s*=\s*["'](\d+)["']/i.exec(tag)?.[1] ?? '0')
  const skipped = Number(/\bdata-skipped\s*=\s*["'](\d+)["']/i.exec(tag)?.[1] ?? '0')
  return {
    styleId,
    mapped: Number.isFinite(mapped) ? mapped : 0,
    skipped: Number.isFinite(skipped) ? skipped : 0,
  }
}

// ---------------------------------------------------------------------------
// 语义角色 → 变量候选（按顺序取目标风格 manifest 中实际存在的第一个）
// ---------------------------------------------------------------------------

const ROLE_VARS: Record<string, string[]> = {
  'bg-canvas': ['--ts-color-bg-canvas', '--ts-color-bg-surface'],
  'bg-surface': ['--ts-color-bg-surface', '--ts-color-bg-raised', '--ts-color-bg-canvas'],
  'bg-sunken': ['--ts-color-bg-sunken', '--ts-color-bg-canvas', '--ts-color-bg-surface'],
  'bg-inverse': ['--ts-color-bg-inverse', '--ts-color-text-primary', '--ts-color-bg-surface'],
  'text-primary': ['--ts-color-text-primary'],
  'text-secondary': ['--ts-color-text-secondary', '--ts-color-text-primary'],
  'text-muted': ['--ts-color-text-muted', '--ts-color-text-secondary', '--ts-color-text-primary'],
  'text-inverse': ['--ts-color-text-inverse', '--ts-color-text-primary'],
  'text-link': ['--ts-color-text-link', '--ts-color-action-primary'],
  'text-action': ['--ts-color-action-primary-text', '--ts-color-text-inverse', '--ts-color-action-primary'],
  'border-subtle': ['--ts-color-border-subtle', '--ts-color-border-default'],
  'border-default': ['--ts-color-border-default', '--ts-color-border-strong'],
  'border-strong': ['--ts-color-border-strong', '--ts-color-border-default'],
  'border-focus': ['--ts-color-border-focus', '--ts-color-action-primary'],
  'action-primary': ['--ts-color-action-primary', '--ts-color-text-link'],
  'action-danger': ['--ts-color-action-danger', '--ts-color-status-danger'],
  'status-success': ['--ts-color-status-success'],
  'status-success-bg': ['--ts-color-status-success-bg', '--ts-color-bg-sunken'],
  'status-warning': ['--ts-color-status-warning'],
  'status-warning-bg': ['--ts-color-status-warning-bg', '--ts-color-bg-sunken'],
  'status-danger': ['--ts-color-status-danger'],
  'status-danger-bg': ['--ts-color-status-danger-bg', '--ts-color-bg-sunken'],
  'status-info': ['--ts-color-status-info'],
  'status-info-bg': ['--ts-color-status-info-bg', '--ts-color-bg-sunken'],
  'accent-bg': ['--ts-color-action-ghost-hover', '--ts-color-bg-sunken'],
  'font-sans': ['--ts-font-sans', '--ts-font-display'],
  'font-display': ['--ts-font-display', '--ts-font-sans'],
  'font-mono': ['--ts-font-mono', '--ts-font-sans'],
  'radius-none': ['--ts-radius-none'],
  'radius-sm': ['--ts-radius-sm', '--ts-radius-md'],
  'radius-md': ['--ts-radius-md', '--ts-radius-sm', '--ts-radius-lg'],
  'radius-lg': ['--ts-radius-lg', '--ts-radius-md', '--ts-radius-xl'],
  'radius-xl': ['--ts-radius-xl', '--ts-radius-lg'],
  'radius-full': ['--ts-radius-full', '--ts-radius-xl'],
  'shadow-sm': ['--ts-shadow-sm', '--ts-shadow-md'],
  'shadow-md': ['--ts-shadow-md', '--ts-shadow-sm', '--ts-shadow-lg'],
  'shadow-lg': ['--ts-shadow-lg', '--ts-shadow-md'],
}

function resolveRole(role: string, vars: Set<string>): string | null {
  for (const name of ROLE_VARS[role] ?? []) {
    if (vars.has(name)) return `var(${name})`
  }
  return null
}

// ---------------------------------------------------------------------------
// 轻量 CSS 解析：保留选择器与 @media 等嵌套上下文（与 cssParse.ts 的扁平声明解析不同）
// ---------------------------------------------------------------------------

interface CssDecl {
  prop: string
  value: string
  important: boolean
}

interface CssRule {
  selector: string
  atContexts: string[]
  declarations: CssDecl[]
}

interface EmittedRule {
  selector: string
  atContexts: string[]
  body: string
}

const GROUP_AT_RULES = new Set(['media', 'supports', 'container', 'layer'])

function skipWsAndComments(s: string, i: number, end: number): number {
  while (i < end) {
    const ch = s[i]!
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      i++
      continue
    }
    if (ch === '/' && s[i + 1] === '*') {
      const close = s.indexOf('*/', i + 2)
      i = close === -1 || close + 2 > end ? end : close + 2
      continue
    }
    break
  }
  return i
}

function findBlockEnd(s: string, open: number, end: number): number {
  let depth = 0
  let quote = ''
  for (let i = open; i < end; i++) {
    const ch = s[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '/' && s[i + 1] === '*') {
      const close = s.indexOf('*/', i + 2)
      i = close === -1 ? end : close + 1
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return end - 1
}

function parseCssDeclarations(body: string): CssDecl[] {
  const out: CssDecl[] = []
  let i = 0
  while (i < body.length) {
    i = skipWsAndComments(body, i, body.length)
    if (i >= body.length) break
    const start = i
    let depth = 0
    let quote = ''
    while (i < body.length) {
      const ch = body[i]!
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = ''
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        i++
        continue
      }
      if (ch === '/' && body[i + 1] === '*') {
        const close = body.indexOf('*/', i + 2)
        i = close === -1 ? body.length : close + 2
        continue
      }
      if (ch === '(') depth++
      else if (ch === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (ch === ';' || ch === '{')) break
      i++
    }
    if (i < body.length && body[i] === '{') {
      // 嵌套规则（CSS Nesting）：整块跳过，只保留同层声明。
      i = findBlockEnd(body, i, body.length) + 1
      continue
    }
    const segment = body.slice(start, i).replace(/\/\*[\s\S]*?\*\//g, ' ').trim()
    if (i < body.length && body[i] === ';') i++
    if (!segment) continue
    const colon = segment.indexOf(':')
    if (colon <= 0) continue
    const prop = segment.slice(0, colon).trim().toLowerCase()
    let value = segment.slice(colon + 1).trim()
    if (!prop || !value) continue
    let important = false
    const imp = /!\s*important\s*$/i.exec(value)
    if (imp) {
      important = true
      value = value.slice(0, imp.index).trim()
    }
    if (!value) continue
    out.push({ prop, value, important })
  }
  return out
}

function parseCssRules(css: string, atContexts: string[] = [], out: CssRule[] = []): CssRule[] {
  const end = css.length
  let i = 0
  while (i < end) {
    i = skipWsAndComments(css, i, end)
    if (i >= end) break
    const preludeStart = i
    let depth = 0
    let quote = ''
    while (i < end) {
      const ch = css[i]!
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = ''
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        i++
        continue
      }
      if (ch === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2)
        i = close === -1 ? end : close + 2
        continue
      }
      if (ch === '(') depth++
      else if (ch === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (ch === '{' || ch === ';')) break
      i++
    }
    if (i >= end) break
    const prelude = css.slice(preludeStart, i).replace(/\/\*[\s\S]*?\*\//g, ' ').trim()
    if (css[i] === ';') {
      // 无块 at-rule（@import / @charset 等）：直接跳过
      i++
      continue
    }
    const blockEnd = findBlockEnd(css, i, end)
    const body = css.slice(i + 1, blockEnd)
    i = blockEnd + 1
    if (!prelude) continue
    if (prelude.startsWith('@')) {
      const atName = (/^@([\w-]+)/.exec(prelude)?.[1] ?? '').toLowerCase()
      if (GROUP_AT_RULES.has(atName)) parseCssRules(body, [...atContexts, prelude], out)
      // @keyframes / @font-face / @page 等整体跳过
      continue
    }
    const declarations = parseCssDeclarations(body)
    if (declarations.length) out.push({ selector: prelude, atContexts, declarations })
  }
  return out
}

// ---------------------------------------------------------------------------
// 颜色解析与语义分类
// ---------------------------------------------------------------------------

interface Rgb {
  r: number
  g: number
  b: number
}

interface ParsedColor {
  rgb: Rgb
  alpha: number
}

interface Hsl {
  h: number
  s: number
  l: number
}

/** 常见 CSS 命名色（够覆盖 AI 生成页面里的基础写法；其余命名色按不支持跳过）。 */
const NAMED_HEX: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  red: '#ff0000',
  maroon: '#800000',
  green: '#008000',
  lime: '#00ff00',
  olive: '#808000',
  blue: '#0000ff',
  navy: '#000080',
  teal: '#008080',
  aqua: '#00ffff',
  cyan: '#00ffff',
  orange: '#ffa500',
  yellow: '#ffff00',
  purple: '#800080',
  fuchsia: '#ff00ff',
  magenta: '#ff00ff',
  pink: '#ffc0cb',
}

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, n))
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 360) + 360) % 360 / 360
  if (s === 0) {
    const v = Math.round(l * 255)
    return { r: v, g: v, b: v }
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const channel = (t: number): number => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return {
    r: Math.round(channel(hh + 1 / 3) * 255),
    g: Math.round(channel(hh) * 255),
    b: Math.round(channel(hh - 1 / 3) * 255),
  }
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
  else if (max === gn) h = ((bn - rn) / d + 2) * 60
  else h = ((rn - gn) / d + 4) * 60
  return { h: (h + 360) % 360, s, l }
}

function parseCssColor(input: string): ParsedColor | null {
  let value = input.trim().toLowerCase()
  const named = NAMED_HEX[value]
  if (named) value = named
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    if (!/^[0-9a-f]+$/.test(hex) || ![3, 4, 6, 8].includes(hex.length)) return null
    const parse = (part: string): number => parseInt(part, 16)
    if (hex.length === 3 || hex.length === 4) {
      const r = parse(hex[0]! + hex[0]!)
      const g = parse(hex[1]! + hex[1]!)
      const b = parse(hex[2]! + hex[2]!)
      const alpha = hex.length === 4 ? parse(hex[3]! + hex[3]!) / 255 : 1
      return { rgb: { r, g, b }, alpha }
    }
    const r = parse(hex.slice(0, 2))
    const g = parse(hex.slice(2, 4))
    const b = parse(hex.slice(4, 6))
    const alpha = hex.length === 8 ? parse(hex.slice(6, 8)) / 255 : 1
    return { rgb: { r, g, b }, alpha }
  }
  const fn = /^(rgba?|hsla?)\(([\s\S]*)\)$/.exec(value)
  if (!fn) return null
  const args = fn[2]!.replace(/\//g, ' ').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (args.length < 3 || args.length > 4) return null
  const parseAlpha = (token: string | undefined): number => {
    if (!token) return 1
    const n = token.endsWith('%') ? Number(token.slice(0, -1)) / 100 : Number(token)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : NaN
  }
  if (fn[1]!.startsWith('rgb')) {
    const channel = (token: string): number | null => {
      if (token.endsWith('%')) {
        const p = Number(token.slice(0, -1))
        return Number.isFinite(p) ? clamp255(p * 2.55) : null
      }
      const n = Number(token)
      return Number.isFinite(n) ? clamp255(n) : null
    }
    const r = channel(args[0]!)
    const g = channel(args[1]!)
    const b = channel(args[2]!)
    const alpha = parseAlpha(args[3])
    if (r === null || g === null || b === null || !Number.isFinite(alpha)) return null
    return { rgb: { r, g, b }, alpha }
  }
  const hue = Number(args[0]!.replace(/deg$/, ''))
  const satToken = args[1]!
  const ligToken = args[2]!
  const sat = satToken.endsWith('%') ? Number(satToken.slice(0, -1)) / 100 : Number(satToken) / 100
  const lig = ligToken.endsWith('%') ? Number(ligToken.slice(0, -1)) / 100 : Number(ligToken) / 100
  const alpha = parseAlpha(args[3])
  if (!Number.isFinite(hue) || !Number.isFinite(sat) || !Number.isFinite(lig) || !Number.isFinite(alpha)) return null
  return {
    rgb: hslToRgb(hue, Math.max(0, Math.min(1, sat)), Math.max(0, Math.min(1, lig))),
    alpha,
  }
}

/** 颜色饱和度低于此值按中性灰处理（避免把略带冷调的灰误判为品牌蓝）。 */
const NEUTRAL_SATURATION = 0.2

type ColorKind = 'text' | 'bg' | 'border'
type HueFamily = 'danger' | 'warning' | 'success' | 'info' | 'accent'

function hueFamily(h: number): HueFamily {
  if (h >= 345 || h < 18) return 'danger'
  if (h < 70) return 'warning'
  if (h < 165) return 'success'
  if (h < 255) return 'info'
  return 'accent'
}

function classifyColor(parsed: ParsedColor, kind: ColorKind, selector: string): string {
  const hsl = rgbToHsl(parsed.rgb)
  const buttonLike = isButtonLike(selector)
  // 深色低饱和（如带冷调的近黑 #1f2430）按中性色处理，避免被误判成“链接蓝/品牌色”。
  const neutral = hsl.s < NEUTRAL_SATURATION || (hsl.l <= 0.35 && hsl.s < 0.4)
  if (neutral) {
    if (kind === 'bg') {
      if (hsl.l <= 0.25) return 'bg-inverse'
      if (hsl.l >= 0.975) return isRootLike(selector) ? 'bg-canvas' : 'bg-surface'
      if (hsl.l >= 0.88) return isRootLike(selector) ? 'bg-canvas' : 'bg-sunken'
      if (hsl.l >= 0.45) return 'bg-sunken'
      return 'bg-inverse'
    }
    if (kind === 'text') {
      if (buttonLike && hsl.l >= 0.8) return 'text-action'
      if (hsl.l <= 0.28) return 'text-primary'
      if (hsl.l <= 0.52) return 'text-secondary'
      if (hsl.l <= 0.78) return 'text-muted'
      return 'text-inverse'
    }
    if (hsl.l >= 0.94) return 'border-subtle'
    if (hsl.l >= 0.82) return 'border-default'
    return 'border-strong'
  }
  const family = hueFamily(hsl.h)
  if (kind === 'bg') {
    if (hsl.l >= 0.86) {
      if (family === 'danger') return 'status-danger-bg'
      if (family === 'warning') return 'status-warning-bg'
      if (family === 'success') return 'status-success-bg'
      if (family === 'info') return 'status-info-bg'
      return 'accent-bg'
    }
    if (family === 'danger') return buttonLike ? 'action-danger' : 'status-danger'
    if (family === 'warning') return 'status-warning'
    if (family === 'success') return 'status-success'
    return 'action-primary'
  }
  if (kind === 'text') {
    if (family === 'danger') return 'status-danger'
    if (family === 'warning') return 'status-warning'
    if (family === 'success') return 'status-success'
    return 'text-link'
  }
  if (family === 'danger') return 'status-danger'
  if (family === 'warning') return 'status-warning'
  if (family === 'success') return 'status-success'
  return 'border-focus'
}

// ---------------------------------------------------------------------------
// 选择器上下文判断
// ---------------------------------------------------------------------------

function lastCompound(part: string): string {
  const tokens = part.trim().split(/[\s>+~]+/).filter(Boolean)
  return tokens[tokens.length - 1] ?? ''
}

function isRootLike(selector: string): boolean {
  return selector.split(',').some((part) => {
    const last = lastCompound(part)
    return last === ':root' || /^(?:html|body)(?:$|[.:#\[])/i.test(last)
  })
}

function isHeadingSelector(selector: string): boolean {
  return (
    /(?:^|[\s,>+~])(?:h[1-6])(?=$|[\s,>+~.:#\[])/i.test(selector) ||
    /(?:^|[\s,>+~.#:_-])(?:title|heading|headline)(?=$|[\s,>+~.#:_-])/i.test(selector)
  )
}

function isMonoSelector(selector: string): boolean {
  return /(?:^|[\s,>+~.#:_-])(?:code|pre|kbd|samp|mono|terminal)(?=$|[\s,>+~.#:_-])/i.test(selector)
}

function isButtonLike(selector: string): boolean {
  return /(?:^|[\s,>+~.#:_-])(?:btn|button|cta)(?=$|[\s,>+~.#:_-])/i.test(selector)
}

// ---------------------------------------------------------------------------
// 值映射
// ---------------------------------------------------------------------------

interface MapContext {
  vars: Set<string>
  selector: string
  skips: ThemeMapSkip[]
  /** 页面自定义 CSS 变量（--brand 等）按主要使用场景推断的颜色类型。 */
  varKinds?: Map<string, ColorKind>
}

interface MapStats {
  mapped: number
  skipped: number
  skips: ThemeMapSkip[]
}

function addSkip(stats: MapStats, ctx: MapContext, prop: string, value: string, reason: string): void {
  stats.skipped++
  if (stats.skips.length < 50) {
    ctx.skips.push({ selector: ctx.selector.slice(0, 160), prop, value: value.slice(0, 120), reason })
  }
}

/** 顶层空白分 token（括号与引号内不拆）。 */
function splitTopLevelSpaces(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && /\s/.test(ch)) {
      const token = value.slice(start, i).trim()
      if (token) out.push(token)
      start = i + 1
    }
  }
  const last = value.slice(start).trim()
  if (last) out.push(last)
  return out
}

/** 顶层逗号分 token（括号与引号内不拆）。 */
function splitTopLevelCommas(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && ch === ',') {
      out.push(value.slice(start, i))
      start = i + 1
    }
  }
  out.push(value.slice(start))
  return out
}

/** 从 open（指向 '('）找到配对的 ')'；不配对返回 -1。 */
function findMatchingParen(value: string, open: number): number {
  let depth = 0
  let quote = ''
  for (let i = open; i < value.length; i++) {
    const ch = value[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** 取字符串首个顶层 token（遇到空白即止，括号内空白不断）。 */
function firstTopLevelToken(value: string): string {
  const trimmed = value.trimStart()
  let depth = 0
  let quote = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0 && /\s/.test(ch)) return trimmed.slice(0, i)
  }
  return trimmed
}

const IGNORED_KEYWORDS =
  /^(?:transparent|currentcolor|inherit|initial|unset|revert|revert-layer|none|auto|normal)$/i

function looksLikeColor(token: string): boolean {
  const t = token.trim().toLowerCase()
  if (!t) return false
  if (t.startsWith('#')) return true
  if (/^(?:rgba?|hsla?)\(/.test(t)) return true
  return Object.prototype.hasOwnProperty.call(NAMED_HEX, t)
}

/** 映射单个颜色 token；返回 null 表示未映射（保持原值或已记录跳过）。 */
function mapColorToken(token: string, kind: ColorKind, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  if (/var\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (/url\(/i.test(trimmed)) {
    addSkip(stats, ctx, prop, trimmed, 'gradient-or-image')
    return null
  }
  const parsed = parseCssColor(trimmed)
  if (!parsed) {
    addSkip(stats, ctx, prop, trimmed, 'unsupported-color')
    return null
  }
  // 近乎全透明：保持原值（如 transparent 遮罩），不计入映射也不计跳过。
  if (parsed.alpha <= 0.02) return null
  const role = classifyColor(parsed, kind, ctx.selector)
  const resolved = resolveRole(role, ctx.vars)
  if (!resolved) {
    addSkip(stats, ctx, prop, trimmed, 'no-token')
    return null
  }
  if (parsed.alpha < 0.999) {
    // 半透明颜色：用 color-mix 把风格变量按原透明度混回透明，保留透明叠层效果。
    const pct = Math.max(1, Math.round(parsed.alpha * 100))
    return `color-mix(in srgb, ${resolved} ${pct}%, transparent)`
  }
  return resolved
}

function mapColorValue(value: string, kind: ColorKind, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (/var\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (/gradient\(/i.test(trimmed)) {
    const res = mapGradientValue(trimmed, kind, ctx, stats, prop)
    return res.ok && res.changed ? res.value : null
  }
  if (/url\(/i.test(trimmed)) {
    addSkip(stats, ctx, prop, trimmed, 'gradient-or-image')
    return null
  }
  return mapColorToken(trimmed, kind, ctx, stats, prop)
}

/** 渐变函数内的颜色停止点：替换颜色值，保留角度/方向/位置与 var() 引用。 */
function mapGradientStops(
  inner: string,
  kind: ColorKind,
  ctx: MapContext,
  stats: MapStats,
  prop: string,
): { ok: boolean; changed: boolean; value: string } {
  let ok = true
  let changed = false
  const segments = splitTopLevelCommas(inner).map((segment) => {
    const trimmed = segment.trim()
    if (!trimmed) return ''
    const token = firstTopLevelToken(trimmed)
    if (!token) return trimmed
    // 页面自定义变量引用保持原样（它们自己的声明会被单独映射）。
    if (/^(?:var|env)\(/i.test(token)) return trimmed
    if (/^(?:transparent|currentcolor)$/i.test(token)) return trimmed
    if (!looksLikeColor(token)) {
      // 方向/形状等关键字直接跳过；无法识别的颜色函数则整段放弃映射。
      if (/^(?:color-mix|hwb|lab|lch|oklab|oklch|color|light-dark|color-contrast)\(/i.test(token)) ok = false
      return trimmed
    }
    const mapped = mapColorToken(token, kind, ctx, stats, prop)
    if (!mapped) {
      ok = false
      return trimmed
    }
    changed = true
    return mapped + trimmed.slice(token.length)
  })
  return { ok, changed, value: segments.filter((s) => s !== '').join(', ') }
}

/** 映射字符串中所有 linear/radial/conic-gradient(...) 内的颜色。 */
function mapGradientValue(
  value: string,
  kind: ColorKind,
  ctx: MapContext,
  stats: MapStats,
  prop: string,
): { ok: boolean; changed: boolean; value: string } {
  const re = /((?:repeating-)?(?:linear|radial|conic)-gradient)\(/gi
  let out = ''
  let last = 0
  let changed = false
  let ok = true
  let found = false
  let m: RegExpExecArray | null
  while ((m = re.exec(value))) {
    const open = m.index + m[0].length - 1
    const close = findMatchingParen(value, open)
    if (close === -1) return { ok: false, changed: false, value }
    found = true
    out += value.slice(last, m.index) + m[1] + '('
    const res = mapGradientStops(value.slice(open + 1, close), kind, ctx, stats, prop)
    if (!res.ok) ok = false
    if (res.changed) changed = true
    out += res.value + ')'
    last = close + 1
    re.lastIndex = close + 1
  }
  out += value.slice(last)
  if (!found) return { ok: true, changed: false, value }
  return { ok, changed, value: out }
}

function mapBackgroundLayer(
  layer: string,
  ctx: MapContext,
  stats: MapStats,
  prop: string,
): { ok: boolean; changed: boolean; value: string } {
  if (/url\(/i.test(layer)) {
    addSkip(stats, ctx, prop, layer, 'gradient-or-image')
    return { ok: false, changed: false, value: layer }
  }
  if (/gradient\(/i.test(layer)) return mapGradientValue(layer, 'bg', ctx, stats, prop)
  const tokens = splitTopLevelSpaces(layer)
  let changed = false
  let ok = true
  const out = tokens.map((token) => {
    if (/^(?:transparent|currentcolor)$/i.test(token)) return token
    // 非渐变的 background 简写里的 var() 整条保持原样，避免只改一半。
    if (/var\(/i.test(token)) {
      ok = false
      return token
    }
    if (!looksLikeColor(token)) return token
    const mapped = mapColorToken(token, 'bg', ctx, stats, prop)
    if (mapped) {
      changed = true
      return mapped
    }
    ok = false
    return token
  })
  return { ok, changed, value: out.join(' ') }
}

/** background / background-image：逐层处理渐变与纯色，含 url() 或无法映射的颜色则整条不覆盖。 */
function mapBackgroundLayers(value: string, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (!/gradient\(/i.test(trimmed) && /var\(/i.test(trimmed)) return null
  const layers = splitTopLevelCommas(trimmed)
  let changed = false
  let ok = true
  const out = layers.map((layer) => {
    const res = mapBackgroundLayer(layer.trim(), ctx, stats, prop)
    if (!res.ok) ok = false
    if (res.changed) changed = true
    return res.value
  })
  if (!ok || !changed) return null
  return out.join(', ')
}

/** border / border-*-color / outline 等：只替换颜色 token，保留宽度/线型。 */
function mapBorderValue(value: string, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (/var\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (/gradient\(|url\(/i.test(trimmed)) {
    addSkip(stats, ctx, prop, trimmed, 'gradient-or-image')
    return null
  }
  const tokens = splitTopLevelSpaces(trimmed)
  let mappedAny = false
  let aborted = false
  const out = tokens.map((token) => {
    if (aborted) return token
    if (/^(?:transparent|currentcolor)$/i.test(token)) return token
    if (!looksLikeColor(token)) return token
    const mapped = mapColorToken(token, 'border', ctx, stats, prop)
    if (mapped) {
      mappedAny = true
      return mapped
    }
    aborted = true
    return token
  })
  if (!mappedAny || aborted) return null
  return out.join(' ')
}

function radiusRole(px: number): string {
  if (px <= 7) return 'radius-sm'
  if (px <= 13) return 'radius-md'
  if (px <= 19) return 'radius-lg'
  if (px <= 30) return 'radius-xl'
  return 'radius-full'
}

function mapRadiusValue(value: string, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (/var\(|calc\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (trimmed.includes('%')) {
    addSkip(stats, ctx, prop, trimmed, 'percent-radius')
    return null
  }
  if (trimmed.includes('/')) {
    addSkip(stats, ctx, prop, trimmed, 'elliptical-radius')
    return null
  }
  const tokens = splitTopLevelSpaces(trimmed)
  let mappedAny = false
  let failed = false
  const out = tokens.map((token) => {
    const m = /^(-?\d*\.?\d+)(px|rem|em)?$/i.exec(token)
    if (!m) {
      failed = true
      return token
    }
    const raw = Number(m[1]!)
    if (!Number.isFinite(raw) || raw < 0) {
      failed = true
      return token
    }
    const unit = (m[2] ?? 'px').toLowerCase()
    const px = unit === 'px' ? raw : raw * 16
    if (px === 0) return '0'
    const resolved = resolveRole(radiusRole(px), ctx.vars)
    if (!resolved) {
      failed = true
      return token
    }
    mappedAny = true
    return resolved
  })
  if (failed || !mappedAny) {
    if (failed) addSkip(stats, ctx, prop, trimmed, 'unsupported-radius')
    return null
  }
  return out.join(' ')
}

function shadowBlur(value: string): number | null {
  // 去掉颜色函数与 hex，避免把 rgba(0,0,0,.08) 里的数字当长度。
  const cleaned = value
    .replace(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi, ' ')
    .replace(/#[0-9a-f]{3,8}\b/gi, ' ')
  const layers = cleaned.split(',').map((s) => s.trim()).filter(Boolean)
  let found = false
  let maxBlur = 0
  for (const layer of layers) {
    const lengths: number[] = []
    for (const m of layer.matchAll(/(?<![\w.-])(-?\d*\.?\d+)(px|rem|em)?(?![\w.-])/gi)) {
      const unit = (m[2] ?? '').toLowerCase()
      if (unit === '%') continue
      const n = Number(m[1])
      if (!Number.isFinite(n)) continue
      // 无单位只认 0（偏移量常写 0；其它无单位值不是合法长度）。
      if (!unit && n !== 0) continue
      lengths.push(Math.abs(unit === 'px' || !unit ? n : n * 16))
    }
    if (lengths.length === 0) continue
    found = true
    if (lengths.length >= 3) maxBlur = Math.max(maxBlur, lengths[2]!)
  }
  return found ? maxBlur : null
}

function mapShadowValue(value: string, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (/var\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  if (/\binset\b/i.test(trimmed)) {
    addSkip(stats, ctx, prop, trimmed, 'inset-shadow')
    return null
  }
  const blur = shadowBlur(trimmed)
  if (blur === null) {
    addSkip(stats, ctx, prop, trimmed, 'unsupported-shadow')
    return null
  }
  const role = blur <= 4 ? 'shadow-sm' : blur <= 20 ? 'shadow-md' : 'shadow-lg'
  const resolved = resolveRole(role, ctx.vars)
  if (!resolved) {
    addSkip(stats, ctx, prop, trimmed, 'no-token')
    return null
  }
  return resolved
}

function isSerifFamily(value: string): boolean {
  const families = value.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
  const last = families[families.length - 1] ?? ''
  if (last === 'serif') return true
  return /(?:georgia|times|songti|simsun|noto serif|source han serif|playfair|merriweather)/i.test(value)
}

function mapFontFamilyValue(value: string, ctx: MapContext, stats: MapStats, prop: string): string | null {
  const trimmed = value.trim()
  if (/var\(/i.test(trimmed)) return null
  if (IGNORED_KEYWORDS.test(trimmed)) return null
  let role = 'font-sans'
  if (isMonoSelector(ctx.selector) || /monospace|ui-monospace|menlo|consolas|monaco|sf\s*mono|fira\s*code|jetbrains|source\s*code|courier/i.test(trimmed)) {
    role = 'font-mono'
  } else if (isHeadingSelector(ctx.selector) || isSerifFamily(trimmed)) {
    role = 'font-display'
  }
  const resolved = resolveRole(role, ctx.vars)
  if (!resolved) {
    addSkip(stats, ctx, prop, trimmed, 'no-token')
    return null
  }
  return resolved
}

const BORDER_PROP_RE =
  /^(?:border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?)$/
const RADIUS_PROP_RE = /^border(?:-[a-z]+)*-radius$/
const TEXT_COLOR_PROPS = new Set([
  'color',
  'fill',
  'stroke',
  'text-decoration-color',
  '-webkit-text-fill-color',
  'caret-color',
])
const BG_COLOR_PROPS = new Set(['background-color', 'stop-color', 'flood-color', 'accent-color'])

/** 按声明属性判断颜色使用场景（用于推断页面自定义变量的主用途）。 */
function kindForProp(prop: string): ColorKind | null {
  if (TEXT_COLOR_PROPS.has(prop)) return 'text'
  if (BG_COLOR_PROPS.has(prop) || prop === 'background' || prop === 'background-image') return 'bg'
  if (/^border|^outline|^column-rule/.test(prop)) return 'border'
  return null
}

/** 没有被引用的自定义变量：按颜色明度猜主用途（亮色更像背景，暗色更像文字）。 */
function inferCustomVarKind(value: string): ColorKind {
  const parsed = parseCssColor(value.trim())
  if (!parsed) return 'bg'
  const { l } = rgbToHsl(parsed.rgb)
  if (l <= 0.35) return 'text'
  return 'bg'
}

function mapDeclaration(decl: CssDecl, ctx: MapContext, stats: MapStats): string | null {
  const prop = decl.prop
  // 页面自定义 CSS 变量：只映射实色（可带透明度）声明，引用 var()/渐变/图片的跳过。
  if (prop.startsWith('--')) {
    if (prop.startsWith('--ts-')) return null
    const trimmed = decl.value.trim()
    if (!trimmed || /var\(|gradient\(|url\(/i.test(trimmed) || IGNORED_KEYWORDS.test(trimmed)) return null
    const kind = ctx.varKinds?.get(prop) ?? inferCustomVarKind(trimmed)
    return mapColorToken(trimmed, kind, ctx, stats, prop)
  }
  if (prop === 'color' || TEXT_COLOR_PROPS.has(prop)) return mapColorValue(decl.value, 'text', ctx, stats, prop)
  if (BG_COLOR_PROPS.has(prop)) return mapColorValue(decl.value, 'bg', ctx, stats, prop)
  if (prop === 'background') return mapBackgroundLayers(decl.value, ctx, stats, prop)
  if (prop === 'background-image') return mapBackgroundLayers(decl.value, ctx, stats, prop)
  if (prop === 'box-shadow') return mapShadowValue(decl.value, ctx, stats, prop)
  if (prop === 'font-family') return mapFontFamilyValue(decl.value, ctx, stats, prop)
  if (RADIUS_PROP_RE.test(prop)) return mapRadiusValue(decl.value, ctx, stats, prop)
  if (BORDER_PROP_RE.test(prop)) return mapBorderValue(decl.value, ctx, stats, prop)
  return null
}

// ---------------------------------------------------------------------------
// HTML 扫描：<style> 源、内联 style 标签
// ---------------------------------------------------------------------------

function maskRegion(text: string): string {
  return text.replace(/[^\n]/g, ' ')
}

function maskScriptsAndComments(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, maskRegion)
    .replace(/<!--[\s\S]*?-->/g, maskRegion)
}

function maskNonMarkup(html: string): string {
  return maskScriptsAndComments(html).replace(/<style\b[\s\S]*?<\/style\s*>/gi, maskRegion)
}

interface StyleSource {
  start: number
  text: string
}

function styleSources(html: string): StyleSource[] {
  const masked = maskScriptsAndComments(html)
  const out: StyleSource[] = []
  for (const match of masked.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)) {
    const attrs = match[1] ?? ''
    if (
      /data-tianshu-ds\s*=|data-dsh-theme-map|data-tianshu-probe/i.test(attrs) ||
      /\bid\s*=\s*["'](?:tianshu-tokens|tianshu-components|tianshu-interactions|dsh-theme-map)["']/i.test(attrs)
    ) {
      continue
    }
    const inner = match[2] ?? ''
    const start = (match.index ?? 0) + match[0].indexOf('>') + 1
    out.push({ start, text: inner })
  }
  return out
}

interface OpenTag {
  start: number
  end: number
  tagName: string
  attrs: string
}

const SVG_TAGS = new Set([
  'svg',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'g',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'use',
  'canvas',
])

function scanOpenTags(html: string): OpenTag[] {
  const masked = maskNonMarkup(html)
  const tags: OpenTag[] = []
  let i = 0
  while (i < masked.length) {
    const lt = masked.indexOf('<', i)
    if (lt === -1) break
    const next = masked[lt + 1]
    if (!next || !/[a-zA-Z]/.test(next)) {
      i = lt + 1
      continue
    }
    let j = lt + 1
    let quote = ''
    while (j < masked.length) {
      const ch = masked[j]!
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      j++
    }
    if (j >= masked.length) break
    const text = html.slice(lt, j + 1)
    const nameMatch = /^<([a-zA-Z][\w:-]*)/.exec(text)
    if (nameMatch) {
      const name = nameMatch[1]!
      const endTrim = text.endsWith('/>') ? -2 : -1
      tags.push({
        start: lt,
        end: j + 1,
        tagName: name.toLowerCase(),
        attrs: text.slice(1 + name.length, endTrim),
      })
    }
    i = j + 1
  }
  return tags
}

/** SVG 元素的 fill / stroke / stop-color 呈现属性（不处理 none/currentColor/url()）。 */
function svgPaintAttrs(attrs: string): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = []
  for (const name of ['fill', 'stroke', 'stop-color']) {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
    if (!m) continue
    const raw = (m[1] ?? m[2] ?? '').trim()
    if (!raw) continue
    if (/^(?:none|currentcolor|transparent|inherit|initial|unset)$/i.test(raw)) continue
    if (/^(?:url|var)\(/i.test(raw)) continue
    if (!looksLikeColor(raw)) continue
    out.push({ name, value: raw })
  }
  return out
}

function buildPseudoSelector(tagName: string, className: string, id: string): string {
  const classes = className.split(/\s+/).filter(Boolean).slice(0, 4)
  return tagName + (id ? `#${id}` : '') + classes.map((c) => `.${c}`).join('')
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function findInsertPoint(html: string): number {
  const masked = maskNonMarkup(html)
  let pos = -1
  for (const m of masked.matchAll(/<\/body\s*>/gi)) pos = m.index ?? -1
  if (pos !== -1) return pos
  for (const m of masked.matchAll(/<\/html\s*>/gi)) pos = m.index ?? -1
  return pos !== -1 ? pos : html.length
}

/**
 * 统计页面自定义 CSS 变量（如 --brand）主要用在哪种属性上：
 * 颜色/文字、背景、边框。用于把变量声明映射到对应语义的 --ts-* 变量。
 */
function collectVarKinds(html: string, sources: StyleSource[]): Map<string, ColorKind> {
  const counts = new Map<string, Record<ColorKind, number>>()
  const bump = (name: string, kind: ColorKind): void => {
    let bucket = counts.get(name)
    if (!bucket) {
      bucket = { text: 0, bg: 0, border: 0 }
      counts.set(name, bucket)
    }
    bucket[kind]++
  }
  const scanValue = (value: string, prop: string): void => {
    const kind = kindForProp(prop)
    if (!kind) return
    for (const m of value.matchAll(/var\(\s*(--[A-Za-z_][\w-]*)/g)) bump(m[1]!, kind)
  }
  for (const source of sources) {
    for (const rule of parseCssRules(source.text)) {
      for (const decl of rule.declarations) {
        if (decl.prop.startsWith('--')) continue
        scanValue(decl.value, decl.prop)
      }
    }
  }
  for (const tag of scanOpenTags(html)) {
    const styleMatch = /(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag.attrs)
    if (!styleMatch) continue
    const styleValue = styleMatch[1] ?? styleMatch[2] ?? ''
    for (const decl of parseCssDeclarations(styleValue)) {
      if (decl.prop.startsWith('--')) continue
      scanValue(decl.value, decl.prop)
    }
  }
  const out = new Map<string, ColorKind>()
  for (const [name, bucket] of counts) {
    let best: ColorKind = 'text'
    let max = -1
    for (const kind of ['text', 'bg', 'border'] as const) {
      if (bucket[kind] > max) {
        max = bucket[kind]
        best = kind
      }
    }
    out.set(name, best)
  }
  return out
}

// ---------------------------------------------------------------------------
// 对外入口：buildThemeMap / applyThemeMap
// ---------------------------------------------------------------------------

/** 只生成覆盖 CSS 与统计，不改 HTML（供测试与「仅预览」场景复用）。 */
export function buildThemeMap(html: string, target: ThemeMapTarget): { css: string; mapped: number; skipped: number; skips: ThemeMapSkip[] } {
  const vars = new Set(target.vars)
  const stats: MapStats = { mapped: 0, skipped: 0, skips: [] }
  const emitted: EmittedRule[] = []
  const sources = styleSources(html)
  const varKinds = collectVarKinds(html, sources)

  for (const source of sources) {
    const rules = parseCssRules(source.text)
    for (const rule of rules) {
      const ctx: MapContext = { vars, selector: rule.selector, skips: stats.skips, varKinds }
      const bodyLines: string[] = []
      for (const decl of rule.declarations) {
        const mapped = mapDeclaration(decl, ctx, stats)
        if (!mapped) continue
        bodyLines.push(`${decl.prop}: ${mapped}${decl.important ? ' !important' : ''};`)
        stats.mapped++
      }
      if (bodyLines.length) {
        emitted.push({ selector: rule.selector, atContexts: rule.atContexts, body: bodyLines.join(' ') })
      }
    }
  }

  const lines: string[] = []
  for (const rule of emitted) {
    const depth = rule.atContexts.length
    for (let d = 0; d < depth; d++) lines.push(`${'  '.repeat(d)}${rule.atContexts[d]} {`)
    lines.push(`${'  '.repeat(depth)}${rule.selector} { ${rule.body} }`)
    for (let d = depth - 1; d >= 0; d--) lines.push(`${'  '.repeat(d)}}`)
  }
  return {
    css: lines.join('\n').replace(/<\/style/gi, '<\\/style'),
    mapped: stats.mapped,
    skipped: stats.skipped,
    skips: stats.skips,
  }
}

/**
 * 在页面上应用主题映射：先剥离旧覆盖块与内联标记，再重新扫描页面自身样式。
 * mapped = 0 时不注入覆盖块，只返回剥离后的 HTML（保证切风格/重算幂等）。
 */
export function applyThemeMap(html: string, target: ThemeMapTarget): ThemeMapApplyResult {
  const base = stripThemeMap(html)
  const vars = new Set(target.vars)
  const stats: MapStats = { mapped: 0, skipped: 0, skips: [] }
  const emitted: EmittedRule[] = []
  const sources = styleSources(base)
  const varKinds = collectVarKinds(base, sources)

  for (const source of sources) {
    const rules = parseCssRules(source.text)
    for (const rule of rules) {
      const ctx: MapContext = { vars, selector: rule.selector, skips: stats.skips, varKinds }
      const bodyLines: string[] = []
      for (const decl of rule.declarations) {
        const mapped = mapDeclaration(decl, ctx, stats)
        if (!mapped) continue
        bodyLines.push(`${decl.prop}: ${mapped}${decl.important ? ' !important' : ''};`)
        stats.mapped++
      }
      if (bodyLines.length) {
        emitted.push({ selector: rule.selector, atContexts: rule.atContexts, body: bodyLines.join(' ') })
      }
    }
  }

  // 内联 style 与 SVG 呈现属性（fill / stroke / stop-color）：
  // 加 data-dsh-tm 标记并用属性选择器 + !important 覆盖，原值保留。
  const edits: { at: number; insert: string }[] = []
  const inlineRules: EmittedRule[] = []
  let marker = 0
  for (const tag of scanOpenTags(base)) {
    const isSvg = SVG_TAGS.has(tag.tagName)
    const styleMatch = /(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag.attrs)
    const styleValue = styleMatch ? (styleMatch[1] ?? styleMatch[2] ?? '') : ''
    const svgAttrs = isSvg ? svgPaintAttrs(tag.attrs) : []
    if (!styleValue.trim() && svgAttrs.length === 0) continue
    const classMatch = /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag.attrs)
    const idMatch = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag.attrs)
    const pseudo = buildPseudoSelector(
      tag.tagName,
      classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : '',
      idMatch ? (idMatch[1] ?? idMatch[2] ?? '') : '',
    )
    const ctx: MapContext = { vars, selector: pseudo, skips: stats.skips, varKinds }
    const mappedDecls: string[] = []
    if (styleValue.trim()) {
      for (const decl of parseCssDeclarations(styleValue)) {
        if (decl.important) {
          addSkip(stats, ctx, decl.prop, decl.value, 'inline-important')
          continue
        }
        const mapped = mapDeclaration(decl, ctx, stats)
        if (!mapped) continue
        mappedDecls.push(`${decl.prop}: ${mapped} !important;`)
        stats.mapped++
      }
    }
    for (const attr of svgAttrs) {
      const kind: ColorKind = attr.name === 'stop-color' ? 'bg' : 'text'
      const mapped = mapColorToken(attr.value, kind, ctx, stats, attr.name)
      if (!mapped) continue
      mappedDecls.push(`${attr.name}: ${mapped} !important;`)
      stats.mapped++
    }
    if (!mappedDecls.length) continue
    marker++
    inlineRules.push({
      selector: `[${INLINE_ATTR}="${marker}"]`,
      atContexts: [],
      body: mappedDecls.join(' '),
    })
    const tagText = base.slice(tag.start, tag.end)
    const beforeClose = tagText.slice(0, -1)
    const trimmedEnd = beforeClose.replace(/\s+$/, '')
    const insertAt = trimmedEnd.endsWith('/')
      ? tag.start + trimmedEnd.length - 1
      : tag.end - 1
    edits.push({ at: insertAt, insert: ` ${INLINE_ATTR}="${marker}"` })
  }

  let out = base
  for (const edit of edits.sort((a, b) => b.at - a.at)) {
    out = out.slice(0, edit.at) + edit.insert + out.slice(edit.at)
  }

  const allRules = [...emitted, ...inlineRules]
  const lines: string[] = []
  for (const rule of allRules) {
    const depth = rule.atContexts.length
    for (let d = 0; d < depth; d++) lines.push(`${'  '.repeat(d)}${rule.atContexts[d]} {`)
    lines.push(`${'  '.repeat(depth)}${rule.selector} { ${rule.body} }`)
    for (let d = depth - 1; d >= 0; d--) lines.push(`${'  '.repeat(d)}}`)
  }
  const css = lines.join('\n').replace(/<\/style/gi, '<\\/style')

  if (stats.mapped === 0 || !css) {
    return { html: out, applied: false, mapped: 0, skipped: stats.skipped, skips: stats.skips, css: '' }
  }
  const block =
    `<style id="dsh-theme-map" data-dsh-theme-map="1" data-style="${escapeAttr(target.styleId)}" ` +
    `data-mapped="${stats.mapped}" data-skipped="${stats.skipped}">\n` +
    `/* 自动主题映射：把页面硬编码的皮肤样式指向当前设计风格变量；可用 dsh_html_style action=unmap 整块移除。 */\n` +
    `${css}\n</style>`
  const at = findInsertPoint(out)
  const htmlOut = at >= out.length ? `${out}\n${block}\n` : `${out.slice(0, at)}\n${block}\n${out.slice(at)}`
  return { html: htmlOut, applied: true, mapped: stats.mapped, skipped: stats.skipped, skips: stats.skips, css }
}
