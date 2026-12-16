/**
 * 轻量 Markdown 渲染（画布内对话用）。
 *
 * DSH 对话的助手正文由宿主渲染器输出；第三方插件不能加载宿主 Client 包，
 * 这里按 DSH 对话的排版语言实现常用子集：段落、标题、列表、引用、分割线、
 * 围栏代码块、行内代码、粗体与链接。刻意不做完整 CommonMark——
 * 只保证模型最常见的输出在浮窗里「看起来像对话」，而不是裸露的 `**` 和反引号。
 */
import * as React from 'react'

const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/g

function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  let index = 0
  let match: RegExpExecArray | null
  INLINE.lastIndex = 0
  while ((match = INLINE.exec(text)) !== null) {
    if (match.index > index) nodes.push(text.slice(index, match.index))
    const token = match[0]
    const key = `${keyPrefix}:${match.index}`
    if (token.startsWith('`')) {
      nodes.push(React.createElement('code', { key, className: 'dshc-md__code' }, token.slice(1, -1)))
    } else if (token.startsWith('**')) {
      nodes.push(React.createElement('strong', { key }, token.slice(2, -2)))
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (link) {
        nodes.push(React.createElement('a', {
          key, className: 'dshc-md__link', href: link[2], target: '_blank', rel: 'noreferrer noopener',
        }, link[1]))
      } else {
        nodes.push(token)
      }
    }
    index = match.index + token.length
  }
  if (index < text.length) nodes.push(text.slice(index))
  return nodes.length > 0 ? nodes : [text]
}

function listBlock(lines: readonly string[], ordered: boolean, key: string): React.ReactElement {
  const items = lines.map((line, index) => {
    const body = line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '')
    return React.createElement('li', { key: `${key}:${index}` }, inline(body, `${key}:${index}`))
  })
  return React.createElement(ordered ? 'ol' : 'ul', { key, className: ordered ? 'dshc-md__ol' : 'dshc-md__ul' }, items)
}

/** 把一段 Markdown 文本渲染成与 DSH 对话相近的排版。 */
export function Markdown({ text }: { text: string }): React.ReactElement {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.ReactNode[] = []
  let paragraph: string[] = []
  let index = 0

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const body = paragraph.join('\n')
    blocks.push(React.createElement('p', { key: `p:${blocks.length}`, className: 'dshc-md__p' }, inline(body, `p:${blocks.length}`)))
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index] ?? ''
    const fence = /^\s*```([\w+-]*)\s*$/.exec(line)
    if (fence) {
      flushParagraph()
      const lang = fence[1] ?? ''
      const code: string[] = []
      index += 1
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      index += 1
      blocks.push(React.createElement('pre', {
        key: `code:${blocks.length}`, className: 'dshc-md__pre', 'data-lang': lang || undefined,
      }, React.createElement('code', { className: 'dshc-md__block' }, code.join('\n'))))
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      const level = Math.min(heading[1]?.length ?? 1, 4)
      blocks.push(React.createElement(`h${level + 2}`, {
        key: `h:${blocks.length}`, className: 'dshc-md__h', 'data-level': level,
      }, inline(heading[2] ?? '', `h:${blocks.length}`)))
      index += 1
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flushParagraph()
      const ordered = /^\s*\d+\.\s+/.test(line)
      const collected: string[] = []
      while (index < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[index] ?? '')) {
        collected.push(lines[index] ?? '')
        index += 1
      }
      blocks.push(listBlock(collected, ordered, `list:${blocks.length}`))
      continue
    }
    if (/^\s*>/.test(line)) {
      flushParagraph()
      const quote: string[] = []
      while (index < lines.length && /^\s*>/.test(lines[index] ?? '')) {
        quote.push((lines[index] ?? '').replace(/^\s*>\s?/, ''))
        index += 1
      }
      blocks.push(React.createElement('blockquote', { key: `q:${blocks.length}`, className: 'dshc-md__quote' },
        inline(quote.join('\n'), `q:${blocks.length}`)))
      continue
    }
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      flushParagraph()
      blocks.push(React.createElement('hr', { key: `hr:${blocks.length}`, className: 'dshc-md__hr' }))
      index += 1
      continue
    }
    if (line.trim() === '') {
      flushParagraph()
      index += 1
      continue
    }
    paragraph.push(line)
    index += 1
  }
  flushParagraph()
  return React.createElement('div', { className: 'dshc-md' }, blocks)
}
