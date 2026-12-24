import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DocumentReaderPage } from './DocumentReaderPage'

const documentFixture = {
  id: 'doc-1',
  title: '测试之书',
  author: '作者',
  chapters: [
    { index: 0, title: '第一章', content_html: '<p>开头内容。</p>' },
    { index: 1, title: '第八章', content_html: '<p>该机制会导致复杂性上升。</p>' },
    { index: 2, title: '第九章', content_html: '<p>结尾。</p>' },
  ],
  progress: { chapter_index: 1, scroll_ratio: 0.5 },
}

function renderPage(fixture: unknown = documentFixture) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    new Response(JSON.stringify(fixture), { status: 200 }),
  ))
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn()
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DocumentReaderPage documentID="doc-1" />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('DocumentReaderPage', () => {
  it('renders all chapters with a chapter sidebar', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: '测试之书' })).toBeTruthy()
    expect(screen.getByText('该机制会导致复杂性上升。')).toBeTruthy()
    expect(screen.getByText('结尾。')).toBeTruthy()

    const headings = screen.getAllByRole('button', { name: /第[一八九]章/ })
    expect(headings).toHaveLength(3)
  })

  it('closes and reopens the chapter sidebar and persists the preference', async () => {
    renderPage()

    await screen.findByRole('heading', { name: '测试之书' })
    expect(screen.getByRole('complementary', { name: '目录' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '关闭目录' }))
    expect(screen.queryByRole('complementary', { name: '目录' })).toBeNull()
    expect(localStorage.getItem('pulse.reader-sidebar')).toBe('closed')

    fireEvent.click(screen.getByRole('button', { name: '打开目录' }))
    expect(screen.getByRole('complementary', { name: '目录' })).toBeTruthy()
    expect(localStorage.getItem('pulse.reader-sidebar')).toBe('open')
  })

  it('starts with the chapter sidebar closed when persisted as closed', async () => {
    localStorage.setItem('pulse.reader-sidebar', 'closed')
    renderPage()

    await screen.findByRole('heading', { name: '测试之书' })
    expect(screen.queryByRole('complementary', { name: '目录' })).toBeNull()
    expect(screen.getByRole('button', { name: '打开目录' })).toBeTruthy()
  })

  it('links to the original file download', async () => {
    renderPage()

    await screen.findByRole('heading', { name: '测试之书' })
    const link = screen.getByRole('link', { name: '下载原件' })
    expect(link.getAttribute('href')).toBe('/api/v1/documents/doc-1/original')
  })

  it('rewrites chapter image references to the asset endpoint', async () => {
    renderPage({
      ...documentFixture,
      chapters: [
        { index: 0, title: '封面', content_html: '<div><svg viewBox="0 0 100 100"><image xlink:href="cover1.jpeg"/></svg></div>' },
        { index: 1, title: '第一章', content_html: '<p><img src="images/pic.png" alt="插图"/></p><p><img src="https://example.com/ext.png" alt="外链"/></p>' },
      ],
    })

    await screen.findByRole('heading', { name: '测试之书' })
    const inline = screen.getByRole('img', { name: '插图' })
    expect(inline.getAttribute('src')).toBe('/api/v1/documents/doc-1/asset/images/pic.png')
    const external = screen.getByRole('img', { name: '外链' })
    expect(external.getAttribute('src')).toBe('https://example.com/ext.png')
    const svgImage = document.querySelector('image')
    expect(svgImage?.getAttribute('xlink:href')).toBe('/api/v1/documents/doc-1/asset/cover1.jpeg')
  })

  it('restores the saved reading position inside the chapter', async () => {
    // Saved progress: chapter 1 at scroll_ratio 0.5. Mock geometry so the
    // restore math is observable: container top 0, chapter-1 section top
    // 1000 height 400 → scrollTop must land at 1000 + 0.5*400 - 80 = 1120.
    const rect = (top: number, height: number) => ({
      top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}),
    })
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const element = this as HTMLElement
      if (element.dataset?.testid === 'reader-scroll') return rect(0, 800)
      if (element.dataset?.chapterIndex === '1') return rect(1000, 400)
      return rect(0, 0)
    })
    renderPage()

    await screen.findByRole('heading', { name: '第八章' })
    await act(async () => {})
    const container = screen.getByTestId('reader-scroll') as HTMLElement
    expect(container.scrollTop).toBe(1120)
    rectSpy.mockRestore()
  })

  it('prefers text_offset over scroll_ratio when restoring across layouts', async () => {
    const rect = (top: number, height: number) => ({
      top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}),
    })
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const element = this as HTMLElement
      if (element.dataset?.testid === 'reader-scroll') return rect(0, 800)
      if (element.dataset?.chapterIndex === '1') return rect(1000, 400)
      return rect(0, 0)
    })
    const originalRangeRect = Range.prototype.getBoundingClientRect
    Range.prototype.getBoundingClientRect = () => rect(1340, 20) as DOMRect

    renderPage({
      ...documentFixture,
      progress: { chapter_index: 1, scroll_ratio: 0.5, text_offset: 3 },
    })

    await screen.findByRole('heading', { name: '第八章' })
    await act(async () => {})
    const container = screen.getByTestId('reader-scroll') as HTMLElement
    // Target text offset is at y=1340, anchorY=80 → scrollTop = 1260 (not 1120 from scroll_ratio).
    expect(container.scrollTop).toBe(1260)
    Range.prototype.getBoundingClientRect = originalRangeRect
    rectSpy.mockRestore()
  })

  it('flushes dirty progress with keepalive on visibilitychange hidden', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(documentFixture), { status: 200 }))
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '测试之书' })

    // Hiding the tab before any scroll does not overwrite remote progress.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/progress'))).toBe(false)

    // Scrolling marks progress dirty; hiding the tab flushes immediately with keepalive.
    fireEvent.scroll(screen.getByTestId('reader-scroll'))
    document.dispatchEvent(new Event('visibilitychange'))

    const progressCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/progress'))
    expect(progressCall).toBeTruthy()
    expect(progressCall?.[1].method).toBe('PUT')
    expect(progressCall?.[1].keepalive).toBe(true)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('jumps to a chapter from the sidebar', async () => {
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy
    renderPage()

    await screen.findByRole('heading', { name: '第九章' })
    scrollSpy.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '第九章' }))

    expect(scrollSpy).toHaveBeenCalled()
  })

  it('applies typography settings to chapter content', async () => {
    localStorage.clear()
    renderPage()

    await screen.findByRole('heading', { name: '测试之书' })
    const content = document.querySelector('.document-content') as HTMLElement
    expect(content.style.fontSize).toBe('17px')

    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /排版设置/ }))
    expect(screen.getByRole('dialog', { name: '排版设置' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '增大字号' }))
    expect(content.style.fontSize).toBe('18px')
    fireEvent.click(screen.getByRole('button', { name: '黑体' }))
    expect(content.style.fontFamily).toBe('var(--font-sans)')
    expect(JSON.parse(String(localStorage.getItem('pulse.reader-typography'))).fontSize).toBe(18)

    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: '排版设置' })).toBeNull()
    localStorage.clear()
  })

  it('persists progress on scroll', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(documentFixture), { status: 200 }))
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '测试之书' })
    vi.useFakeTimers()
    fireEvent.scroll(screen.getByTestId('reader-scroll'))
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })

    const progressCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/progress'))
    expect(progressCall).toBeTruthy()
    expect(progressCall?.[1].method).toBe('PUT')
    const payload = JSON.parse(String(progressCall?.[1].body))
    expect(payload.chapter_index).toBeGreaterThanOrEqual(0)
    expect(payload.scroll_ratio).toBeGreaterThanOrEqual(0)
    expect(payload.scroll_ratio).toBeLessThanOrEqual(1)
  })

  it('toggles immersive chrome on body tap and hides toolbar when chrome is hidden', async () => {
    const onToggleChrome = vi.fn()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify(documentFixture), { status: 200 }),
    ))
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" chromeVisible={false} onToggleChrome={onToggleChrome} />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '测试之书' })
    const toolbarButton = screen.getByRole('button', { name: '阅读工具', hidden: true })
    expect(toolbarButton.tabIndex).toBe(-1)
    expect(toolbarButton.parentElement?.getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(screen.getByRole('link', { name: '下载原件' }))
    expect(onToggleChrome).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('开头内容。'))
    expect(onToggleChrome).toHaveBeenCalledTimes(1)
  })
})

