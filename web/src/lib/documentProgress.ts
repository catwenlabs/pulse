// Reflow-safe reading position anchoring within a chapter's rendered HTML.
//
// Positions are represented as 0-based UTF-16 character offsets across all text
// nodes inside `.document-content`. Unlike scroll percentages, character
// offsets stay stable across screen widths, typography changes, and inline
// `<mark>` highlight insertions.

function getRangeRect(range: Range): DOMRect | null {
  if (typeof range.getBoundingClientRect !== 'function') return null
  const rect = range.getBoundingClientRect()
  if (!rect) return null
  if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0) {
    return null
  }
  return rect
}

// measureTextOffsetAtY returns the character offset of the first visible
// character at or below anchorY inside root, or undefined when the chapter has
// no measurable text geometry (for example, an image-only chapter or jsdom).
export function measureTextOffsetAtY(root: HTMLElement, anchorY: number): number | undefined {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let consumed = 0
  let sawMeasuredText = false

  for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
    const len = node.data.length
    if (len === 0) continue
    if (node.data.trim() === '') {
      consumed += len
      continue
    }

    range.selectNodeContents(node)
    const rect = getRangeRect(range)
    if (!rect) {
      consumed += len
      continue
    }
    sawMeasuredText = true

    if (rect.bottom < anchorY) {
      consumed += len
      continue
    }
    if (rect.top >= anchorY) {
      const leadingWhitespace = len - node.data.trimStart().length
      return consumed + leadingWhitespace
    }

    // anchorY falls inside this text node; binary search the first character
    // whose box reaches anchorY.
    let lo = 0
    let hi = len - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      range.setStart(node, mid)
      range.setEnd(node, mid + 1)
      const charRect = getRangeRect(range)
      if (charRect && charRect.bottom >= anchorY) {
        hi = mid
      } else {
        lo = mid + 1
      }
    }
    return consumed + lo
  }

  return sawMeasuredText ? consumed : undefined
}

// measureTopForTextOffset returns the viewport top coordinate of the character
// at textOffset inside root, or undefined when the offset cannot be measured.
export function measureTopForTextOffset(root: HTMLElement, textOffset: number): number | undefined {
  if (!Number.isFinite(textOffset) || textOffset < 0) return undefined
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let consumed = 0
  let lastTextNode: Text | null = null

  for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
    const len = node.data.length
    if (len === 0) continue
    lastTextNode = node

    if (consumed + len > textOffset) {
      const localOffset = Math.floor(textOffset - consumed)
      range.setStart(node, localOffset)
      range.setEnd(node, Math.min(localOffset + 1, len))
      const rect = getRangeRect(range)
      return rect ? rect.top : undefined
    }
    consumed += len
  }

  if (lastTextNode) {
    const end = lastTextNode.data.length
    range.setStart(lastTextNode, Math.max(0, end - 1))
    range.setEnd(lastTextNode, end)
    const rect = getRangeRect(range)
    return rect ? rect.top : undefined
  }
  return undefined
}
