import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OPDSImportDialog } from './OPDSImportDialog'

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderDialog(onImported = vi.fn(), onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <OPDSImportDialog onClose={onClose} onImported={onImported} />
    </QueryClientProvider>,
  )
  return { onImported, onClose }
}

describe('OPDSImportDialog', () => {
  it('shows configuration form when OPDS is not configured and saves settings', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/documents/opds/settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ base_url: '', has_password: false, master_key_configured: true }), { status: 200 })
      }
      if (url.endsWith('/documents/opds/settings') && init?.method === 'PUT') {
        return new Response(JSON.stringify({ base_url: 'http://calibre-web:8083/opds', username: 'alice', has_password: true, master_key_configured: true }), { status: 200 })
      }
      if (url.includes('/documents/opds/feed')) {
        return new Response(JSON.stringify({
          title: 'Calibre',
          url: 'http://calibre-web:8083/opds',
          subsections: [{ title: '最新书籍', url: 'http://calibre-web:8083/opds/new' }],
          books: [],
        }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderDialog()

    const urlInput = await screen.findByLabelText('OPDS 目录地址')
    fireEvent.change(urlInput, { target: { value: 'http://calibre-web:8083/opds' } })
    fireEvent.change(screen.getByLabelText('用户名（可选）'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))

    expect(await screen.findByText('最新书籍')).toBeTruthy()
  })

  it('browses subsections and imports a book on demand', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/documents/opds/settings')) {
        return new Response(JSON.stringify({ base_url: 'http://calibre-web:8083/opds', has_password: false, master_key_configured: true }), { status: 200 })
      }
      if (url.includes('/documents/opds/feed') && !url.includes('url=')) {
        return new Response(JSON.stringify({
          title: 'Root',
          url: 'http://calibre-web:8083/opds',
          subsections: [{ title: '最新书籍', url: 'http://calibre-web:8083/opds/new' }],
          books: [],
        }), { status: 200 })
      }
      if (url.includes('/documents/opds/feed') && url.includes('url=')) {
        return new Response(JSON.stringify({
          title: '最新书籍',
          url: 'http://calibre-web:8083/opds/new',
          subsections: [],
          books: [
            {
              id: 'b-1',
              title: '系统设计',
              author: '作者甲',
              download_url: 'http://calibre-web:8083/opds/download/1/epub/',
              filename: '系统设计.epub',
              format: 'epub',
            },
            {
              id: 'b-2',
              title: '扫描版',
              format: '',
            },
          ],
        }), { status: 200 })
      }
      if (url.endsWith('/documents/opds/import') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'doc-99', title: '系统设计', chapters: [] }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { onImported } = renderDialog()

    fireEvent.click(await screen.findByRole('button', { name: /最新书籍/ }))
    expect(await screen.findByText('系统设计')).toBeTruthy()
    expect(screen.getByText('不支持格式')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    await waitFor(() => {
      expect(screen.getByText('已导入')).toBeTruthy()
    })
    expect(onImported).toHaveBeenCalledTimes(1)
  })
})
