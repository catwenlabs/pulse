import { describe, expect, it } from 'vitest'

import { searchDocumentChapters } from './documentSearch'

describe('searchDocumentChapters', () => {
  const chapters = [
    { index: 0, title: '第一章', content_html: '<p>第一段讨论了系统复杂性与演化。</p>' },
    { index: 1, title: '第二章', content_html: '<p>这里再次提到<em>复杂性</em>控制方法。</p>' },
  ]

  it('finds matches across chapters with exact plain-text offsets', () => {
    const matches = searchDocumentChapters(chapters, '复杂性')
    expect(matches).toHaveLength(2)
    expect(matches[0]).toMatchObject({
      chapterIndex: 0,
      chapterTitle: '第一章',
      textOffset: 8,
      match: '复杂性',
    })
    expect(matches[1]).toMatchObject({
      chapterIndex: 1,
      chapterTitle: '第二章',
      textOffset: 6,
      match: '复杂性',
    })
  })

  it('returns empty array for blank query', () => {
    expect(searchDocumentChapters(chapters, '   ')).toEqual([])
  })
})