describe('highlighting', () => {
  const notesFixture = [{
    id: 'note-1', document_id: 'doc-1', book_title: '测试之书',
    chapter_index: 1, highlight: '该机制', note: '呼应上一章', source: 'import',
  }]

  function mockReaderFetches(notes: unknown = notesFixture) {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/ai/tools')) return new Response('[]', { status: 200 })
      if (url.includes('/api/v1/notes/') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        return new Response(JSON.stringify({
          id: url.split('/').pop(), document_id: 'doc-1', book_title: '测试之书',
          chapter_index: 1, highlight: '该机制', source: 'pulse', ...body,
        }), { status: 200 })
      }
      if (url.includes('/api/v1/notes/') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/notes')) {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body))
          return new Response(JSON.stringify({
            id: 'note-9', document_id: 'doc-1', book_title: '测试之书', source: 'pulse', ...body,
          }), { status: 201 })
        }
        return new Response(JSON.stringify(notes), { status: 200 })
      }
      return new Response(JSON.stringify(documentFixture), { status: 200 })
    }))
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false, media: query,
      addEventListener: () => {}, removeEventListener: () => {},
    }))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )
  }

  function selectInChapter(chapter: number, text: string) {
    const content = document.querySelector(`section[data-chapter-index="${chapter}"] .document-content`)
    const range = { getBoundingClientRect: () => ({ top: 100, left: 100, width: 40, height: 20, right: 140, bottom: 120, x: 100, y: 100, toJSON: () => ({}) }) }
    vi.stubGlobal('getSelection', () => ({
      isCollapsed: false,
      toString: () => text,
      anchorNode: content?.firstChild ?? null,
      getRangeAt: () => range,
      removeAllRanges: () => {},
    }))
    act(() => { document.dispatchEvent(new Event('selectionchange')) })
  }

  it('lists existing notes in the toolbar highlights panel', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })

    await waitFor(() => {
      expect(document.querySelector('section[data-chapter-index="1"] mark.document-highlight')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /本书划线/ }))

    expect(await screen.findByText('呼应上一章')).toBeTruthy()
    expect(screen.getByText(/第八章 · 导入/)).toBeTruthy()
  })

  it('paints saved highlights onto the chapter text', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })

    await waitFor(() => {
      const mark = document.querySelector('section[data-chapter-index="1"] mark.document-highlight')
      expect(mark?.textContent).toBe('该机制')
    })
  })

  it('saves a highlight instantly and adds the note afterwards', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })

    selectInChapter(1, '复杂性')
    fireEvent.click(screen.getByRole('button', { name: '划线' }))

    // Instant save: the POST fires without any intermediate dialog.
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some((call) => {
        if (!String(call[0]).endsWith('/notes') || call[1]?.method !== 'POST') return false
        const body = JSON.parse(String(call[1]?.body))
        return body.chapter_index === 1 && body.highlight === '复杂性'
      })).toBe(true)
    })
    expect(await screen.findByRole('status', { name: '已添加划线' })).toBeTruthy()
    await waitFor(() => {
      const mark = document.querySelector('section[data-chapter-index="1"] mark.document-highlight')
      expect(mark?.textContent).toBe('该机制')
    })

    // The note is added afterwards: the notice opens the toolbar editor.
    fireEvent.click(screen.getByRole('button', { name: '添加笔记' }))
    const noteField = await screen.findByPlaceholderText('这条划线想记录什么？')
    fireEvent.change(noteField, { target: { value: '想法' } })
    fireEvent.click(screen.getByRole('button', { name: '保存笔记' }))

    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some((call) =>
        String(call[0]).endsWith('/api/v1/notes/note-9') && call[1]?.method === 'PUT')).toBe(true)
    })

    expect(await screen.findByText('想法')).toBeTruthy()
    expect(screen.getByText(/第八章 · Pulse/)).toBeTruthy()
  })

  it('does not create a duplicate note for an already highlighted passage', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })
    // Wait until the fixture note has painted before selecting it again.
    await waitFor(() => {
      expect(document.querySelector('section[data-chapter-index="1"] mark.document-highlight')).toBeTruthy()
    })

    // Chapter 1 already carries the fixture note '该机制'.
    selectInChapter(1, '该机制')
    fireEvent.click(screen.getByRole('button', { name: '划线' }))

    expect(await screen.findByRole('status', { name: '已添加划线' })).toBeTruthy()
    const posted = vi.mocked(fetch).mock.calls.filter((call) =>
      String(call[0]).endsWith('/notes') && call[1]?.method === 'POST')
    expect(posted).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /本书划线/ }))
    expect(await screen.findByText('呼应上一章')).toBeTruthy()
  })

  it('removes a highlight by re-selecting it and choosing 取消划线', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })

    await waitFor(() => {
      expect(document.querySelector('section[data-chapter-index="1"] mark.document-highlight')).toBeTruthy()
    })
    const mark = document.querySelector('section[data-chapter-index="1"] mark.document-highlight') as HTMLElement
    const textNode = mark.firstChild as Text
    const range = {
      getBoundingClientRect: () => ({ top: 100, left: 100, width: 40, height: 20, right: 140, bottom: 120, x: 100, y: 100, toJSON: () => ({}) }),
      startContainer: textNode,
      endContainer: textNode,
    }
    vi.stubGlobal('getSelection', () => ({
      isCollapsed: false,
      toString: () => '该机制',
      anchorNode: textNode,
      getRangeAt: () => range,
      removeAllRanges: () => {},
    }))
    act(() => { document.dispatchEvent(new Event('selectionchange')) })

    fireEvent.click(screen.getByRole('button', { name: '取消划线' }))
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some((call) =>
        String(call[0]).endsWith('/api/v1/notes/note-1') && call[1]?.method === 'DELETE')).toBe(true)
    })
    await waitFor(() => {
      expect(document.querySelector('section[data-chapter-index="1"] mark.document-highlight')).toBeNull()
    })
  })

  it('opens an in-place popover when clicking an existing highlight to preview, edit, copy, and remove', async () => {
    mockReaderFetches()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    await screen.findByRole('heading', { name: '测试之书' })

    const mark = await waitFor(() => {
      const el = document.querySelector('section[data-chapter-index="1"] mark.document-highlight') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    expect(mark.dataset.hasNote).toBe('true')

    fireEvent.click(mark)
    const popover = await screen.findByRole('dialog', { name: '划线操作' })
    expect(popover).toBeTruthy()
    expect(screen.getByText('呼应上一章')).toBeTruthy()

    // Copy highlighted passage.
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('该机制')
      expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy()
    })

    // Inline note editing inside the popover.
    fireEvent.click(screen.getByRole('button', { name: '编辑笔记' }))
    const input = screen.getByLabelText('笔记内容')
    fireEvent.change(input, { target: { value: '更新后的笔记' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(screen.getByText('更新后的笔记')).toBeTruthy()
    })

    // Remove highlight from the popover.
    fireEvent.click(screen.getByRole('button', { name: '取消划线' }))
    await waitFor(() => {
      expect(document.querySelector('section[data-chapter-index="1"] mark.document-highlight')).toBeNull()
      expect(screen.queryByRole('dialog', { name: '划线操作' })).toBeNull()
    })
  })

  it('switches highlight color from the popover', async () => {
    mockReaderFetches()
    await screen.findByRole('heading', { name: '测试之书' })

    const mark = await waitFor(() => {
      const el = document.querySelector('section[data-chapter-index="1"] mark.document-highlight') as HTMLElement | null
      expect(el).toBeTruthy()
      return el!
    })
    fireEvent.click(mark)
    await screen.findByRole('dialog', { name: '划线操作' })

    fireEvent.click(screen.getByRole('button', { name: '草绿' }))
    await waitFor(() => {
      const updatedMark = document.querySelector('section[data-chapter-index="1"] mark.document-highlight') as HTMLElement | null
      expect(updatedMark?.dataset.color).toBe('green')
    })
  })

  it('shows reading progress, highlights active chapter in TOC, searches in-book, applies local paper theme, and opens image lightbox', async () => {
    localStorage.clear()
    renderPage({
      ...documentFixture,
      chapters: [
        { index: 0, title: '第一章', content_html: '<p>开头内容。</p><p><img src="https://example.com/chart.png" alt="架构图"/></p>' },
        { index: 1, title: '第八章', content_html: '<p>该机制会导致复杂性上升。</p>' },
        { index: 2, title: '第九章', content_html: '<p>结尾。</p>' },
      ],
    })

    await screen.findByRole('heading', { name: '测试之书' })

    // Progress bar & active chapter highlight (chapter 1 at 0.5 of 3 chapters = 50%).
    const bar = screen.getByRole('progressbar', { name: '阅读进度' })
    expect(bar.getAttribute('aria-valuenow')).toBe('50')
    expect(screen.queryByLabelText('当前阅读状态')).toBeNull()
    expect(screen.getByRole('button', { name: '第八章' }).getAttribute('aria-current')).toBe('location')

    // Local reading paper theme applies only to reader-scroll, not documentElement.
    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /排版设置/ }))
    fireEvent.click(screen.getByRole('button', { name: '米黄' }))
    expect(screen.getByTestId('reader-scroll').getAttribute('data-reader-theme')).toBe('sepia')
    expect(document.documentElement.getAttribute('data-reader-theme')).toBeNull()

    // In-book search inside toolbar.
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /书内搜索/ }))
    fireEvent.change(screen.getByPlaceholderText('搜索本书内容…'), { target: { value: '复杂性' } })
    expect(screen.getByText('找到 1 处匹配')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /该机制会导致/ }))
    expect(screen.queryByRole('dialog', { name: '书内搜索' })).toBeNull()

    // Clicking an illustration opens ImageLightbox.
    fireEvent.click(screen.getByRole('img', { name: '架构图' }))
    expect(screen.getByRole('dialog', { name: '架构图' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭插图' }))
    expect(screen.queryByRole('dialog', { name: '架构图' })).toBeNull()
    localStorage.clear()
  })

  it('adds, jumps to, and deletes bookmarks from the reader toolbar', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/ai/tools')) return new Response('[]', { status: 200 })
      if (url.endsWith('/notes')) return new Response('[]', { status: 200 })
      if (url.endsWith('/bookmarks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        return new Response(JSON.stringify({
          id: 'bm-2',
          document_id: 'doc-1',
          created_at: '2026-12-21T00:00:00Z',
          ...body,
        }), { status: 201 })
      }
      if (url.endsWith('/bookmarks')) {
        return new Response(JSON.stringify([
          { id: 'bm-1', document_id: 'doc-1', chapter_index: 2, scroll_ratio: 0.25, label: '结尾处', created_at: '2026-12-21T00:00:00Z' },
        ]), { status: 200 })
      }
      if (url.includes('/bookmarks/') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      return new Response(JSON.stringify(documentFixture), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '测试之书' })
    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /书签/ }))

    expect(await screen.findByText('结尾处')).toBeTruthy()

    // Add a bookmark with custom label.
    fireEvent.change(screen.getByPlaceholderText('书签备注（可选）'), { target: { value: '重点回顾' } })
    fireEvent.click(screen.getByRole('button', { name: '添加书签' }))

    expect(await screen.findByText('重点回顾')).toBeTruthy()

    // Jump to existing bookmark closes toolbar and updates progress.
    fireEvent.click(screen.getByRole('button', { name: '跳到书签 结尾处' }))
    expect(screen.queryByRole('dialog', { name: '书签' })).toBeNull()

    // Reopen and delete the newly added bookmark.
    fireEvent.click(screen.getByRole('button', { name: '阅读工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /书签/ }))
    fireEvent.click(screen.getByRole('button', { name: '删除书签 重点回顾' }))

    await waitFor(() => {
      expect(screen.queryByText('重点回顾')).toBeNull()
    })
  })

  it('prefers initialProgress over saved progress when opened from a bookmark', async () => {
    const rect = (top: number, height: number) => ({
      top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}),
    })
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const element = this as HTMLElement
      if (element.dataset?.testid === 'reader-scroll') return rect(0, 800)
      if (element.dataset?.chapterIndex === '2') return rect(2000, 400)
      return rect(0, 0)
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify(documentFixture), { status: 200 }),
    ))
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" initialProgress={{ chapter_index: 2, scroll_ratio: 0.25 }} />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '第九章' })
    await act(async () => {})
    const container = screen.getByTestId('reader-scroll') as HTMLElement
    // chapter 2 top 2000 + 0.25*400 - 80 = 2020.
    expect(container.scrollTop).toBe(2020)
    rectSpy.mockRestore()
  })

  it('flushes latest progress on unmount before debounce expires and restores it when reopened from cache', async () => {
    const docWithoutProgress = {
      ...documentFixture,
      progress: undefined,
    }
    const rect = (top: number, height: number) => ({
      top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}),
    })
    let chapterOneTop = -120
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const element = this as HTMLElement
      if (element.dataset?.testid === 'reader-scroll') return rect(0, 800)
      if (element.dataset?.chapterIndex === '0') return rect(-600, 400)
      if (element.dataset?.chapterIndex === '1') return rect(chapterOneTop, 400)
      if (element.dataset?.chapterIndex === '2') return rect(chapterOneTop + 500, 400)
      return rect(0, 0)
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/progress') && init?.method === 'PUT') {
        return new Response(null, { status: 204 })
      }
      if (url.includes('/ai/tools') || url.endsWith('/notes') || url.endsWith('/bookmarks')) {
        return new Response('[]', { status: 200 })
      }
      return new Response(JSON.stringify(docWithoutProgress), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    })
    queryClient.setQueryData(['documents', ''], [
      { id: 'doc-1', title: '测试之书', author: '作者', chapter_count: 3 },
    ])

    const firstRender = render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '第八章' })
    // User scrolls to chapter 1 (anchorY=80, chapter 1 top=-120, height=400 → ratio 0.5)
    // and leaves immediately before the 1200ms debounce fires.
    fireEvent.scroll(screen.getByTestId('reader-scroll'))
    firstRender.unmount()

    const progressCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/progress'))
    expect(progressCall).toBeTruthy()
    expect(progressCall?.[1]?.method).toBe('PUT')
    expect(progressCall?.[1]?.keepalive).toBe(true)
    expect(JSON.parse(String(progressCall?.[1]?.body))).toEqual({
      chapter_index: 1,
      scroll_ratio: 0.5,
    })

    // The documents list cache also reflects the saved progress immediately.
    const cachedList = queryClient.getQueryData<Array<{ id: string; progress?: { chapter_index: number; scroll_ratio: number } }>>(['documents', ''])
    expect(cachedList?.[0]?.progress).toEqual({ chapter_index: 1, scroll_ratio: 0.5 })

    // Reopening the same document within staleTime restores the saved position
    // instead of resetting to the top from stale cached data.
    chapterOneTop = 1000
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '第八章' })
    await act(async () => {})
    const reopenedContainer = screen.getByTestId('reader-scroll') as HTMLElement
    // chapter 1 top 1000 + 0.5*400 - 80 = 1120.
    expect(reopenedContainer.scrollTop).toBe(1120)
    rectSpy.mockRestore()
  })

  it('restores progress delivered by a background refetch when cached document had none', async () => {
    const rect = (top: number, height: number) => ({
      top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}),
    })
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const element = this as HTMLElement
      if (element.dataset?.testid === 'reader-scroll') return rect(0, 800)
      if (element.dataset?.chapterIndex === '1') return rect(1000, 400)
      return rect(0, 0)
    })
    let resolveFetch!: (response: Response) => void
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/ai/tools') || url.endsWith('/notes') || url.endsWith('/bookmarks')) {
        return Promise.resolve(new Response('[]', { status: 200 }))
      }
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = vi.fn()
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0 } },
    })
    // Seed stale cache with no progress.
    queryClient.setQueryData(['documents', 'doc-1'], {
      ...documentFixture,
      progress: undefined,
    })

    render(
      <QueryClientProvider client={queryClient}>
        <DocumentReaderPage documentID="doc-1" />
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: '第八章' })
    const container = screen.getByTestId('reader-scroll') as HTMLElement
    expect(container.scrollTop).toBe(0)

    await act(async () => {
      resolveFetch(new Response(JSON.stringify(documentFixture), { status: 200 }))
    })
    await waitFor(() => {
      expect(container.scrollTop).toBe(1120)
    })
    rectSpy.mockRestore()
  })
})
