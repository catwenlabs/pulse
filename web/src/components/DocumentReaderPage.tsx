import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'

import {
  createDocumentBookmark,
  createDocumentNote,
  deleteDocumentBookmark,
  deleteDocumentNote,
  getDocument,
  listDocumentBookmarks,
  listDocumentNotes,
  saveDocumentProgress,
  updateDocumentNote,
  type Document,
  type DocumentBookmark,
  type DocumentNote,
  type DocumentProgress,
  type DocumentSummary,
} from '../api'
import { highlightContentHtml, normalizePassage, type HighlightPassage } from '../lib/documentHighlights'
import { measureTextOffsetAtY, measureTopForTextOffset } from '../lib/documentProgress'
import { resolveDocumentAssets } from './documentAssets'
import { HighlightPopover, type HighlightAnchor } from './HighlightPopover'
import { ImageLightbox } from './ImageLightbox'
import { SelectionChatSurface } from './SelectionChatSurface'
import { ReaderToolbar, type ReaderToolView } from './readerToolbar'
import { readerTypographyStyle, useReaderTypography, type ReaderTypography } from './readerTypography'

const PROGRESS_SAVE_DELAY_MS = 1200
// Progress is recorded from an anchor line this many pixels below the
// scrollport top — roughly the first line of readable text.
const READING_ANCHOR_OFFSET_PX = 80
const SIDEBAR_STORAGE_KEY = 'pulse.reader-sidebar'

function loadSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) !== 'closed'
  } catch {
    return true
  }
}

function progressKey(progress: DocumentProgress): string {
  return `${progress.chapter_index}:${progress.text_offset ?? ''}:${progress.scroll_ratio.toFixed(3)}`
}

interface DocumentReaderPageProps {
  documentID: string
  initialProgress?: DocumentProgress
  chromeVisible?: boolean
  onToggleChrome?: () => void
}

// DocumentReaderPage renders one book as continuous scrolling chapters with a
// chapter sidebar, restoring and persisting the reading position (chapter
// index plus the scrolled fraction within it).
export function DocumentReaderPage({ documentID, initialProgress, chromeVisible = true, onToggleChrome }: DocumentReaderPageProps) {
  const documentQuery = useQuery({
    queryKey: ['documents', documentID],
    queryFn: () => getDocument(documentID),
  })
  const doc = documentQuery.data

  if (documentQuery.isPending) {
    return <p className="px-4 py-6 text-sm text-muted-foreground">加载中…</p>
  }
  if (!doc) {
    return <p className="px-4 py-6 text-sm text-destructive">文档不存在</p>
  }
  return <ReaderBody key={doc.id} document={doc} initialProgress={initialProgress} chromeVisible={chromeVisible} onToggleChrome={onToggleChrome} />
}

