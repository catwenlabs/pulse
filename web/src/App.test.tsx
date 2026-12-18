import { fireEvent, render as renderTestingLibrary, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

function renderApp() {
  const initialEntry = `${window.location.pathname}${window.location.search}${window.location.hash}`
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    defaultPreload: 'intent',
    scrollRestoration: false,
  })
  return renderTestingLibrary(<RouterProvider router={router} />)
}

const source = {
  id: 'source-1',
  name: 'Example Feed',
  kind: 'rss',
  locator: 'https://example.com/feed',
  normalized_locator: 'https://example.com/feed',
  config: {},
  enabled: true,
  created_at: '2026-07-25T00:00:00Z',
  updated_at: '2026-07-25T00:00:00Z',
}
let sourceState = [source]
let folderState = [{
  id: 'folder-1',
  name: 'Tech',
  source_count: 1,
  source_ids: ['source-1'],
}]
const scrollIntoView = vi.fn()
const scrollTo = vi.fn()

class FakeEventSource {
  static instances: FakeEventSource[] = []
  readonly listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>()
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readonly close = vi.fn()

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  open() {
    this.onopen?.()
  }

  emit(type: string, data: string) {
    const event = new MessageEvent<string>(type, { data })
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function realtimeStory(id: string, title: string) {
  const entryID = `entry-${id}`
  return {
    id,
    display_title: title,
    representative: {
      id: entryID,
      source_id: 'source-1',
      identity_key: `external:${entryID}`,
      source_title: title,
      summary: `${title} summary`,
      content_html: `<p>${title} body</p>`,
      discovered_at: '2026-07-25T00:00:00Z',
    },
    entry_count: 1,
    source_count: 1,
  }
}

function realtimePage(stories: ReturnType<typeof realtimeStory>[]) {
  return {
    stories,
    total_stories: stories.length,
    reader_counts: {
      inbox_stories: stories.length,
      unread_stories: stories.length,
      starred_stories: 0,
      later_stories: 0,
      hidden_stories: 0,
    },
  }
}

describe('App', () => {
  beforeEach(() => {
    FakeEventSource.instances = []
    sourceState = [source]
    folderState = [{
      id: 'folder-1',
      name: 'Tech',
      source_count: 1,
      source_ids: ['source-1'],
    }]
    window.history.replaceState(null, '', '/')
    scrollIntoView.mockClear()
    scrollTo.mockClear()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    Object.defineProperty(Element.prototype, 'scrollTo', {
      configurable: true,
      value: scrollTo,
    })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/healthz')) {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/sources/') && url.endsWith('/entries') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'manual-job', status: 'pending' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/stories')) {
        const representative = {
          id: 'entry-1',
          source_id: 'source-1',
          identity_key: 'external:entry-1',
          source_title: 'Reader article',
          author: 'Ada',
          summary: 'A useful summary',
          content_html: '<h2>Section title</h2><p>Article body</p><img src="https://images.example/cover.jpg" alt="Cover"><script>alert("unsafe")</script>',
          discovered_at: '2026-07-25T00:00:00Z',
        }
        if (init?.method === 'PATCH' && /\/stories\/[^?]+$/.test(url)) {
          const patch = JSON.parse(String(init.body)) as {
            read?: boolean
            starred?: boolean
            later?: boolean
            display_title?: string
            note?: string
          }
          return new Response(JSON.stringify({
            id: 'story-1',
            display_title: patch.display_title ?? '',
            note: patch.note ?? '',
            read_at: patch.read === false ? undefined : '2026-07-25T01:00:00Z',
            starred_at: patch.starred ? '2026-07-25T01:00:00Z' : undefined,
            later_at: patch.later ? '2026-07-25T01:00:00Z' : undefined,
            representative,
            entries: [representative],
            entry_count: 1,
            source_count: 1,
          }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        if (init?.method === 'PATCH') {
          return new Response(JSON.stringify({ updated_count: 1 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(
          /\/stories\/[^?]+$/.test(url)
            ? {
                id: 'story-1',
                representative,
                entries: [representative],
                entry_count: 1,
                source_count: 1,
              }
            : {
                stories: [{
                  id: 'story-1',
                  representative,
                  entry_count: 1,
                  source_count: 1,
                }],
                total_stories: 1,
                reader_counts: {
                  inbox_stories: 1,
                  unread_stories: 1,
                  starred_stories: 0,
                  later_stories: 0,
                  hidden_stories: 0,
                },
              },
        ), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/api/v1/sources/') && url.endsWith('/entries')) {
        return new Response(JSON.stringify({
          entries: [{
            entry: {
              id: 'entry-1',
              source_id: 'source-1',
              identity_key: 'external:entry-1',
              source_title: 'Reader article',
              author: 'Ada',
              summary: 'A useful summary',
              content_html: '<h2>Section title</h2><p>Article body</p><img src="https://images.example/cover.jpg" alt="Cover"><script>alert("unsafe")</script>',
              discovered_at: '2026-07-25T00:00:00Z',
            },
            story: {
              id: 'story-1',
            },
          }],
          total_entries: 1,
          reader_counts: {
            inbox_stories: 1,
            unread_stories: 1,
            starred_stories: 0,
            later_stories: 0,
            hidden_stories: 0,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/api/v1/entries')) {
        if (init?.method === 'PATCH' && !url.includes('/entries/')) {
          return new Response(JSON.stringify({ updated_count: 1 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (init?.method === 'PATCH') {
          const patch = JSON.parse(String(init.body)) as { read?: boolean; starred?: boolean; later?: boolean }
          return new Response(JSON.stringify({
            id: 'entry-1',
            source_id: 'source-1',
            identity_key: 'external:entry-1',
            source_title: 'Reader article',
            display_title: '',
            author: 'Ada',
            summary: 'A useful summary',
            content_html: '<h2>Section title</h2><p>Article body</p><img src="https://images.example/cover.jpg" alt="Cover"><script>alert("unsafe")</script>',
            discovered_at: '2026-07-25T00:00:00Z',
            read_at: patch.read === false ? undefined : '2026-07-25T01:00:00Z',
            starred_at: patch.starred ? '2026-07-25T01:00:00Z' : undefined,
            later_at: patch.later ? '2026-07-25T01:00:00Z' : undefined,
            note: '',
          }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify([{
          id: 'entry-1',
          source_id: 'source-1',
          identity_key: 'external:entry-1',
          source_title: 'Reader article',
          author: 'Ada',
          summary: 'A useful summary',
          content_html: '<h2>Section title</h2><p>Article body</p><img src="https://images.example/cover.jpg" alt="Cover"><script>alert("unsafe")</script>',
          discovered_at: '2026-07-25T00:00:00Z',
        }]), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/api/v1/sources') && init?.method === 'POST') {
        const input = JSON.parse(String(init.body)) as {
          name: string
          kind: string
          locator: string
        }
        return new Response(JSON.stringify({
          ...source,
          id: 'source-2',
          name: input.name,
          kind: input.kind,
          locator: input.locator,
          normalized_locator: input.locator,
        }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/v1/sources/source-1') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/api/v1/sources/preview')) {
        return new Response(JSON.stringify({
          diagnostics: { status: 'ok', candidate_count: 1 },
          candidates: [{
            title: 'Preview article',
            url: 'https://new.example/article',
            identity_key: 'external:article-1',
          }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/v1/folders') && init?.method === 'POST') {
        const created = {
          id: 'folder-2',
          name: JSON.parse(String(init.body)).name,
          source_count: 0,
          source_ids: [],
        }
        folderState = [...folderState, created]
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/folders/') && url.includes('/sources/')) {
        const [, folderID, sourceID] = url.match(/folders\/([^/]+)\/sources\/([^/]+)/) ?? []
        folderState = folderState.map((folder) => {
          if (folder.id !== folderID) return folder
          const sourceIDs = init?.method === 'PUT'
            ? [...new Set([...folder.source_ids, sourceID])]
            : folder.source_ids.filter((id) => id !== sourceID)
          return { ...folder, source_ids: sourceIDs, source_count: sourceIDs.length }
        })
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/api/v1/folders')) {
        return new Response(JSON.stringify(folderState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/v1/sources')) {
        return new Response(JSON.stringify(sourceState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as { enabled?: boolean; name?: string; locator?: string }
        return new Response(JSON.stringify({ ...source, ...patch }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/runs')) {
        return new Response(JSON.stringify({ id: 'run-1', status: 'pending' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`unexpected request: ${url}`)
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    delete (Element.prototype as { scrollTo?: unknown }).scrollTo
  })

  it('keeps the AI catch-up page in the main scroll region', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/v1/digests/preview')) {
        return new Response('{"scope":{},"matching_stories":0,"matching_stories_truncated":false,"selected_stories":0,"safety_limit":100,"can_queue":true}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === '/api/v1/digests?limit=50') return new Response('[]', { status: 200 })
      return defaultFetch(input, init)
    })
    window.history.replaceState(null, '', '/digests')

    renderApp()

    await screen.findByRole('heading', { name: 'AI 追更' })
    const main = document.querySelector('main')
    expect(main).toHaveClass('overflow-y-auto')
    expect(main).not.toHaveClass('overflow-hidden')
    expect(document.querySelector('.ai-page')).toBeInTheDocument()
  })

  it('hides the subscription tree outside Reader views', async () => {
    window.history.replaceState(null, '', '/starred')

    renderApp()

    await screen.findByRole('heading', { name: '收藏' })
    await waitFor(() => expect(screen.queryByText('订阅源')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Example Feed' })).not.toBeInTheDocument()
    expect(screen.getByRole('main').parentElement).toHaveClass('grid-cols-[72px_minmax(0,1fr)]')
  })

  it('shows the Source sync indicator during the initial Source load', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let releaseSources: (() => void) | undefined
    const pendingSources = new Promise<Response>((resolve) => {
      releaseSources = () => resolve(new Response(JSON.stringify([source]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))
    })
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) return pendingSources
      return defaultFetch(input, init)
    })

    renderApp()
    expect(await screen.findByText('正在同步信息源…')).toBeInTheDocument()

    releaseSources?.()
    await pendingSources
    expect(await screen.findByRole('button', { name: 'Example Feed' })).toBeInTheDocument()
  })

  it('shows folders, subscriptions, and an expandable article stream', async () => {
    window.history.replaceState(null, '', '/inbox')
    renderApp()

    expect(await screen.findByRole('heading', { name: '全部文章' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Example Feed' })).toHaveAttribute('title', 'Example Feed')
    const folder = screen.getByRole('button', { name: 'Tech，1 个订阅源' })
    expect(folder).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(folder)
    expect(screen.queryByRole('button', { name: 'Example Feed' })).not.toBeInTheDocument()
    fireEvent.click(folder)
    expect(screen.getByRole('button', { name: 'Example Feed' })).toBeInTheDocument()
    fireEvent.click(await screen.findByText('Reader article'))
    expect(screen.getByText('Article body')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Section title' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Cover' })).toHaveAttribute('loading', 'lazy')
    expect(document.querySelector('.entry-prose script')).toBeNull()
    expect(screen.getByRole('button', { name: '更多操作' })).toBeInTheDocument()
  })

  it('defaults the home route to the unread stream', async () => {
    renderApp()

    expect(await screen.findByRole('heading', { name: '未读' })).toBeInTheDocument()
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url]) =>
        String(url).includes('/api/v1/stories?') && String(url).includes('state=unread'),
      )).toBe(true)
    })
  })

  it('keeps /inbox as the all-articles stream with both rail entries', async () => {
    window.history.replaceState(null, '', '/inbox')
    renderApp()

    expect(await screen.findByRole('heading', { name: '全部文章' })).toBeInTheDocument()
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url]) =>
        String(url).includes('/api/v1/stories?') && String(url).includes('state=inbox'),
      )).toBe(true)
    })
    expect(screen.getByRole('link', { name: /未读/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '全部文章' })).toBeInTheDocument()
  })

  it('keeps a just-read story in the unread stream until the next refresh', async () => {
    renderApp()
    expect(await screen.findByText('Reader article')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Reader article'))
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/stories/story-1', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ read: true }),
      }))
    })

    // Expanding auto-marks read, but the row must stay on screen while the
    // reader is inside it; it disappears on the next refetch, not mid-read.
    expect(screen.getByText('Article body')).toBeInTheDocument()
    expect(screen.getAllByText('Reader article').length).toBeGreaterThan(0)
  })

  it('empties the unread stream after marking everything read', async () => {
    let bulkRead = false
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/v1/stories' && init?.method === 'PATCH') {
        bulkRead = true
        return new Response(JSON.stringify({ updated_count: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (bulkRead && url.includes('/api/v1/stories?') && url.includes('state=unread') && !init?.method) {
        return new Response(JSON.stringify({
          stories: [],
          total_stories: 0,
          reader_counts: {
            inbox_stories: 0,
            unread_stories: 0,
            starred_stories: 0,
            later_stories: 0,
            hidden_stories: 0,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })
    renderApp()
    expect(await screen.findByText('Reader article')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
    await waitFor(() => {
      expect(screen.getByText('没有未读文章。')).toBeInTheDocument()
    })
    const unreadFetches = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url).includes('/api/v1/stories?') && String(url).includes('state=unread') && !init?.method)
    expect(unreadFetches.length).toBeGreaterThanOrEqual(2)
  })

  it('persists independent drag order for folders, root Sources, and Folder Sources', async () => {
    sourceState = [
      { ...source, id: 'source-1', name: 'Folder One' },
      { ...source, id: 'source-2', name: 'Folder Two' },
      { ...source, id: 'source-3', name: 'Root One' },
      { ...source, id: 'source-4', name: 'Root Two' },
    ]
    folderState = [
      { id: 'folder-1', name: 'Tech', source_count: 2, source_ids: ['source-1', 'source-2'] },
      { id: 'folder-2', name: 'Reading', source_count: 1, source_ids: ['source-1'] },
    ]
    renderApp()
    await screen.findByRole('button', { name: 'Tech，2 个订阅源' })
    expect(screen.getAllByTitle('Folder One')).toHaveLength(2)
    const healthRequestCount = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/health')).length
    await waitFor(() => expect(healthRequestCount()).toBe(4))

    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
      getData: vi.fn(),
    }
    const dragBefore = (dragged: HTMLElement, target: HTMLElement) => {
      fireEvent.dragStart(dragged, { dataTransfer })
      fireEvent.dragOver(target, { dataTransfer })
      expect(screen.getByRole('separator', { name: '放置于此' })).toBeVisible()
      fireEvent.drop(target, { dataTransfer })
      expect(screen.queryByRole('separator', { name: '放置于此' })).not.toBeInTheDocument()
    }

    dragBefore(
      screen.getByRole('button', { name: 'Reading，1 个订阅源' }),
      screen.getByRole('button', { name: 'Tech，2 个订阅源' }),
    )
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders/order', expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ folder_ids: ['folder-2', 'folder-1'] }),
      }))
    })

    dragBefore(
      screen.getAllByTitle('Folder Two')[0],
      screen.getAllByTitle('Folder One')[0],
    )
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders/folder-1/sources/order', expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ source_ids: ['source-2', 'source-1'] }),
      }))
    })

    dragBefore(
      screen.getByTitle('Root Two'),
      screen.getByTitle('Root One'),
    )
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/sources/order', expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ source_ids: ['source-4', 'source-3'] }),
      }))
    })
    expect(healthRequestCount()).toBe(4)
  })

  it('organizes a source into existing and newly created folders', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))
    fireEvent.click(await screen.findByRole('button', { name: '整理 Example Feed 到文件夹' }))

    const tech = screen.getByRole('checkbox', { name: /Tech/ })
    expect(tech).toBeChecked()
    fireEvent.click(tech)
    fireEvent.change(screen.getByLabelText('新建并加入文件夹（可选）'), {
      target: { value: 'Reading' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('已整理 Example Feed')).toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders', expect.objectContaining({
      method: 'POST',
    }))
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders/folder-2/sources/source-1', {
      method: 'PUT',
    })
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders/folder-1/sources/source-1', {
      method: 'DELETE',
    })
    fireEvent.click(screen.getByRole('link', { name: 'Pulse 首页' }))
    await screen.findByRole('button', { name: 'Reading，1 个订阅源' })
    expect(screen.getByRole('button', { name: 'Reading，1 个订阅源' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tech，0 个订阅源' })).toBeInTheDocument()
  })

  it('debounces article search and highlights visible matches', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.change(screen.getByLabelText('搜索文章'), { target: { value: 'Reader' } })

    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url]) =>
        String(url).includes('q=Reader'))).toBe(true)
    })
    expect(screen.getByText('Reader', { selector: 'mark' })).toBeInTheDocument()
  })

  it('creates an RSS source from the dialog', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'New Feed' } })
    fireEvent.change(screen.getByLabelText('Feed 地址'), {
      target: { value: 'https://new.example/feed' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: /Tech/ }))
    fireEvent.click(screen.getByRole('button', { name: '测试并预览' }))
    expect(await screen.findByText('Preview article')).toBeInTheDocument()
    expect(screen.getByText('external:article-1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '保存并启用' }))

    expect(await screen.findByText('New Feed')).toBeInTheDocument()
    expect(screen.getByText('已添加 New Feed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/folders/folder-1/sources/source-2', {
      method: 'PUT',
    })
  })

  it('imports subscriptions from an OPML file and reports skipped duplicates', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/opml/import') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          created_sources: 1,
          existing_sources: 1,
          created_folders: 1,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('来源类型'), { target: { value: 'opml' } })
    const opmlDocument = '<opml><body><outline text="Feed" xmlUrl="https://example.com/feed"/></body></opml>'
    fireEvent.change(screen.getByLabelText('OPML 文件'), {
      target: { files: [new File([opmlDocument], 'subscriptions.opml', { type: 'text/xml' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入订阅' }))

    expect(await screen.findByText(/导入完成：新增 1 个订阅，新建 1 个文件夹，已存在 1 个（保持不变）/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const importCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/api/v1/opml/import'))
    expect(String(importCall?.[1]?.body)).toContain('https://example.com/feed')
  })

  it('keeps the OPML import dialog open when the file is rejected', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/opml/import') && init?.method === 'POST') {
        return new Response(JSON.stringify({ detail: 'decode OPML: XML syntax error' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('来源类型'), { target: { value: 'opml' } })
    fireEvent.change(screen.getByLabelText('OPML 文件'), {
      target: { files: [new File(['<opml>'], 'subscriptions.opml', { type: 'text/xml' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入订阅' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('decode OPML: XML syntax error')
    expect(screen.getByRole('button', { name: '导入订阅' })).toBeEnabled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('keeps a newly assigned source in its folder when folder refresh fails', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    const baseFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/v1/folders') && (!init?.method || init.method === 'GET')) {
        throw new Error('refresh failed')
      }
      return baseFetch(input, init)
    })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'New Feed' } })
    fireEvent.change(screen.getByLabelText('Feed 地址'), {
      target: { value: 'https://new.example/feed' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: /Tech/ }))
    fireEvent.click(screen.getByRole('button', { name: '测试并预览' }))
    await screen.findByText('Preview article')
    fireEvent.click(screen.getByRole('button', { name: '保存并启用' }))

    expect(await screen.findByText('已添加 New Feed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tech，2 个订阅源' })).toBeInTheDocument()
  })

  it('previews a JSON API mapping with cursor pagination', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('来源类型'), { target: { value: 'json-api' } })
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'API Feed' } })
    fireEvent.change(screen.getByLabelText('API 地址'), {
      target: { value: 'https://api.example/items' },
    })
    fireEvent.change(screen.getByLabelText('列表路径'), { target: { value: 'data.items' } })
    fireEvent.change(screen.getByLabelText('ID 字段'), { target: { value: 'uuid' } })
    fireEvent.change(screen.getByLabelText('标题字段'), { target: { value: 'headline' } })
    fireEvent.change(screen.getByLabelText('分页方式'), { target: { value: 'cursor' } })
    fireEvent.change(screen.getByLabelText('游标路径'), { target: { value: 'paging.cursor' } })
    fireEvent.change(screen.getByLabelText('游标参数'), { target: { value: 'after' } })
    fireEvent.click(screen.getByRole('button', { name: '测试并预览' }))

    await screen.findByText('Preview article')
    const previewCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/preview'))
    expect(JSON.parse(String(previewCall?.[1]?.body))).toMatchObject({
      kind: 'json-api',
      config: {
        items_path: 'data.items',
        fields: { id: 'uuid', title: 'headline' },
        pagination: { mode: 'cursor', cursor_path: 'paging.cursor', cursor_param: 'after' },
      },
    })
  })

  it('previews a static HTML collection mapping', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    fireEvent.click(screen.getByRole('button', { name: '添加信息源' }))
    fireEvent.change(screen.getByLabelText('来源类型'), { target: { value: 'html' } })
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'News page' } })
    fireEvent.change(screen.getByLabelText('网页地址'), {
      target: { value: 'https://example.com/news' },
    })
    fireEvent.change(screen.getByLabelText('条目选择器'), { target: { value: 'article.card' } })
    fireEvent.change(screen.getByLabelText('标题选择器'), { target: { value: 'h2.title' } })
    fireEvent.change(screen.getByLabelText('链接选择器'), { target: { value: 'a.permalink' } })
    fireEvent.click(screen.getByRole('button', { name: '测试并预览' }))

    await screen.findByText('Preview article')
    const previewCall = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/preview')).at(-1)
    expect(JSON.parse(String(previewCall?.[1]?.body))).toMatchObject({
      kind: 'html',
      config: {
        mode: 'collection',
        item_selector: 'article.card',
        fields: {
          title: { selector: 'h2.title' },
          url: { selector: 'a.permalink', attribute: 'href' },
        },
      },
    })
  })

  it('triggers a manual refresh', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))

    fireEvent.click(await screen.findByRole('button', { name: '刷新 Example Feed' }))

    await waitFor(() => {
      expect(screen.getByText('抓取任务已进入队列')).toBeInTheDocument()
    })
  })

  it('pauses an enabled source', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))

    fireEvent.click(await screen.findByRole('button', { name: '暂停 Example Feed' }))

    expect(await screen.findByText('已暂停 Example Feed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '恢复 Example Feed' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '刷新 Example Feed' })).toBeDisabled()
  })

  it('edits a source name and locator', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))

    fireEvent.click(await screen.findByRole('button', { name: '编辑 Example Feed' }))
    const dialog = screen.getByRole('dialog', { name: '编辑信息源' })
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: 'Renamed Feed' } })
    fireEvent.change(within(dialog).getByLabelText('Feed 地址'), { target: { value: 'https://example.com/new.xml' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存修改' }))

    expect(await screen.findByText('已更新 Renamed Feed')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Renamed Feed' })).toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/sources/source-1', expect.objectContaining({
      method: 'PATCH',
      body: '{"name":"Renamed Feed","locator":"https://example.com/new.xml","summary_profile":"general"}',
    }))
  })

  it('confirms and archives a source while preserving its entries', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))

    fireEvent.click(await screen.findByRole('button', { name: '删除 Example Feed' }))
    expect(screen.getByRole('dialog', { name: '删除信息源？' })).toBeInTheDocument()
    expect(screen.getByText('已经抓取的文章、收藏和笔记都会保留。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消删除' }))
    expect(screen.getByRole('button', { name: '删除 Example Feed' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '删除 Example Feed' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除 Example Feed' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '删除 Example Feed' })).not.toBeInTheDocument()
    })
    expect(await screen.findByText('已删除 Example Feed')).toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/sources/source-1', { method: 'DELETE' })
  })

  it('scrolls the reading area to the top and marks an unread entry as read when expanded', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })

    expect(await screen.findByText('Reader article')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Reader article'))
    expect(screen.getByText('Article body')).toBeInTheDocument()
    const detail = document.querySelector<HTMLElement>('[data-entry-detail="entry-1"]')!
    expect(detail).toHaveClass('min-h-full')
    expect(detail).toHaveClass('max-md:pt-0')
    expect(detail.closest('[aria-label="文章列表"]')?.parentElement).toHaveClass('h-full')
    expect(detail.closest('[aria-label="文章列表"]')?.parentElement).not.toHaveClass('max-md:h-auto')
    expect(screen.getByRole('button', { name: '关闭文章' })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    expect(scrollTo.mock.contexts.at(-1)).toHaveAttribute('aria-label', '文章列表')
    expect(scrollIntoView).not.toHaveBeenCalled()

    await waitFor(() => {
      const patches = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
        String(url).endsWith('/api/v1/stories/story-1') && init?.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(String(patches[0][1]?.body))).toEqual({ read: true })
    })

    expect(screen.queryByRole('menuitem', { name: '收藏文章' })).not.toBeInTheDocument()
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    expect(screen.getByRole('menuitem', { name: '收藏文章' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: '稍后阅读' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: '收藏文章' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '稍后阅读' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑标题与笔记' }))
    fireEvent.change(screen.getByLabelText('显示标题'), { target: { value: 'My title' } })
    fireEvent.change(screen.getByLabelText('笔记'), { target: { value: 'Remember this' } })
    fireEvent.click(screen.getByRole('button', { name: '保存标题与笔记' }))

    await waitFor(() => {
      const storyPatches = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
        String(url).endsWith('/api/v1/stories/story-1') && init?.method === 'PATCH')
      expect(storyPatches).toHaveLength(4)
    })

    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑标题与笔记' }))
    expect(screen.queryByLabelText('笔记')).not.toBeInTheDocument()
    const entryRow = document.querySelector<HTMLElement>('[data-entry-row="entry-1"]')!
    fireEvent.click(within(entryRow).getByRole('button', { expanded: true }))
    expect(screen.queryByText('Article body')).not.toBeInTheDocument()
    fireEvent.click(within(entryRow).getByRole('button', { expanded: false }))
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      const storyPatches = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
        String(url).endsWith('/api/v1/stories/story-1') && init?.method === 'PATCH')
      expect(storyPatches).toHaveLength(4)
    })
  })

  it('inserts the AI summary card into the expanded entry without navigating away', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByText('Reader article'))
    const storyAction = await screen.findByRole('button', { name: '生成AI摘要' })
    await waitFor(() => expect(storyAction).not.toBeDisabled())
    expect(storyAction).toBeInTheDocument()

    fireEvent.click(storyAction)

    expect(await screen.findByRole('heading', { name: '内容摘要' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/stories/story-1/ai-summary', { method: 'POST' })

    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    expect(await screen.findByRole('menuitem', { name: '查看 Story 与 AI 摘要' })).toBeInTheDocument()
  })

  it('reuses a stored Story AI summary after the reader is refreshed', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let storyDetailFetches = 0
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/v1/stories/story-1' && !init?.method) {
        storyDetailFetches += 1
        return new Response(JSON.stringify({
          id: 'story-1',
          representative: {
            id: 'entry-1',
            source_id: 'source-1',
            identity_key: 'external:entry-1',
            source_title: 'Reader article',
            summary: 'A useful summary',
            discovered_at: '2026-07-25T00:00:00Z',
          },
          entries: [],
          entry_count: 1,
          source_count: 1,
          ai_summary: {
            story_id: 'story-1',
            status: 'completed',
            overview: '这是刷新后仍然保留的摘要。',
            key_points: ['不需要重新生成'],
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    await screen.findByText('Reader article')
    fireEvent.click(screen.getByText('Reader article'))

    expect(await screen.findByText('这是刷新后仍然保留的摘要。')).toBeInTheDocument()
    expect(storyDetailFetches).toBe(1)
    expect(vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url).endsWith('/api/v1/stories/story-1/ai-summary') && init?.method === 'POST')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '重新生成AI摘要' }))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url).endsWith('/api/v1/stories/story-1/ai-summary') && init?.method === 'POST')).toHaveLength(1))
  })

  it('resets the article stream to the top when switching Sources', async () => {
    const secondSource = { ...source, id: 'source-2', name: 'Second Feed' }
    sourceState = [source, secondSource]
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/sources/source-2/entries')) {
        return new Response(JSON.stringify({
          entries: [{
            entry: {
              id: 'entry-2',
              source_id: 'source-2',
              identity_key: 'external:entry-2',
              source_title: 'Second article',
              content_html: '<p>Second article body</p>',
              discovered_at: '2026-07-24T00:00:00Z',
            },
            story: { id: 'story-2' },
          }],
          total_entries: 1,
          reader_counts: {
            inbox_stories: 1,
            unread_stories: 1,
            starred_stories: 0,
            later_stories: 0,
            hidden_stories: 0,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Example Feed' }))
    await screen.findByRole('heading', { name: 'Example Feed' })
    expect(screen.getByText('订阅源')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Second Feed' })).toBeInTheDocument()
    scrollTo.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Second Feed' }))
    expect(await screen.findByText('Second article')).toBeInTheDocument()

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
    expect(scrollTo.mock.contexts.at(-1)).toHaveAttribute('aria-label', '文章列表')
  })

  it('keeps unread Source Entries ahead of read Entries across cached pages', async () => {
    const secondSource = { ...source, id: 'source-2', name: 'Second Feed' }
    sourceState = [source, secondSource]
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    const makeEntry = (id: string, title: string, readAt?: string, sourceID = 'source-1') => ({
      entry: {
        id,
        source_id: sourceID,
        identity_key: `external:${id}`,
        source_title: title,
        content_html: `<p>${title} body</p>`,
        discovered_at: '2026-07-25T00:00:00Z',
      },
      story: { id: `story-${id}`, read_at: readAt },
    })
    const page = (entries: ReturnType<typeof makeEntry>[], nextCursor?: string) => ({
      entries,
      total_entries: 4,
      reader_counts: {
        inbox_stories: 4,
        unread_stories: 2,
        starred_stories: 0,
        later_stories: 0,
        hidden_stories: 0,
      },
      ...(nextCursor ? { next_cursor: nextCursor } : {}),
    })
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/sources/source-1/entries')) {
        return new Response(JSON.stringify(url.includes('cursor=')
          ? page([
              makeEntry('entry-read-2', 'Read second', '2026-07-25T02:00:00Z'),
              makeEntry('entry-unread-2', 'Unread second'),
            ])
          : page([
              makeEntry('entry-read-1', 'Read first', '2026-07-25T01:00:00Z'),
              makeEntry('entry-unread-1', 'Unread first'),
            ], 'cursor-1')),
        { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/api/v1/sources/source-2/entries')) {
        return new Response(JSON.stringify(page([
          makeEntry('entry-other', 'Other Source article', undefined, 'source-2'),
        ])), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    const rowTitles = () => [...document.querySelectorAll<HTMLElement>('[data-entry-row] strong')]
      .map((element) => element.textContent)

    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Example Feed' }))
    await screen.findByText('Unread first')
    expect(rowTitles()).toEqual(['Unread first', 'Read first'])

    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await screen.findByText('Unread second')
    expect(rowTitles()).toEqual(['Unread first', 'Unread second', 'Read first', 'Read second'])

    fireEvent.click(screen.getByRole('button', { name: 'Second Feed' }))
    await screen.findByText('Other Source article')
    fireEvent.click(screen.getByRole('button', { name: 'Example Feed' }))
    await screen.findByText('Unread first')
    expect(rowTitles()).toEqual(['Unread first', 'Unread second', 'Read first', 'Read second'])
  })

  it('orders initial reader data without moving the article while reading', async () => {
    window.history.replaceState(null, '', '/inbox')
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    const makeStory = (id: string, title: string, readAt?: string) => {
      const entry = {
        id: `entry-${id}`,
        source_id: 'source-1',
        identity_key: `external:${id}`,
        source_title: title,
        content_html: `<p>${title} body</p>`,
        discovered_at: '2026-07-25T00:00:00Z',
      }
      return {
        id: `story-${id}`,
        display_title: title,
        note: '',
        read_at: readAt,
        representative: entry,
        entry_count: 1,
        source_count: 1,
      }
    }
    const initialStories = [
      makeStory('read', 'Read first', '2026-07-25T03:00:00Z'),
      makeStory('unread-first', 'Unread first'),
      makeStory('unread-second', 'Unread second'),
    ]
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/stories?') && !init?.method) {
        return new Response(JSON.stringify({
          stories: initialStories,
          total_stories: initialStories.length,
          reader_counts: {
            inbox_stories: 3,
            unread_stories: 2,
            starred_stories: 0,
            later_stories: 0,
            hidden_stories: 0,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/api/v1/stories/') && init?.method === 'PATCH') {
        const storyID = url.split('/').at(-1)!
        const story = initialStories.find((item) => item.id === storyID)!
        return new Response(JSON.stringify({
          ...story,
          read_at: '2026-07-25T04:00:00Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    const rowTitles = () => [...document.querySelectorAll<HTMLElement>('[data-entry-row] strong')]
      .map((element) => element.textContent)

    renderApp()
    await screen.findByText('Unread first')
    expect(rowTitles()).toEqual(['Unread first', 'Unread second', 'Read first'])

    fireEvent.click(screen.getByText('Unread first'))
    expect(screen.getByText('Unread first body')).toBeInTheDocument()
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
      String(url).endsWith('/api/v1/stories/story-unread-first') && init?.method === 'PATCH')).toBe(true))

    expect(rowTitles()).toEqual(['Unread first', 'Unread second', 'Read first'])
    expect(screen.getByText('Unread first body')).toBeInTheDocument()
  })

  it('splits a member entry out of a story and merges the story into another', async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
    const first = {
      id: 'entry-1', source_id: 'source-1', identity_key: 'x:1', source_title: 'First story',
      display_title: '', author: 'Ada', summary: '', content_html: '<p>body one</p>',
      discovered_at: '2026-07-25T00:00:00Z', read_at: '2026-07-25T00:00:00Z', note: '',
    }
    const alt = {
      id: 'entry-2', source_id: 'source-2', identity_key: 'x:2', source_title: 'Alt source',
      display_title: '', author: 'Bo', summary: '', content_html: '<p>body two</p>',
      discovered_at: '2026-07-25T00:00:00Z', note: '',
    }
    const second = {
      id: 'entry-3', source_id: 'source-3', identity_key: 'x:3', source_title: 'Second story',
      display_title: '', author: 'Cy', summary: '', content_html: '<p>body three</p>',
      discovered_at: '2026-07-25T00:00:00Z', read_at: '2026-07-25T00:00:00Z', note: '',
    }
    let mergeAttempts = 0
    const folder = { id: 'folder-1', name: 'Tech', source_count: 1, source_ids: ['source-1'] }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/healthz')) return json({ status: 'ok' })
      if (url.endsWith('/api/v1/folders')) return json([folder])
      if (url.endsWith('/api/v1/sources')) return json([source])
      if (url.includes('/stories/story-1/representative')) return json({ id: 'story-1', representative: alt, entries: [first, alt], entry_count: 2, source_count: 2 })
      if (url.includes('/stories/story-1/merge')) {
        mergeAttempts += 1
        if (mergeAttempts === 1) return json({ code: 'story_metadata_conflict', detail: 'metadata conflict' }, 409)
        return json({ id: 'story-2', representative: second, entries: [second], entry_count: 1, source_count: 1 })
      }
      if (url.includes('/stories/story-1/split')) return json({ id: 'story-3', representative: alt, entries: [alt], entry_count: 1, source_count: 1 })
      if (/\/api\/v1\/stories\/story-1$/.test(url)) return json({ id: 'story-1', representative: first, entries: [first, alt], entry_count: 2, source_count: 2 })
      if (url.includes('/api/v1/stories')) return json({
        stories: [
          { id: 'story-1', representative: first, entry_count: 2, source_count: 2 },
          { id: 'story-2', representative: second, entry_count: 1, source_count: 1 },
        ],
        total_stories: 2,
        reader_counts: {
          inbox_stories: 2,
          unread_stories: 0,
          starred_stories: 0,
          later_stories: 0,
          hidden_stories: 0,
        },
      })
      return json([])
    }))

    renderApp()
    await screen.findByRole('button', { name: 'Example Feed' })
    await screen.findByText('First story')

    fireEvent.click(screen.getByText('First story'))
    fireEvent.click(await screen.findByRole('button', { name: '设为默认来源 Bo' }))
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
        String(url).includes('/stories/story-1/representative') && init?.method === 'PUT')).toBe(true)
    })
    fireEvent.click(await screen.findByRole('button', { name: '分开 Alt source' }))
    fireEvent.click(screen.getByLabelText('复制显示标题'))
    fireEvent.click(screen.getByRole('button', { name: '确认拆分' }))
    await waitFor(() => {
      const splitCalls = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
        String(url).includes('/stories/story-1/split') && init?.method === 'POST')
      expect(splitCalls).toHaveLength(1)
      expect(JSON.parse(String(splitCalls[0][1]?.body))).toEqual({ entry_id: 'entry-2', copy_display_title: true, move_display_title: false })
    })

    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '合并到其他 Story' }))
    fireEvent.click(screen.getByRole('button', { name: '合并到：Second story' }))
    await screen.findByLabelText('合并后的显示标题')
    fireEvent.click(screen.getByRole('button', { name: '确认合并' }))
    await waitFor(() => {
      const mergeCalls = vi.mocked(fetch).mock.calls.filter(([url, init]) =>
        String(url).includes('/stories/story-1/merge') && init?.method === 'POST')
      expect(mergeCalls).toHaveLength(2)
      expect(JSON.parse(String(mergeCalls[0][1]?.body))).toEqual({ into: 'story-2' })
      expect(JSON.parse(String(mergeCalls[1][1]?.body))).toEqual({ into: 'story-2', display_title: '', note: '' })
    })
  })

  it('requires Story metadata confirmation before deleting a final Entry', async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
    const representative = {
      id: 'entry-1', source_id: 'source-1', identity_key: 'x:1', source_title: 'Reader article',
      discovered_at: '2026-07-25T00:00:00Z', content_html: '<p>body</p>',
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/healthz')) return json({ status: 'ok' })
      if (url.endsWith('/api/v1/folders')) return json([])
      if (url.endsWith('/api/v1/sources')) return json([source])
      if (url.endsWith('/api/v1/sources/source-1/health')) return json({ source_id: 'source-1', status: 'ok' })
      if (url.endsWith('/api/v1/entries/entry-1') && init?.method === 'DELETE') {
        if (!url.includes('confirm=true')) return json({
          code: 'confirmation_required',
          detail: 'metadata loss',
          story_id: 'story-1',
          display_title: 'Saved title',
          note: 'Saved note',
          entry_count: 1,
        }, 409)
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/api/v1/stories/story-1')) return json({
        id: 'story-1', representative, entries: [representative], entry_count: 1, source_count: 1,
      })
      if (url.includes('/api/v1/stories')) return json({
        stories: [{ id: 'story-1', representative, entry_count: 1, source_count: 1 }],
        total_stories: 1,
        reader_counts: { inbox_stories: 1, unread_stories: 1, starred_stories: 0, later_stories: 0, hidden_stories: 0 },
      })
      return json([])
    })
    vi.stubGlobal('fetch', fetchMock)

    renderApp()
    await screen.findByText('Reader article')
    fireEvent.click(screen.getByText('Reader article'))
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '永久删除来源内容' }))
    fireEvent.click(screen.getByRole('button', { name: '确认永久删除' }))

    await screen.findByText(/这会同时删除 Story「Saved title」及其笔记/)
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/api/v1/entries/entry-1') && init?.method === 'DELETE')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '确认永久删除' }))
    await waitFor(() => {
      const deletes = fetchMock.mock.calls.filter(([url, init]) => String(url).includes('/api/v1/entries/entry-1') && init?.method === 'DELETE')
      expect(deletes).toHaveLength(2)
      expect(String(deletes[1][0])).toContain('confirm=true')
    })
  })

  it('collapses the expanded entry when Escape is pressed', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByText('Reader article'))
    expect(screen.getByText('Article body')).toBeInTheDocument()
    scrollTo.mockClear()
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByText('Article body')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    expect(scrollTo.mock.contexts.at(-1)).toHaveAttribute('aria-label', '文章列表')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('closes the expanded entry with the visible close button', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByText('Reader article'))
    expect(screen.getByText('Article body')).toBeInTheDocument()
    scrollTo.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '关闭文章' }))

    expect(screen.queryByText('Article body')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { expanded: false })).toHaveFocus()
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
  })

  it('filters the stream when a subscription is selected', async () => {
    renderApp()

    fireEvent.click(await screen.findByRole('button', { name: 'Example Feed' }))

    expect(await screen.findByRole('heading', { name: 'Example Feed' })).toBeInTheDocument()
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url]) =>
        String(url).includes('/api/v1/sources/source-1/entries?') && !String(url).includes('source_id='))).toBe(true)
    })
  })

  it('lays out the desktop rail icons one control per cell', async () => {
    window.history.replaceState(null, '', '/')

    renderApp()
    await screen.findByText('Reader article')

    for (const label of ['收藏', '稍后阅读', '文档库', '阅读笔记', '设置']) {
      const control = screen.getByLabelText(label)
      const cell = control.parentElement
      expect(cell?.querySelectorAll('a, button'), label).toHaveLength(1)
    }
  })

  it('opens the document reader at /documents/:documentID', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/v1/documents/doc-1') {
        return new Response(JSON.stringify({
          id: 'doc-1',
          title: '测试之书',
          author: '作者',
          chapters: [{ index: 0, title: '第一章', content_html: '<p>开头内容。</p>' }],
          progress: null,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url === '/api/v1/documents/doc-1/notes') {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })
    window.history.replaceState(null, '', '/documents/doc-1')

    renderApp()

    expect(await screen.findByRole('heading', { name: '测试之书' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '文档库' })).not.toBeInTheDocument()
  })

  it('uses an accessible off-canvas navigation drawer on mobile', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))
    window.history.replaceState(null, '', '/inbox')

    renderApp()
    await screen.findByText('Reader article')

    const menuButton = screen.getByRole('button', { name: '打开导航' })
    expect(document.getElementById('mobile-navigation')).toBeNull()
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(menuButton)
    const drawer = document.getElementById('mobile-navigation')
    expect(drawer).not.toBeNull()
    expect(drawer!).toHaveAttribute('aria-hidden', 'false')
    expect(menuButton).toHaveAttribute('aria-expanded', 'true')
    expect(document.querySelector('main')).toHaveAttribute('inert')
    const closeButton = screen.getByRole('button', { name: '关闭导航' })
    expect(closeButton).toHaveFocus()
    screen.getByRole('link', { name: 'Pulse 首页' }).focus()
    fireEvent.keyDown(screen.getByRole('link', { name: 'Pulse 首页' }), { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('button', { name: '更多导航' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('button', { name: '更多导航' }), { key: 'Tab' })
    expect(screen.getByRole('link', { name: 'Pulse 首页' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.getElementById('mobile-navigation')).toBeNull()
    await waitFor(() => expect(menuButton).toHaveFocus())
    expect(screen.getByRole('heading', { level: 1, name: '全部文章' })).toBeInTheDocument()

    fireEvent.click(menuButton)
    fireEvent.click(screen.getByRole('button', { name: 'Example Feed' }))
    expect(document.getElementById('mobile-navigation')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: '打开导航' })).toHaveFocus())
    expect(await screen.findByRole('heading', { name: 'Example Feed' })).toBeInTheDocument()
  })

  it('keeps the source list visible in the mobile drawer on inner pages', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))

    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByRole('button', { name: '打开导航' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多导航' }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '收藏' }))
    expect(await screen.findByRole('heading', { name: '收藏' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '打开导航' }))
    const drawer = await screen.findByRole('navigation', { name: '移动导航抽屉' })
    expect(within(drawer).getByText('订阅源')).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Example Feed' })).toBeInTheDocument()
  })

  it('keeps the mobile reader title and actions on one compact row', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))
    window.history.replaceState(null, '', '/inbox')

    renderApp()
    await screen.findByText('Reader article')

    const readerHeader = screen.getByRole('heading', { level: 1, name: '全部文章' }).closest('header')
    expect(readerHeader).not.toBeNull()
    expect(within(readerHeader!).getByRole('button', { name: '将全部文章标记为已读' })).toBeInTheDocument()
    const searchButton = within(readerHeader!).getByRole('button', { name: '打开搜索' })
    expect(screen.queryByRole('textbox', { name: '搜索文章' })).not.toBeInTheDocument()

    fireEvent.click(searchButton)
    const searchInput = await screen.findByRole('textbox', { name: '搜索文章' })
    expect(searchInput).toHaveFocus()
    fireEvent.change(searchInput, { target: { value: 'Reader' } })
    await new Promise((resolve) => window.setTimeout(resolve, 300))
    expect(screen.getByRole('textbox', { name: '搜索文章' })).toBeInTheDocument()

    fireEvent.keyDown(searchInput, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: '搜索文章' })).not.toBeInTheDocument()
    expect(within(readerHeader!).getByRole('button', { name: '打开搜索' })).toBeInTheDocument()
  })

  it('shows an installable bookmarklet from the navigation', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    const installButton = await screen.findByRole('button', { name: '安装保存书签' })
    installButton.focus()
    fireEvent.click(installButton)

    const dialog = screen.getByRole('dialog', { name: '安装“保存到 Pulse”' })
    const code = screen.getByLabelText('Bookmarklet 代码')
    expect(dialog).toBeInTheDocument()
    expect((code as HTMLTextAreaElement).value).toContain('javascript:')
    expect((code as HTMLTextAreaElement).value).toContain(`${window.location.origin}/#save?`)
    expect((code as HTMLTextAreaElement).value).toContain("'_blank'")
    expect((code as HTMLTextAreaElement).value).toContain('noopener')
    expect(within(dialog).getByRole('heading', { name: 'Mac Chrome' })).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'iPhone Chrome' })).toBeInTheDocument()
    expect(within(dialog).getByText(/长按刚创建的书签/)).toBeInTheDocument()
    expect(within(dialog).getByText(/打开要收藏的网页，再从书签中点“保存到 Pulse”/)).toBeInTheDocument()

    const closeButton = within(dialog).getByRole('button', { name: '关闭' })
    const doneButton = within(dialog).getByRole('button', { name: '完成' })
    doneButton.focus()
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(closeButton).toHaveFocus()
    closeButton.focus()
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(doneButton).toHaveFocus()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '安装“保存到 Pulse”' })).not.toBeInTheDocument()
    expect(installButton).toHaveFocus()
  })

  it('returns focus to the navigation menu after closing the bookmarklet dialog on mobile', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))

    renderApp()
    await screen.findByText('Reader article')

    const menuButton = screen.getByRole('button', { name: '打开导航' })
    fireEvent.click(menuButton)
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多导航' }), { button: 0 })
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '安装保存书签' }))
    const dialog = screen.getByRole('dialog', { name: '安装“保存到 Pulse”' })
    fireEvent.keyDown(dialog, { key: 'Escape' })

    expect(dialog).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '打开导航' })).toHaveFocus()
  })

  it('navigates from the compact mobile menu and dismisses only the menu on Escape', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))

    renderApp()
    await screen.findByText('Reader article')
    const menuButton = screen.getByRole('button', { name: '打开导航' })
    fireEvent.click(menuButton)
    const more = screen.getByRole('button', { name: '更多导航' })

    fireEvent.pointerDown(more, { button: 0 })
    expect(screen.getByRole('menuitem', { name: '收藏' })).toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('本地服务已连接')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menuitem', { name: '收藏' })).not.toBeInTheDocument()
    expect(document.getElementById('mobile-navigation')).not.toBeNull()

    fireEvent.keyDown(more, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '收藏' }))
    expect(document.getElementById('mobile-navigation')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: '打开导航' })).toHaveFocus())
    expect(await screen.findByRole('heading', { name: '收藏' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '打开导航' }))
    fireEvent.pointerDown(await screen.findByRole('button', { name: '更多导航' }), { button: 0 })
    expect(screen.getByRole('menuitem', { name: '收藏' })).toHaveAttribute('aria-current', 'page')
  })

  it('saves a bookmarklet URL into an existing Manual Source', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    const manualSource = {
      ...source,
      id: 'manual-source',
      name: '网页收藏',
      kind: 'manual',
      locator: 'reading-list',
      normalized_locator: 'reading-list',
    }
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/v1/sources') && !init?.method) {
        return new Response(JSON.stringify([source, manualSource]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })
    window.history.replaceState(null, '', '/#save?url=https%3A%2F%2Fexample.com%2Fstory&title=Saved%20Story')

    renderApp()

    expect(await screen.findByRole('heading', { name: '保存到 Pulse' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.hash).toBe(''))
    expect(screen.getByLabelText('网页地址')).toHaveValue('https://example.com/story')
    expect(screen.getByLabelText('标题')).toHaveValue('Saved Story')
    expect(screen.getByLabelText('保存到')).toHaveValue('manual-source')
    fireEvent.click(screen.getByRole('button', { name: '保存网页' }))

    expect(await screen.findByRole('status')).toHaveTextContent('已加入保存队列')
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/sources/manual-source/entries',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          url: 'https://example.com/story',
          title: 'Saved Story',
        }),
      }),
    )
  })

  it('explicitly creates a Manual Source before saving when none exists', async () => {
    window.history.replaceState(null, '', '/#save?url=https%3A%2F%2Fexample.com%2Fnew&title=New')

    renderApp()
    await screen.findByRole('heading', { name: '保存到 Pulse' })
    fireEvent.click(screen.getByRole('button', { name: '创建“网页收藏”并保存' }))

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith('/api/v1/sources', expect.objectContaining({
        method: 'POST',
      }))
      expect(fetch).toHaveBeenCalledWith(
        '/api/v1/sources/source-2/entries',
        expect.objectContaining({ method: 'POST' }),
      )
    })
    expect(screen.getByRole('status')).toHaveTextContent('已创建“网页收藏”并加入保存队列')
    const createCall = vi.mocked(fetch).mock.calls.find(([url, init]) =>
      String(url).endsWith('/api/v1/sources') && init?.method === 'POST')
    expect(JSON.parse(String(createCall?.[1]?.body)).locator).toMatch(/^reading-list-/)
  })

  it('re-enables a paused Manual Source instead of creating a conflicting one', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    const pausedSource = {
      ...source,
      id: 'manual-paused',
      name: '旧网页收藏',
      kind: 'manual',
      locator: 'reading-list',
      normalized_locator: 'reading-list',
      enabled: false,
    }
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        return new Response(JSON.stringify([source, pausedSource]), { status: 200 })
      }
      if (url.endsWith('/api/v1/sources/manual-paused') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ ...pausedSource, enabled: true }), { status: 200 })
      }
      return defaultFetch(input, init)
    })
    window.history.replaceState(null, '', '/#save?url=https%3A%2F%2Fexample.com%2Fpaused&title=Paused')

    renderApp()
    await screen.findByRole('heading', { name: '保存到 Pulse' })
    expect(screen.getByLabelText('保存到')).toHaveValue('manual-paused')
    fireEvent.click(screen.getByRole('button', { name: '保存网页' }))

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith('/api/v1/sources/manual-paused', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ enabled: true }),
      }))
      expect(fetch).toHaveBeenCalledWith(
        '/api/v1/sources/manual-paused/entries',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  it('refreshes the save form when a reused popup receives another page', async () => {
    window.history.replaceState(null, '', '/#save?url=https%3A%2F%2Fexample.com%2Ffirst&title=First')
    renderApp()
    await screen.findByRole('heading', { name: '保存到 Pulse' })

    window.location.hash = '#save?url=https%3A%2F%2Fexample.com%2Fsecond&title=Second'
    window.dispatchEvent(new HashChangeEvent('hashchange'))

    await waitFor(() => {
      expect(screen.getByLabelText('网页地址')).toHaveValue('https://example.com/second')
      expect(screen.getByLabelText('标题')).toHaveValue('Second')
    })
  })

  it('rejects unsafe bookmarklet URLs before submitting', async () => {
    window.history.replaceState(null, '', '/#save?url=javascript%3Aalert(1)&title=Unsafe')

    renderApp()
    await screen.findByRole('heading', { name: '保存到 Pulse' })
    fireEvent.click(screen.getByRole('button', { name: '创建“网页收藏”并保存' }))

    expect(screen.getByRole('alert')).toHaveTextContent('只支持 HTTP 或 HTTPS 网页地址')
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/entries'))).toBe(false)
  })

  it('marks all entries or only the selected source as read from the reader toolbar', async () => {
    renderApp()
    await screen.findByText('Reader article')

    fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/stories', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ read: true }),
      }))
    })

    fireEvent.click(screen.getByRole('button', { name: 'Example Feed' }))
    await screen.findByRole('heading', { name: 'Example Feed' })
    fireEvent.click(screen.getByRole('button', { name: '将 Example Feed 全部标记为已读' }))
    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/v1/stories?source_id=source-1', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ read: true }),
      }))
    })
  })

  it('dismisses a successful batch-read notice without clearing a later error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let markReadAttempts = 0
      const defaultFetch = vi.mocked(fetch).getMockImplementation()!
      vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/stories') && init?.method === 'PATCH') {
          markReadAttempts += 1
          if (markReadAttempts === 2) {
            return new Response(JSON.stringify({ detail: '批量标记失败' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            })
          }
        }
        return defaultFetch(input, init)
      })

      renderApp()
      await screen.findByText('Reader article')

      fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
      await screen.findByText('已将 1 篇文章标记为已读')
      await vi.advanceTimersByTimeAsync(4_000)
      expect(screen.queryByText('已将 1 篇文章标记为已读')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
      await screen.findByText('批量标记失败')
      vi.advanceTimersByTime(4_000)

      expect(screen.getByText('批量标记失败')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not let an earlier success timer clear a later reader error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let markReadAttempts = 0
      const defaultFetch = vi.mocked(fetch).getMockImplementation()!
      vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/stories') && init?.method === 'PATCH') {
          markReadAttempts += 1
          if (markReadAttempts === 2) {
            return new Response(JSON.stringify({ detail: '第二次批量标记失败' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            })
          }
        }
        return defaultFetch(input, init)
      })

      renderApp()
      await screen.findByText('Reader article')
      fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
      await screen.findByText('已将 1 篇文章标记为已读')
      await vi.advanceTimersByTimeAsync(1_000)

      fireEvent.click(screen.getByRole('button', { name: '将全部文章标记为已读' }))
      await screen.findByText('第二次批量标记失败')
      await vi.advanceTimersByTimeAsync(3_000)

      expect(screen.getByText('第二次批量标记失败')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows an empty state and reloads sources', async () => {
    let sourceLoads = 0
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources')) {
        sourceLoads += 1
        return new Response(JSON.stringify(sourceLoads === 1 ? [] : [source]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/v1/folders') || url.includes('/api/v1/entries')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: '管理信息源' }))
    expect(await screen.findByText('还没有信息源')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重新载入' }))
    expect(await screen.findByRole('heading', { name: 'Example Feed' })).toBeInTheDocument()
  })

  it('shows unfiled sources at the root when the folder list is null', async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v1/folders')) {
        return new Response('null', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/v1/sources')) {
        return new Response(JSON.stringify([source]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/entries')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    renderApp()

    expect(await screen.findByRole('button', { name: 'Example Feed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tech，1 个订阅源' })).not.toBeInTheDocument()
  })

  it('reports loading, creation, and refresh errors', async () => {
    let failSourceLoad = true
    let failPreview = false
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        if (failSourceLoad) {
          failSourceLoad = false
          return new Response(JSON.stringify({ detail: '数据库暂时不可用' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/api/v1/folders') || url.includes('/api/v1/entries')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/api/v1/sources/preview') && failPreview) {
        return new Response('not-json', { status: 500 })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    window.history.replaceState(null, '', '/sources')
    renderApp()
    expect(await screen.findByText('暂时无法加载')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await screen.findByText('还没有信息源')

    fireEvent.click(screen.getAllByRole('button', { name: '添加信息源' })[1])
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Broken Feed' } })
    fireEvent.change(screen.getByLabelText('Feed 地址'), {
      target: { value: 'https://broken.example/feed' },
    })
    failPreview = true
    fireEvent.click(screen.getByRole('button', { name: '测试并预览' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('请求失败（500）')

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows an unread count next to each source and hides it when zero', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        return new Response(JSON.stringify([
          { ...source, unread_count: 7 },
          { ...source, id: 'source-2', name: 'Quiet Feed', unread_count: 0 },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    const sidebar = await screen.findByRole('navigation', { name: '移动导航抽屉' })
    const feed = await within(sidebar).findByRole('button', { name: /Example Feed/ })
    expect(within(feed).getByText('7')).toBeInTheDocument()
    const quiet = within(sidebar).getByRole('button', { name: /Quiet Feed/ })
    expect(within(quiet).queryByText('0')).not.toBeInTheDocument()
  })

  it('shows the total unread count on the unread stream item', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        return new Response(JSON.stringify([
          { ...source, unread_count: 3 },
          { ...source, id: 'source-2', name: 'Second Feed', unread_count: 4 },
        ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    const sidebar = await screen.findByRole('navigation', { name: '移动导航抽屉' })
    const unreadLink = await within(sidebar).findByRole('link', { name: /未读/ })
    expect(within(unreadLink).getByText('7')).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('(7) Pulse'))
  })

  it.each([
    { path: '/', link: /未读/, heading: '未读' },
    { path: '/inbox', link: /全部文章/, heading: '全部文章' },
    { path: '/starred', link: '收藏', heading: '收藏' },
    { path: '/later', link: '稍后阅读', heading: '稍后阅读' },
  ])('scrolls the stream back to the top when re-clicking $heading', async ({ path, link, heading }) => {
    window.history.replaceState(null, '', path)

    renderApp()
    await screen.findByRole('heading', { name: heading })
    await screen.findByText('Reader article')
    scrollTo.mockClear()

    fireEvent.click(screen.getByRole('link', { name: link }))

    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(scrollTo.mock.contexts.at(-1)).toHaveAttribute('aria-label', '文章列表')
  })

  it('refreshes source counts after marking an entry read', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        return new Response(JSON.stringify([{ ...source, unread_count: 5 }]), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })

    const sourcesGets = () => vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url).endsWith('/api/v1/sources') && !init?.method).length

    renderApp()
    await screen.findByText('Reader article')
    expect(sourcesGets()).toBe(1)

    fireEvent.click(screen.getByText('Reader article'))
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
        String(url).endsWith('/api/v1/stories/story-1') && init?.method === 'PATCH')).toBe(true)
    })
    await waitFor(() => expect(sourcesGets()).toBeGreaterThanOrEqual(2))
  })

  it('does not show the Source sync indicator during reader activity', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let sourceReads = 0
    let releaseRefresh: (() => void) | undefined
    const pendingRefresh = new Promise<Response>((resolve) => {
      releaseRefresh = () => resolve(new Response(JSON.stringify([source]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))
    })
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/v1/sources') && !init?.method) {
        sourceReads += 1
        return sourceReads === 1
          ? new Response(JSON.stringify([source]), { status: 200, headers: { 'Content-Type': 'application/json' } })
          : pendingRefresh
      }
      return defaultFetch(input, init)
    })

    renderApp()
    await screen.findByText('Reader article')
    expect(screen.queryByText('正在同步信息源…')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Reader article'))
    await waitFor(() => expect(sourceReads).toBe(2))
    expect(screen.queryByText('正在同步信息源…')).not.toBeInTheDocument()

    releaseRefresh?.()
    await pendingRefresh
  })

  it('applies a visible library change without showing a prompt when the list is at the top', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let includeNewStory = false
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/stories') && !init?.method) {
        const stories = includeNewStory
          ? [realtimeStory('story-2', 'New article'), realtimeStory('story-1', 'Existing article')]
          : [realtimeStory('story-1', 'Existing article')]
        return new Response(JSON.stringify(realtimePage(stories)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    expect(await screen.findByText('Existing article')).toBeInTheDocument()
    const eventSource = FakeEventSource.instances.at(-1)!
    eventSource.open()
    includeNewStory = true
    eventSource.emit('library-change', JSON.stringify({ source_id: 'source-1' }))

    expect(await screen.findByText('New article')).toBeInTheDocument()
    expect(screen.queryByText('有 1 条新内容')).not.toBeInTheDocument()
  })

  it('does not count a new Source Entry joined to an existing Story as new content', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let includeJoinedEntry = false
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/sources/source-1/entries') && !init?.method) {
        const makeEntry = (id: string, title: string) => ({
          entry: {
            id,
            source_id: 'source-1',
            identity_key: `external:${id}`,
            source_title: title,
            content_html: `<p>${title} body</p>`,
            discovered_at: '2026-07-25T00:00:00Z',
          },
          story: { id: 'story-1', entry_count: includeJoinedEntry ? 2 : 1, source_count: 1 },
        })
        const entries = includeJoinedEntry
          ? [makeEntry('entry-2', 'Joined version'), makeEntry('entry-1', 'Existing article')]
          : [makeEntry('entry-1', 'Existing article')]
        return new Response(JSON.stringify({
          entries,
          total_entries: entries.length,
          reader_counts: {
            inbox_stories: 1,
            unread_stories: 1,
            starred_stories: 0,
            later_stories: 0,
            hidden_stories: 0,
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    fireEvent.click(await screen.findByRole('button', { name: 'Example Feed' }))
    expect(await screen.findByText('Existing article')).toBeInTheDocument()
    const eventSource = FakeEventSource.instances.at(-1)!
    eventSource.open()
    includeJoinedEntry = true
    eventSource.emit('library-change', JSON.stringify({ source_id: 'source-1' }))

    expect(await screen.findByText('Joined version')).toBeInTheDocument()
    expect(screen.queryByText('有 1 条新内容')).not.toBeInTheDocument()
  })

  it('keeps the reading position stable and prompts for changes while hidden or scrolled', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let includeNewStory = false
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/stories') && !init?.method) {
        const stories = includeNewStory
          ? [realtimeStory('story-2', 'New article'), realtimeStory('story-1', 'Existing article')]
          : [realtimeStory('story-1', 'Existing article')]
        return new Response(JSON.stringify(realtimePage(stories)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    expect(await screen.findByText('Existing article')).toBeInTheDocument()
    const eventSource = FakeEventSource.instances.at(-1)!
    eventSource.open()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    includeNewStory = true
    eventSource.emit('library-change', JSON.stringify({ source_id: 'source-1' }))

    expect(await screen.findByText('有 1 条新内容')).toBeInTheDocument()
    expect(screen.queryByText('New article')).not.toBeInTheDocument()

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    fireEvent.click(screen.getByRole('button', { name: '加载 1 条新内容' }))
    expect(await screen.findByText('New article')).toBeInTheDocument()
  })

  it('does not hot-replace an expanded Story when a new library change arrives', async () => {
    const defaultFetch = vi.mocked(fetch).getMockImplementation()!
    let includeNewStory = false
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/stories') && !init?.method) {
        const stories = includeNewStory
          ? [realtimeStory('story-2', 'New article'), realtimeStory('story-1', 'Existing article')]
          : [realtimeStory('story-1', 'Existing article')]
        return new Response(JSON.stringify(realtimePage(stories)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return defaultFetch(input, init)
    })

    renderApp()
    fireEvent.click(await screen.findByText('Existing article'))
    expect(screen.getByText('Existing article body')).toBeInTheDocument()
    const eventSource = FakeEventSource.instances.at(-1)!
    eventSource.open()
    includeNewStory = true
    eventSource.emit('library-change', JSON.stringify({ source_id: 'source-1' }))

    expect(await screen.findByText('有 1 条新内容')).toBeInTheDocument()
    expect(screen.getByText('Existing article body')).toBeInTheDocument()
    expect(screen.queryByText('New article')).not.toBeInTheDocument()
  })
})
