import type { DocumentChapter } from '../api'

export interface DocumentSearchMatch {
  chapterIndex: number
  chapterTitle: string
  textOffset: number
  before: string
  match: string
  after: string
}

const CONTEXT_RADIUS = 28

function chapterPlainText(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content.textContent ?? ''
}

// searchDocumentChapters finds case-insensitive matches across all chapters
// and reports exact UTF-16 text offsets matching `.document-content` so
// clicking a result jumps straight to the matched phrase via text_offset.
export function searchDocumentChapters(
  chapters: readonly DocumentChapter[],
  rawQuery: string,
  maxMatches = 80,
): DocumentSearchMatch[] {
  const query = rawQuery.trim()
  if (query === '') return []
  const needle = query.toLowerCase()
  const matches: DocumentSearchMatch[] = []

  for (const chapter of chapters) {
    const text = chapterPlainText(chapter.content_html)
    if (text === '') continue
    const lower = text.toLowerCase()
    let cursor = 0
    while (matches.length < maxMatches) {
      const idx = lower.indexOf(needle, cursor)
      if (idx < 0) break
      const start = Math.max(0, idx - CONTEXT_RADIUS)
      const end = Math.min(text.length, idx + query.length + CONTEXT_RADIUS)
      const before = (start > 0 ? '…' : '') + text.slice(start, idx).replace(/\s+/g, ' ')
      const match = text.slice(idx, idx + query.length)
      const after = text.slice(idx + query.length, end).replace(/\s+/g, ' ') + (end < text.length ? '…' : '')
      matches.push({
        chapterIndex: chapter.index,
        chapterTitle: chapter.title || `第 ${chapter.index + 1} 章`,
        textOffset: idx,
        before,
        match,
        after,
      })
      cursor = idx + Math.max(1, query.length)
    }
    if (matches.length >= maxMatches) break
  }

  return matches
}