function ReaderBody({
  document: doc,
  initialProgress,
  chromeVisible,
  onToggleChrome,
}: {
  document: Document
  initialProgress?: DocumentProgress
  chromeVisible: boolean
  onToggleChrome?: () => void
}) {
  const queryClient = useQueryClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const notesQuery = useQuery({
    queryKey: ['documents', doc.id, 'notes'],
    queryFn: () => listDocumentNotes(doc.id),
  })
  const bookmarksQuery = useQuery({
    queryKey: ['documents', doc.id, 'bookmarks'],
    queryFn: () => listDocumentBookmarks(doc.id),
  })
  const [createdBookmarks, setCreatedBookmarks] = useState<DocumentBookmark[]>([])
  const [deletedBookmarkIds, setDeletedBookmarkIds] = useState<Set<string>>(() => new Set())
  const [savingBookmark, setSavingBookmark] = useState(false)
  const [bookmarkError, setBookmarkError] = useState('')
  const bookmarks = useMemo(() => {
    const fetched = Array.isArray(bookmarksQuery.data) ? bookmarksQuery.data : []
    const seen = new Set<string>()
    const merged: DocumentBookmark[] = []
    for (const item of [...fetched, ...createdBookmarks]) {
      if (deletedBookmarkIds.has(item.id) || seen.has(item.id)) continue
      seen.add(item.id)
      merged.push(item)
    }
    return merged.sort((a, b) =>
      a.chapter_index !== b.chapter_index ? a.chapter_index - b.chapter_index : a.scroll_ratio - b.scroll_ratio)
  }, [bookmarksQuery.data, createdBookmarks, deletedBookmarkIds])
  const [createdNotes, setCreatedNotes] = useState<DocumentNote[]>([])
  // Note edits applied on top of query data and created notes, keyed by id.
  const [noteRevisions, setNoteRevisions] = useState<Map<string, DocumentNote>>(() => new Map())
  // Note ids removed while this reader is open; filtered from every list.
  const [deletedNoteIds, setDeletedNoteIds] = useState<Set<string>>(() => new Set())
  const withRevisions = useCallback(
    (note: DocumentNote) => noteRevisions.get(note.id) ?? note,
    [noteRevisions],
  )
  const notes = useMemo(
    () => [...(notesQuery.data ?? []).map(withRevisions), ...createdNotes.map(withRevisions)]
      .filter((note) => !deletedNoteIds.has(note.id)),
    [notesQuery.data, createdNotes, withRevisions, deletedNoteIds],
  )
  // The floating reader toolbar and its active panel; null means closed.
  const [tool, setTool] = useState<ReaderToolView | null>(null)
  // Apple-Books-style highlighting: 划线 saves immediately and colors the
  // text; the note is added or edited afterwards.
  const [highlightNotice, setHighlightNotice] = useState<DocumentNote | null>(null)
  const [editingNote, setEditingNote] = useState<DocumentNote | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [highlightError, setHighlightError] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [noteError, setNoteError] = useState('')
  const [activeHighlight, setActiveHighlight] = useState<HighlightAnchor | null>(null)
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null)
  const [readingStatus, setReadingStatus] = useState<{ chapterIndex: number; percent: number }>(() => {
    const chapterCount = Math.max(doc.chapters.length, 1)
    const start = initialProgress ?? doc.progress
    if (!start) return { chapterIndex: 0, percent: 0 }
    const pct = Math.min(100, Math.max(0, Math.round(((start.chapter_index + start.scroll_ratio) / chapterCount) * 100)))
    return { chapterIndex: start.chapter_index, percent: pct }
  })

  const saveHighlight = async (chapterIndex: number, selection: string) => {
    setHighlightError('')
    // Selecting the same passage twice must not create duplicate notes: the
    // existing note wins and the notice still offers 添加笔记.
    const duplicate = notes.find((note) =>
      note.chapter_index === chapterIndex && normalizePassage(note.highlight) === normalizePassage(selection))
    if (duplicate) {
      setHighlightNotice(duplicate)
      return
    }
    try {
      const created = await createDocumentNote(doc.id, {
        chapter_index: chapterIndex,
        highlight: selection,
      })
      setCreatedNotes((current) => [...current, created])
      setHighlightNotice(created)
    } catch (cause) {
      setHighlightError(cause instanceof Error ? cause.message : '保存划线失败')
    }
  }

  const removeHighlight = async (noteId: string) => {
    setHighlightError('')
    try {
      await deleteDocumentNote(noteId)
      setDeletedNoteIds((current) => new Set(current).add(noteId))
      setHighlightNotice((notice) => (notice?.id === noteId ? null : notice))
      setActiveHighlight((current) => (current?.noteId === noteId ? null : current))
      // Removing the note being edited drops the editor back to the list.
      if (editingNote?.id === noteId) {
        setEditingNote(null)
        setTool((current) => (current === 'edit' ? 'notes' : current))
      }
    } catch (cause) {
      setHighlightError(cause instanceof Error ? cause.message : '取消划线失败')
    }
  }

  const startEditingNote = useCallback((note: DocumentNote) => {
    setEditingNote(note)
    setNoteDraft(note.note ?? '')
    setNoteError('')
    setTool('edit')
  }, [])

  const cancelEditingNote = useCallback(() => {
    setEditingNote(null)
    setNoteDraft('')
    setNoteError('')
    setTool('notes')
  }, [])

  const saveNoteText = useCallback(async (noteId: string, text: string, color?: string) => {
    const payload = color !== undefined ? { note: text, highlight_color: color } : { note: text }
    const updated = await updateDocumentNote(noteId, payload)
    setNoteRevisions((current) => new Map(current).set(updated.id, updated))
  }, [])

  const saveNote = async () => {
    if (!editingNote) return
    setSavingNote(true)
    setNoteError('')
    try {
      await saveNoteText(editingNote.id, noteDraft)
      setEditingNote(null)
      setNoteDraft('')
      setHighlightNotice(null)
      setTool('notes')
    } catch (cause) {
      setNoteError(cause instanceof Error ? cause.message : '保存笔记失败')
    } finally {
      setSavingNote(false)
    }
  }
  const sectionRefs = useRef(new Map<number, HTMLElement>())
  const restoredKeyRef = useRef<string | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSavedRef = useRef('')
  const latestProgressRef = useRef<DocumentProgress | null>(initialProgress ?? doc.progress ?? null)
  const dirtyRef = useRef(false)
  const pendingTypographyAnchorRef = useRef<DocumentProgress | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => loadSidebarOpen())
  const updateSidebarOpen = useCallback((open: boolean) => {
    setSidebarOpen(open)
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, open ? 'open' : 'closed')
    } catch {
      // Persistence is best-effort.
    }
  }, [])
  const toolOpenOnPointerDownRef = useRef(false)
  const rawTypographyControls = useReaderTypography()
  const contentStyle = useMemo(
    () => readerTypographyStyle(rawTypographyControls.typography),
    [rawTypographyControls.typography],
  )

  useEffect(() => {
    if (!chromeVisible) setTool(null)
  }, [chromeVisible])

  const handleReaderClick = useCallback((event: MouseEvent<HTMLElement>) => {
    if (toolOpenOnPointerDownRef.current) {
      toolOpenOnPointerDownRef.current = false
      return
    }
    if (tool !== null) return
    if (window.getSelection()?.toString().trim()) return
    const target = event.target instanceof Element ? event.target : null
    if (target instanceof HTMLImageElement && target.closest('.document-content')) {
      const src = target.currentSrc || target.getAttribute('src') || ''
      if (src !== '') {
        setActiveHighlight(null)
        setLightboxImage({ src, alt: target.alt || '' })
      }
      return
    }
    const highlightMark = target?.closest<HTMLElement>('mark.document-highlight[data-note-id]')
    if (highlightMark) {
      const noteId = highlightMark.dataset.noteId ?? ''
      if (noteId !== '') {
        if (activeHighlight?.noteId === noteId) {
          setActiveHighlight(null)
          return
        }
        const rect = highlightMark.getBoundingClientRect()
        setActiveHighlight({
          noteId,
          left: rect.left + rect.width / 2,
          top: rect.top,
          bottom: rect.bottom,
        })
      }
      return
    }
    if (!onToggleChrome) return
    if (target?.closest('a, button, input, textarea, select, summary, [role="button"], [role="dialog"], [role="menu"], mark.document-highlight')) {
      return
    }
    onToggleChrome()
  }, [activeHighlight?.noteId, onToggleChrome, tool])

  const scrollToChapter = useCallback((index: number, block: ScrollLogicalPosition = 'start') => {
    sectionRefs.current.get(index)?.scrollIntoView({ block, behavior: 'auto' })
  }, [])

  // jumpToNote centers the note's highlight mark in the reading flow and
  // closes the toolbar; when the passage no longer matches the chapter text
  // it falls back to the chapter top.
  const jumpToNote = useCallback((note: DocumentNote) => {
    const mark = containerRef.current?.querySelector(`mark.document-highlight[data-note-id="${CSS.escape(note.id)}"]`)
    if (mark instanceof HTMLElement) mark.scrollIntoView({ block: 'center', behavior: 'smooth' })
    else scrollToChapter(note.chapter_index)
    setTool(null)
  }, [scrollToChapter])

  // scrollToProgress places the anchor line at the saved character offset when
  // available and measurable, falling back to the saved chapter scroll_ratio.
  const scrollToProgress = useCallback((progress: DocumentProgress) => {
    const container = containerRef.current
    const section = sectionRefs.current.get(progress.chapter_index)
    if (!container || !section) return
    const anchorY = container.getBoundingClientRect().top + READING_ANCHOR_OFFSET_PX
    if (progress.text_offset !== undefined) {
      const content = section.querySelector<HTMLElement>('.document-content')
      const targetTop = content ? measureTopForTextOffset(content, progress.text_offset) : undefined
      if (targetTop !== undefined) {
        container.scrollTop += targetTop - anchorY
        return
      }
    }
    const sectionRect = section.getBoundingClientRect()
    container.scrollTop += sectionRect.top + progress.scroll_ratio * sectionRect.height - anchorY
  }, [])

  // Restore the initial bookmark target or saved reading position on mount,
  // and also when a background refetch delivers fresher progress before the
  // user has started scrolling.
  useEffect(() => {
    if (dirtyRef.current) return
    const target = initialProgress ?? doc.progress
    if (!target) return
    const key = progressKey(target)
    if (key === restoredKeyRef.current) return
    restoredKeyRef.current = key
    lastSavedRef.current = key
    latestProgressRef.current = target
    scrollToProgress(target)
    const chapterCount = Math.max(doc.chapters.length, 1)
    const percent = Math.min(100, Math.max(0, Math.round(((target.chapter_index + target.scroll_ratio) / chapterCount) * 100)))
    setReadingStatus((prev) =>
      prev.chapterIndex === target.chapter_index && prev.percent === percent
        ? prev
        : { chapterIndex: target.chapter_index, percent },
    )
  }, [doc.chapters.length, doc.progress, initialProgress, scrollToProgress])

  const currentProgress = useCallback((): DocumentProgress => {
    const container = containerRef.current
    if (!container) return { chapter_index: 0, scroll_ratio: 0 }
    const sections = [...sectionRefs.current.entries()].sort((left, right) => left[0] - right[0])
    const anchorY = container.getBoundingClientRect().top + READING_ANCHOR_OFFSET_PX
    let chapter = 0
    let ratio = 0
    let activeSection: HTMLElement | null = null
    for (const [index, section] of sections) {
      const rect = section.getBoundingClientRect()
      if (rect.top <= anchorY) {
        chapter = index
        ratio = Math.min(Math.max((anchorY - rect.top) / Math.max(rect.height, 1), 0), 1)
        activeSection = section
      }
    }
    const content = activeSection?.querySelector<HTMLElement>('.document-content')
    const textOffset = content ? measureTextOffsetAtY(content, anchorY) : undefined
    return textOffset !== undefined
      ? { chapter_index: chapter, scroll_ratio: ratio, text_offset: textOffset }
      : { chapter_index: chapter, scroll_ratio: ratio }
  }, [])

  const typographyControls = useMemo(() => ({
    typography: rawTypographyControls.typography,
    update: (patch: Partial<ReaderTypography>) => {
      const layoutChanged =
        patch.fontSize !== undefined ||
        patch.fontFamily !== undefined ||
        patch.lineHeight !== undefined ||
        patch.letterSpacing !== undefined
      if (layoutChanged) {
        pendingTypographyAnchorRef.current = currentProgress()
      }
      rawTypographyControls.update(patch)
    },
    reset: () => {
      pendingTypographyAnchorRef.current = currentProgress()
      rawTypographyControls.reset()
    },
  }), [currentProgress, rawTypographyControls])

  // Keep the current reading line anchored when font size or spacing changes.
  useLayoutEffect(() => {
    const anchor = pendingTypographyAnchorRef.current
    if (!anchor) return
    pendingTypographyAnchorRef.current = null
    scrollToProgress(anchor)
  }, [rawTypographyControls.typography, scrollToProgress])

  const updateReadingStatus = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const sections = [...sectionRefs.current.entries()].sort((left, right) => left[0] - right[0])
    const anchorY = container.getBoundingClientRect().top + READING_ANCHOR_OFFSET_PX
    let chapter = 0
    let ratio = 0
    for (const [index, section] of sections) {
      const rect = section.getBoundingClientRect()
      if (rect.top <= anchorY) {
        chapter = index
        ratio = Math.min(Math.max((anchorY - rect.top) / Math.max(rect.height, 1), 0), 1)
      }
    }
    const chapterCount = Math.max(doc.chapters.length, 1)
    const percent = Math.min(100, Math.max(0, Math.round(((chapter + ratio) / chapterCount) * 100)))
    setReadingStatus((prev) =>
      prev.chapterIndex === chapter && prev.percent === percent ? prev : { chapterIndex: chapter, percent },
    )
  }, [doc.chapters.length])

  const saveProgressNow = useCallback((options?: { keepalive?: boolean }) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const progress =
      containerRef.current && sectionRefs.current.size > 0
        ? currentProgress()
        : latestProgressRef.current
    if (!progress) return
    latestProgressRef.current = progress
    dirtyRef.current = false
    const key = progressKey(progress)
    if (key === lastSavedRef.current) return
    lastSavedRef.current = key
    queryClient.setQueryData<Document>(['documents', doc.id], (current) =>
      current ? { ...current, progress } : current,
    )
    queryClient.setQueriesData<DocumentSummary[]>(
      {
        queryKey: ['documents'],
        predicate: (query) => query.queryKey.length === 2 && Array.isArray(query.state.data),
      },
      (current) =>
        current?.map((item) => (item.id === doc.id ? { ...item, progress } : item)),
    )
    void saveDocumentProgress(doc.id, progress, options).catch(() => undefined)
  }, [currentProgress, doc.id, queryClient])

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      saveProgressNow()
    }, PROGRESS_SAVE_DELAY_MS)
  }, [saveProgressNow])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const onScroll = () => {
      latestProgressRef.current = currentProgress()
      dirtyRef.current = true
      setActiveHighlight(null)
      updateReadingStatus()
      scheduleSave()
    }
    // pagehide and visibilitychange(hidden) flush the latest position with
    // keepalive so mobile backgrounding or tab closing does not drop it.
    const flushOnLeave = () => {
      if (dirtyRef.current) saveProgressNow({ keepalive: true })
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushOnLeave()
    }
    container.addEventListener('scroll', onScroll)
    window.addEventListener('pagehide', flushOnLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      container.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', flushOnLeave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (dirtyRef.current) saveProgressNow({ keepalive: true })
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [currentProgress, scheduleSave, saveProgressNow, updateReadingStatus])

  const chapters = useMemo(() => doc.chapters, [doc.chapters])
  const highlightsByChapter = useMemo(() => {
    const map = new Map<number, HighlightPassage[]>()
    for (const note of notes) {
      const passage: HighlightPassage = {
        id: note.id,
        highlight: note.highlight,
        hasNote: Boolean(note.note?.trim()),
        color: note.highlight_color,
      }
      const passages = map.get(note.chapter_index)
      if (passages) passages.push(passage)
      else map.set(note.chapter_index, [passage])
    }
    return map
  }, [notes])

  const activeHighlightNote = useMemo(
    () => (activeHighlight ? notes.find((note) => note.id === activeHighlight.noteId) ?? null : null),
    [activeHighlight, notes],
  )

  // Highlight marks are baked into the chapter HTML before React renders it.
  // Painting them onto the live DOM would be wiped by React 19, which resets
  // innerHTML on every re-render of dangerouslySetInnerHTML content.
  const chapterHtml = useMemo(() => {
    const map = new Map<number, string>()
    for (const chapter of chapters) {
      const resolved = resolveDocumentAssets(chapter.content_html, doc.id)
      const passages = highlightsByChapter.get(chapter.index) ?? []
      map.set(chapter.index, passages.length > 0 ? highlightContentHtml(resolved, passages) : resolved)
    }
    return map
  }, [chapters, doc.id, highlightsByChapter])

  const addBookmark = useCallback(async (customLabel: string) => {
    setSavingBookmark(true)
    setBookmarkError('')
    try {
      const progress = currentProgress()
      const trimmed = customLabel.trim()
      const label = trimmed !== '' ? trimmed : (chapters[progress.chapter_index]?.title || `第 ${progress.chapter_index + 1} 章`)
      const created = await createDocumentBookmark(doc.id, {
        chapter_index: progress.chapter_index,
        scroll_ratio: progress.scroll_ratio,
        ...(progress.text_offset !== undefined ? { text_offset: progress.text_offset } : {}),
        label,
      })
      setCreatedBookmarks((current) => [...current, created])
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
    } catch (cause) {
      setBookmarkError(cause instanceof Error ? cause.message : '添加书签失败')
    } finally {
      setSavingBookmark(false)
    }
  }, [chapters, currentProgress, doc.id, queryClient])

  const removeBookmark = useCallback(async (bookmarkId: string) => {
    setBookmarkError('')
    try {
      await deleteDocumentBookmark(doc.id, bookmarkId)
      setDeletedBookmarkIds((current) => new Set(current).add(bookmarkId))
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
    } catch (cause) {
      setBookmarkError(cause instanceof Error ? cause.message : '删除书签失败')
    }
  }, [doc.id, queryClient])

  const jumpToBookmark = useCallback((bookmark: DocumentBookmark) => {
    scrollToProgress({
      chapter_index: bookmark.chapter_index,
      scroll_ratio: bookmark.scroll_ratio,
      ...(bookmark.text_offset !== undefined ? { text_offset: bookmark.text_offset } : {}),
    })
    const chapterCount = Math.max(doc.chapters.length, 1)
    const percent = Math.min(100, Math.max(0, Math.round(((bookmark.chapter_index + bookmark.scroll_ratio) / chapterCount) * 100)))
    setReadingStatus({ chapterIndex: bookmark.chapter_index, percent })
    setTool(null)
  }, [doc.chapters.length, scrollToProgress])

  return (
    <div
      ref={containerRef}
      data-testid="reader-scroll"
      data-reader-theme={typographyControls.typography.theme}
      className="reader-surface relative flex h-full min-h-0 w-full overflow-y-auto"
    >
      <div
        role="progressbar"
        aria-label="阅读进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={readingStatus.percent}
        className="pointer-events-none fixed top-0 left-0 right-0 z-30 h-0.5 bg-transparent"
      >
        <div
          className="h-full bg-primary/70 transition-[width] duration-150"
          style={{ width: `${readingStatus.percent}%` }}
        />
      </div>
      {sidebarOpen ? (
        <aside
          aria-label="目录"
          className="sticky top-0 h-full w-56 shrink-0 overflow-y-auto border-r border-border p-3 max-md:hidden"
        >
          <div className="mb-2 flex items-center justify-between gap-1 px-2">
            <p className="min-w-0 truncate text-sm font-semibold">{doc.title}</p>
            <button
              type="button"
              aria-label="关闭目录"
              title="关闭目录"
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => updateSidebarOpen(false)}
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </button>
          </div>
          <ul className="space-y-0.5">
            {chapters.map((chapter) => {
              const isCurrent = readingStatus.chapterIndex === chapter.index
              return (
                <li key={chapter.index}>
                  <button
                    type="button"
                    aria-current={isCurrent ? 'location' : undefined}
                    className={`w-full cursor-pointer truncate rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                      isCurrent ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-accent'
                    }`}
                    onClick={() => scrollToChapter(chapter.index)}
                  >
                    {chapter.title || `第 ${chapter.index + 1} 章`}
                  </button>
                </li>
              )
            })}
          </ul>
        </aside>
      ) : (
        <div className="sticky top-3 z-20 w-0 shrink-0 self-start overflow-visible max-md:hidden">
          <button
            type="button"
            aria-label="打开目录"
            title="打开目录"
            className="ml-3 flex w-max cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => updateSidebarOpen(true)}
          >
            <PanelLeftOpen className="size-4" aria-hidden="true" />
            <span>目录</span>
          </button>
        </div>
      )}
      <main
        className="min-w-0 flex-1 px-4 py-6 max-md:pt-[max(1.5rem,env(safe-area-inset-top))] max-md:pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8"
        onPointerDownCapture={() => { toolOpenOnPointerDownRef.current = tool !== null }}
        onClick={handleReaderClick}
      >
        <div className="mx-auto max-w-[720px]">
          <h1 className="mb-1 text-2xl font-semibold">{doc.title}</h1>
          {doc.author && <p className="mb-6 text-sm text-muted-foreground">{doc.author}</p>}
          <a
            className="mb-4 ml-2 inline-block rounded-md border border-border px-2 py-1 text-xs text-muted-foreground"
            href={`/api/v1/documents/${doc.id}/original`}
          >
            下载原件
          </a>
          {highlightNotice && !editingNote && (
            <div role="status" aria-label="已添加划线" className="mb-6 flex items-center gap-3 rounded-lg border border-border p-3">
              <p className="min-w-0 flex-1 truncate border-l-2 border-primary/60 pl-2 text-sm text-muted-foreground">
                {highlightNotice.highlight}
              </p>
              <button
                type="button"
                className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                onClick={() => startEditingNote(highlightNotice)}
              >
                添加笔记
              </button>
              <button
                type="button"
                aria-label="关闭提示"
                className="shrink-0 cursor-pointer rounded-md border-0 bg-transparent text-xl text-muted-foreground"
                onClick={() => setHighlightNotice(null)}
              >
                ×
              </button>
            </div>
          )}
          {highlightError !== '' && (
            <div role="alert" className="mb-6 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {highlightError}
            </div>
          )}
          {chapters.map((chapter) => (
            <section
              key={chapter.index}
              data-chapter-index={chapter.index}
              ref={(element) => {
                if (element) sectionRefs.current.set(chapter.index, element)
                else sectionRefs.current.delete(chapter.index)
              }}
              className="mb-12"
            >
              <h2 className="mb-4 text-xl font-semibold">{chapter.title}</h2>
              {/* Chapter HTML is sanitized at import; Pulse owns the reading style. */}
              <SelectionChatSurface
                label={`${doc.title} ${chapter.title || `第 ${chapter.index + 1} 章`}`}
                context={{ document_id: doc.id, chapter_index: chapter.index }}
                onHighlight={(selection) => {
                  setHighlightError('')
                  void saveHighlight(chapter.index, selection)
                }}
                onUnhighlight={(noteId) => {
                  setHighlightError('')
                  void removeHighlight(noteId)
                }}
              >
                <div
                  className="document-content"
                  style={contentStyle}
                  dangerouslySetInnerHTML={{ __html: chapterHtml.get(chapter.index) ?? '' }}
                />
              </SelectionChatSurface>
            </section>
          ))}
        </div>
      </main>
      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={() => setLightboxImage(null)}
        />
      )}
      {activeHighlight && activeHighlightNote && (
        <HighlightPopover
          note={activeHighlightNote}
          anchor={activeHighlight}
          onSaveNote={saveNoteText}
          onRemoveHighlight={removeHighlight}
          onClose={() => setActiveHighlight(null)}
        />
      )}
      <ReaderToolbar
        visible={chromeVisible}
        chapters={chapters}
        activeChapterIndex={readingStatus.chapterIndex}
        onJumpToChapter={(index) => scrollToChapter(index)}
        searchChapters={chapters}
        onJumpToSearchMatch={(chapterIndex, textOffset) => {
          scrollToProgress({ chapter_index: chapterIndex, scroll_ratio: 0, text_offset: textOffset })
        }}
        tool={chromeVisible ? tool : null}
        onToolChange={setTool}
        typographyControls={typographyControls}
        notes={notes}
        bookmarks={bookmarks}
        savingBookmark={savingBookmark}
        bookmarkError={bookmarkError}
        onAddBookmark={(label) => { void addBookmark(label) }}
        onRemoveBookmark={(bookmarkId) => { void removeBookmark(bookmarkId) }}
        onJumpToBookmark={jumpToBookmark}
        chapterTitle={(index) => chapters[index]?.title || `第 ${index + 1} 章`}
        editingNote={editingNote}
        noteDraft={noteDraft}
        onNoteDraftChange={setNoteDraft}
        savingNote={savingNote}
        noteError={noteError}
        onSaveNote={() => { void saveNote() }}
        onCancelEdit={cancelEditingNote}
        onEditNote={startEditingNote}
        onRemoveNote={(noteId) => {
          setHighlightError('')
          void removeHighlight(noteId)
        }}
        onJumpToNote={jumpToNote}
      />
    </div>
  )
}
