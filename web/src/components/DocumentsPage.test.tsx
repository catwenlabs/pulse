import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DocumentsPage } from './DocumentsPage'

function renderPage(onOpenDocument = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DocumentsPage onOpenDocument={onOpenDocument} />
    </QueryClientProvider>,
  )
  return onOpenDocument
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('DocumentsPage', () => {
  it('lists documents and opens one on click', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify([
        { id: 'doc-1', title: '人类简史', author: '尤瓦尔·赫拉利', chapter_count: 10, progress: { chapter_index: 4, scroll_ratio: 0.5 } },
        { id: 'doc-2', title: '笔记', chapter_count: 1 },
      ]),
      { status: 200 },
    )))
    const onOpen = renderPage()

    expect(await screen.findByText('人类简史')).toBeTruthy()
    expect(screen.getByText('尤瓦尔·赫拉利')).toBeTruthy()
    expect(screen.getByText('10 章')).toBeTruthy()
    expect(screen.getByText('已读 45%')).toBeTruthy()

    fireEvent.click(screen.getByText('人类简史'))
    expect(onOpen).toHaveBeenCalledWith('doc-1')
  })

  it('uploads a file and refreshes the list', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('[]', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"id":"doc-9","title":"新书","chapters":[]}', { status: 201 }))
      .mockResolvedValueOnce(new Response('[{"id":"doc-9","title":"新书","chapter_count":3}]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByText('还没有导入任何文档')
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['data'], 'new.epub')] } })

    expect(await screen.findByText('新书')).toBeTruthy()
    const uploadCall = fetchMock.mock.calls[1]
    expect(uploadCall[0]).toBe('/api/v1/documents')
    expect(uploadCall[1].method).toBe('POST')
    expect((uploadCall[1].body as FormData).get('file')).toBeTruthy()
  })

  it('shows the server message when the upload is a duplicate', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('[]', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"detail":"document already imported"}', { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByText('还没有导入任何文档')
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['data'], 'dup.epub')] } })

    expect(await screen.findByText('document already imported')).toBeTruthy()
  })

  it('filters the list by the search box', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValue(new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByText('还没有导入任何文档')
    fireEvent.change(screen.getByPlaceholderText('搜索书名、作者或章节内容'), { target: { value: '复杂性' } })

    await waitFor(() => {
      expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('search=%E5%A4%8D%E6%9D%82%E6%80%A7'))).toBe(true)
    })
  })

  it('deletes a document after a two-step confirm and refreshes the list', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(JSON.stringify([
        { id: 'doc-1', title: '激荡三十年', chapter_count: 53 },
      ]), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByText('激荡三十年')
    const deleteButton = screen.getByRole('button', { name: '删除 激荡三十年' })
    fireEvent.click(deleteButton)
    // The first click only arms the confirm; nothing is sent yet.
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === 'DELETE')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '确认删除 激荡三十年' }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/api/v1/documents/doc-1') && call[1]?.method === 'DELETE')).toBe(true)
    })
    // The list refetches after the delete.
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter((call) => call[1]?.method === undefined).length).toBeGreaterThanOrEqual(2)
    })
  })

  it('shows the server message when the delete fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response('{"detail":"document missing"}', { status: 404 })
      return new Response(JSON.stringify([
        { id: 'doc-1', title: '激荡三十年', chapter_count: 53 },
      ]), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await screen.findByText('激荡三十年')
    fireEvent.click(screen.getByRole('button', { name: '删除 激荡三十年' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除 激荡三十年' }))

    expect(await screen.findByText('document missing')).toBeTruthy()
  })

  it('expands a document bookmark list and jumps to the selected bookmark', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v1/documents/doc-1/bookmarks')) {
        return new Response(JSON.stringify([
          { id: 'bm-1', document_id: 'doc-1', chapter_index: 3, scroll_ratio: 0.4, text_offset: 88, label: '关键章节', created_at: '2026-12-21T00:00:00Z' },
        ]), { status: 200 })
      }
      return new Response(JSON.stringify([
        { id: 'doc-1', title: '人类简史', chapter_count: 10, bookmark_count: 1 },
      ]), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const onOpen = renderPage()

    await screen.findByText('人类简史')
    fireEvent.click(screen.getByRole('button', { name: '查看 人类简史 的书签' }))

    const bmButton = await screen.findByRole('button', { name: /^关键章节/ })
    fireEvent.click(bmButton)

    expect(onOpen).toHaveBeenCalledWith('doc-1', {
      chapter_index: 3,
      scroll_ratio: 0.4,
      text_offset: 88,
    })
  })
})
