import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useQuery } from '@tanstack/react-query'

import { createDocumentNote, deleteDocumentNote, getDocument, listDocumentNotes, saveDocumentProgress, updateDocumentNote, type Document, type DocumentNote, type DocumentProgress } from '../api'
import { highlightContentHtml, normalizePassage, type HighlightPassage } from '../lib/documentHighlights'
import { measureTextOffsetAtY, measureTopForTextOffset } from '../lib/documentProgress'
import { resolveDocumentAssets } from './documentAssets'
import { SelectionChatSurface } from './SelectionChatSurface'
import { ReaderToolbar, type ReaderToolView } from './readerToolbar'
import { readerTypographyStyle, useReaderTypography } from './readerTypography'

const PROGRESS_SAVE_DELAY_MS = 1200
// Progress is recorded from an anchor line this many pixels below the
// scrollport top — roughly the first line of readable text.
const READING_ANCHOR_OFFSET_PX = 80

function progressKey(progress: DocumentProgress): string {
  return `${progress.chapter_index}:${progress.text_offset ?? ''}:${progress.scroll_ratio.toFixed(3)}`
}

interface DocumentReaderPageProps {
  documentID: string
  chromeVisible?: boolean
  onToggleChrome?: () => void
}

// DocumentReaderPage renders one book as continuous scrolling chapters with a
// chapter sidebar, restoring and persisting the reading position (chapter
// index plus the scrolled fraction within it).
export function DocumentReaderPage({ documentID, chromeVisible = true, onToggleChrome }: DocumentReaderPageProps) {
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
  return <ReaderBody document={doc} chromeVisible={chromeVisible} onToggleChrome={onToggleChrome} />
}

function ReaderBody({
  document: doc,
  chromeVisible,
  onToggleChrome,
}: {
  document: Document
  chromeVisible: boolean
  onToggleChrome?: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const notesQuery = useQuery({
    queryKey: ['documents', doc.id, 'notes'],
    queryFn: () => listDocumentNotes(doc.id),
  })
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

  const saveNote = async () => {
    if (!editingNote) return
    setSavingNote(true)
    setNoteError('')
    try {
      const updated = await updateDocumentNote(editingNote.id, { note: noteDraft })
      setNoteRevisions((current) => new Map(current).set(updated.id, updated))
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
  const restoredRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSavedRef = useRef('')
  const dirtyRef = useRef(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const toolOpenOnPointerDownRef = useRef(false)
  const typographyControls = useReaderTypography()
  const contentStyle = useMemo(() => readerTypographyStyle(typographyControls.typography), [typographyControls.typography])

  useEffect(() => {
    if (!chromeVisible) setTool(null)
  }, [chromeVisible])

  const handleReaderClick = useCallback((event: MouseEvent<HTMLElement>) => {
    if (!onToggleChrome) return
    if (toolOpenOnPointerDownRef.current) {
      toolOpenOnPointerDownRef.current = false
      return
    }
    if (tool !== null) return
    if (window.getSelection()?.toString().trim()) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('a, button, input, textarea, select, summary, [role="button"], [role="dialog"], [role="menu"], mark.document-highlight')) {
      return
    }
    onToggleChrome()
  }, [onToggleChrome, tool])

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

  // Restore the saved position once on mount.
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    if (doc.progress) {
      lastSavedRef.current = progressKey(doc.progress)
      scrollToProgress(doc.progress)
    }
  }, [doc.progress, scrollToProgress])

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

  const saveProgressNow = useCallback((options?: { keepalive?: boolean }) => {
    if (!containerRef.current) return
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    dirtyRef.current = false
    const progress = currentProgress()
    const key = progressKey(progress)
    if (key === lastSavedRef.current) return
    lastSavedRef.current = key
    void saveDocumentProgress(doc.id, progress, options).catch(() => undefined)
  }, [currentProgress, doc.id])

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
      dirtyRef.current = true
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
  }, [scheduleSave, saveProgressNow])

  const chapters = useMemo(() => doc.chapters, [doc.chapters])
  const highlightsByChapter = useMemo(() => {
    const map = new Map<number, HighlightPassage[]>()
    for (const note of notes) {
      const passages = map.get(note.chapter_index)
      if (passages) passages.push({ id: note.id, highlight: note.highlight })
      else map.set(note.chapter_index, [{ id: note.id, highlight: note.highlight }])
    }
    return map
  }, [notes])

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

  return (
    <div ref={containerRef} data-testid="reader-scroll" className="flex h-full min-h-0 w-full overflow-y-auto">
      <aside
        className={`sticky top-0 h-full shrink-0 overflow-y-auto max-md:hidden ${sidebarOpen ? 'w-56 border-r border-border p-3' : 'w-0 overflow-hidden border-r-0 p-0'}`}
      >
        <p className="mb-2 truncate px-2 text-sm font-semibold">{doc.title}</p>
        <ul className="space-y-0.5">
          {chapters.map((chapter) => (
            <li key={chapter.index}>
              <button
                type="button"
                className="w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => scrollToChapter(chapter.index)}
              >
                {chapter.title || `第 ${chapter.index + 1} 章`}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <main
        className="min-w-0 flex-1 px-4 py-6 max-md:pt-[max(1.5rem,env(safe-area-inset-top))] max-md:pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8"
        onPointerDownCapture={() => { toolOpenOnPointerDownRef.current = tool !== null }}
        onClick={handleReaderClick}
      >
        <div className="mx-auto max-w-[720px]">
          <button
            type="button"
            className="mb-3 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground max-md:hidden"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            目录
          </button>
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
      <ReaderToolbar
        visible={chromeVisible}
        chapters={chapters}
        onJumpToChapter={(index) => scrollToChapter(index)}
        tool={chromeVisible ? tool : null}
        onToolChange={setTool}
        typographyControls={typographyControls}
        notes={notes}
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
