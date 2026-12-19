import { afterEach, describe, expect, it, vi } from 'vitest'

import { measureTextOffsetAtY, measureTopForTextOffset } from './documentProgress'

function makeRect(top: number, height: number): DOMRect {
  return {
    top,
    height,
    bottom: top + height,
    left: 0,
    right: 100,
    width: 100,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

// Simulate line-wrapped layout where every `charsPerLine` characters advance
// down by `lineHeight` pixels, and each <p> starts at a fixed vertical offset.
function mockRangeLayout(root: HTMLElement, options: { lineHeight: number; charsPerLine: number; paragraphGap: number }) {
  const paragraphs = [...root.querySelectorAll('p')]
  const paragraphTops = new Map<Element, number>()
  let cursorY = 0
  for (const p of paragraphs) {
    paragraphTops.set(p, cursorY)
    const lines = Math.max(1, Math.ceil((p.textContent?.length ?? 0) / options.charsPerLine))
    cursorY += lines * options.lineHeight + options.paragraphGap
  }

  function offsetInParagraph(p: Element, targetNode: Node, localOffset: number): number {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let sum = 0
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      if (n === targetNode) return sum + localOffset
      sum += (n.textContent ?? '').length
    }
    return sum
  }

  const original = Range.prototype.getBoundingClientRect
  Range.prototype.getBoundingClientRect = function (this: Range) {
    const startEl = this.startContainer.nodeType === Node.TEXT_NODE
      ? this.startContainer.parentElement
      : (this.startContainer as Element)
    const p = startEl?.closest('p')
    if (!p || !paragraphTops.has(p)) return makeRect(0, 0)
    const baseTop = paragraphTops.get(p) ?? 0
    const startIdx = offsetInParagraph(p, this.startContainer, this.startOffset)
    const endIdx = Math.max(startIdx + 1, offsetInParagraph(p, this.endContainer, this.endOffset))
    const startLine = Math.floor(startIdx / options.charsPerLine)
    const endLine = Math.floor((endIdx - 1) / options.charsPerLine)
    const top = baseTop + startLine * options.lineHeight
    const height = (endLine - startLine + 1) * options.lineHeight
    return makeRect(top, height)
  }
  return {
    mockRestore() {
      Range.prototype.getBoundingClientRect = original
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('documentProgress', () => {
  it('captures and restores exact character offset across reflows and highlights', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>0123456789abcdefghij</p><p>ABCDEFGHIJ0123456789</p>'

    // Mobile narrow layout: 5 chars/line, 20px line height, 10px gap.
    // Paragraph 0: 4 lines (0..80), Paragraph 1: starts at y=90 (line 0: 90..110, line 1: 110..130).
    const mobileSpy = mockRangeLayout(root, { lineHeight: 20, charsPerLine: 5, paragraphGap: 10 })
    const offset = measureTextOffsetAtY(root, 115)
    // Paragraph 0 has 20 chars, line 1 of Paragraph 1 starts at char 5 -> offset 25 ('F').
    expect(offset).toBe(25)
    mobileSpy.mockRestore()

    // Desktop wide layout with an inline <mark> highlight splitting the text node:
    // 10 chars/line, 20px line height, 10px gap.
    // Paragraph 0: 2 lines (0..40), Paragraph 1: starts at y=50, char 5 ('F') is on line 0 (y=50).
    root.innerHTML = '<p>0123456789abcdefghij</p><p>ABC<mark class="document-highlight">DEFG</mark>HIJ0123456789</p>'
    const desktopSpy = mockRangeLayout(root, { lineHeight: 20, charsPerLine: 10, paragraphGap: 10 })
    const restoredTop = measureTopForTextOffset(root, offset!)
    expect(restoredTop).toBe(50)
    desktopSpy.mockRestore()
  })

  it('returns undefined for image-only chapters with no text', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p><img src="cover.png" alt="封面" /></p>'
    expect(measureTextOffsetAtY(root, 80)).toBeUndefined()
    expect(measureTopForTextOffset(root, 0)).toBeUndefined()
  })

  it('clamps out-of-range offsets to the end of the chapter', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>短段落</p>'
    const spy = mockRangeLayout(root, { lineHeight: 20, charsPerLine: 10, paragraphGap: 10 })
    expect(measureTopForTextOffset(root, 999)).toBe(0)
    expect(measureTopForTextOffset(root, -1)).toBeUndefined()
    spy.mockRestore()
  })
})
