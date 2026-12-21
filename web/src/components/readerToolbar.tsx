import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bookmark, BookOpen, ChevronLeft, Highlighter, Search, Settings2, Type } from 'lucide-react'

import type { DocumentBookmark, DocumentChapter, DocumentNote } from '../api'
import { searchDocumentChapters } from '../lib/documentSearch'
import { ReaderTypographyPanel, type ReaderTypographyControls } from './readerTypography'

// ReaderToolbar is the reader's floating tool entry: one bottom-right button
// that opens a menu above it. Each menu item swaps the popover to its panel —
// today the table of contents, bookmarks, typography settings, and the book's
// highlight list — so new reader tools join here instead of growing more
// floating buttons. Stays z-30 so the z-40 selection toolbar covers it while
// text is selected. Closes on Escape and on outside pointer presses; scrolling
// keeps it open.

export type ReaderToolView = 'menu' | 'toc' | 'bookmarks' | 'search' | 'typography' | 'notes' | 'edit'

export interface ReaderTocChapter {
  index: number
  title?: string
}

interface ReaderToolbarProps {
  visible?: boolean
  chapters: readonly ReaderTocChapter[]
  activeChapterIndex?: number
  onJumpToChapter: (chapterIndex: number) => void
  searchChapters?: readonly DocumentChapter[]
  onJumpToSearchMatch?: (chapterIndex: number, textOffset: number) => void
  tool: ReaderToolView | null
  onToolChange: (tool: ReaderToolView | null) => void
  typographyControls: ReaderTypographyControls
  notes: DocumentNote[]
  bookmarks?: DocumentBookmark[]
  savingBookmark?: boolean
  bookmarkError?: string
  onAddBookmark?: (label: string) => void
  onRemoveBookmark?: (bookmarkId: string) => void
  onJumpToBookmark?: (bookmark: DocumentBookmark) => void
  chapterTitle: (chapterIndex: number) => string
  editingNote: DocumentNote | null
  noteDraft: string
  onNoteDraftChange: (draft: string) => void
  savingNote: boolean
  noteError: string
  onSaveNote: () => void
  // Leaving the editor always lands back on the notes list, whether the
  // edit was started from the list or from the highlight notice.
  onCancelEdit: () => void
  onEditNote: (note: DocumentNote) => void
  onRemoveNote: (noteId: string) => void
  onJumpToNote: (note: DocumentNote) => void
}

export function ReaderToolbar({
  visible = true,
  chapters,
  activeChapterIndex,
  onJumpToChapter,
  searchChapters,
  onJumpToSearchMatch,
  tool,
  onToolChange,
  typographyControls,
  notes,
  bookmarks = [],
  savingBookmark = false,
  bookmarkError = '',
  onAddBookmark,
  onRemoveBookmark,
  onJumpToBookmark,
  chapterTitle,
  editingNote,
  noteDraft,
  onNoteDraftChange,
  savingNote,
  noteError,
  onSaveNote,
  onCancelEdit,
  onEditNote,
  onRemoveNote,
  onJumpToNote,
}: ReaderToolbarProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const open = tool !== null

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        onToolChange(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onToolChange(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onToolChange])

  return (
    <div
      ref={rootRef}
      aria-hidden={!visible ? true : undefined}
      className={`fixed bottom-6 right-6 z-30 transition-[transform,opacity] duration-200 motion-reduce:transition-none max-md:bottom-[calc(4.5rem+min(env(safe-area-inset-bottom),12px))] max-md:right-4 ${visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'}`}
    >
      {tool === 'menu' && (
        <div
          role="menu"
          aria-label="阅读工具"
          className="absolute bottom-14 right-0 w-40 rounded-xl border border-border bg-card p-2 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <ReaderToolMenuItem label="目录" onClick={() => onToolChange('toc')}>
            <BookOpen className="size-4" />
          </ReaderToolMenuItem>
          {onAddBookmark && onRemoveBookmark && onJumpToBookmark && (
            <ReaderToolMenuItem label="书签" onClick={() => onToolChange('bookmarks')}>
              <Bookmark className="size-4" />
              <span className="ml-auto tabular-nums text-xs text-muted-foreground">{bookmarks.length}</span>
            </ReaderToolMenuItem>
          )}
          {searchChapters && onJumpToSearchMatch && (
            <ReaderToolMenuItem label="书内搜索" onClick={() => onToolChange('search')}>
              <Search className="size-4" />
            </ReaderToolMenuItem>
          )}
          <ReaderToolMenuItem label="排版设置" onClick={() => onToolChange('typography')}>
            <Type className="size-4" />
          </ReaderToolMenuItem>
          <ReaderToolMenuItem label="本书划线" onClick={() => onToolChange('notes')}>
            <Highlighter className="size-4" />
            <span className="ml-auto tabular-nums text-xs text-muted-foreground">{notes.length}</span>
          </ReaderToolMenuItem>
        </div>
      )}
      {tool === 'toc' && (
        <div
          role="dialog"
          aria-label="目录"
          className="absolute bottom-14 right-0 w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <PanelHeader title="目录" onBack={() => onToolChange('menu')} />
          {chapters.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无目录。</p>
          ) : (
            <ul className="max-h-72 space-y-0.5 overflow-y-auto">
              {chapters.map((chapter) => {
                const isCurrent = activeChapterIndex === chapter.index
                return (
                  <li key={chapter.index}>
                    <button
                      type="button"
                      aria-current={isCurrent ? 'location' : undefined}
                      className={`w-full cursor-pointer truncate rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                        isCurrent
                          ? 'bg-primary/10 font-medium text-primary'
                          : 'text-card-foreground hover:bg-accent hover:text-primary-hover'
                      }`}
                      onClick={() => {
                        onJumpToChapter(chapter.index)
                        onToolChange(null)
                      }}
                    >
                      {chapter.title || `第 ${chapter.index + 1} 章`}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      {tool === 'bookmarks' && onAddBookmark && onRemoveBookmark && onJumpToBookmark && (
        <div
          role="dialog"
          aria-label="书签"
          className="absolute bottom-14 right-0 w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <ReaderBookmarksPanel
            bookmarks={bookmarks}
            chapterCount={chapters.length}
            chapterTitle={chapterTitle}
            saving={savingBookmark}
            error={bookmarkError}
            onBack={() => onToolChange('menu')}
            onAdd={onAddBookmark}
            onRemove={onRemoveBookmark}
            onJump={onJumpToBookmark}
          />
        </div>
      )}
      {tool === 'search' && searchChapters && onJumpToSearchMatch && (
        <div
          role="dialog"
          aria-label="书内搜索"
          className="absolute bottom-14 right-0 w-[min(340px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <ReaderSearchPanel
            chapters={searchChapters}
            onBack={() => onToolChange('menu')}
            onSelectMatch={(chapterIndex, textOffset) => {
              onJumpToSearchMatch(chapterIndex, textOffset)
              onToolChange(null)
            }}
          />
        </div>
      )}
      {tool === 'typography' && (
        <div
          role="dialog"
          aria-label="排版设置"
          className="absolute bottom-14 right-0 w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <PanelHeader title="排版设置" onBack={() => onToolChange('menu')} />
          <ReaderTypographyPanel controls={typographyControls} />
        </div>
      )}
      {tool === 'notes' && (
        <div
          role="dialog"
          aria-label="划线与笔记"
          className="absolute bottom-14 right-0 w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <ReaderNotesPanel
            notes={notes}
            chapterTitle={chapterTitle}
            onBack={() => onToolChange('menu')}
            onEditNote={onEditNote}
            onRemoveNote={onRemoveNote}
            onJumpToNote={onJumpToNote}
          />
        </div>
      )}
      {tool === 'edit' && editingNote && (
        <div
          role="dialog"
          aria-label="编辑笔记"
          className="absolute bottom-14 right-0 w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-card p-4 shadow-[0_18px_50px_rgba(32,29,23,.22)]"
        >
          <ReaderNoteEditor
            highlight={editingNote.highlight}
            noteDraft={noteDraft}
            onNoteDraftChange={onNoteDraftChange}
            savingNote={savingNote}
            noteError={noteError}
            onSaveNote={onSaveNote}
            onCancel={onCancelEdit}
            onBack={onCancelEdit}
          />
        </div>
      )}
      <button
        type="button"
        aria-label="阅读工具"
        aria-expanded={open}
        tabIndex={visible ? 0 : -1}
        className="grid size-11 cursor-pointer place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-[0_8px_24px_rgba(32,29,23,.18)] transition-colors hover:bg-accent hover:text-primary-hover"
        onClick={() => onToolChange(open ? null : 'menu')}
      >
        <Settings2 className="size-5" />
      </button>
    </div>
  )
}

function ReaderToolMenuItem({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-card-foreground transition-colors hover:bg-accent hover:text-primary-hover"
      onClick={onClick}
    >
      {children}
      <span>{label}</span>
    </button>
  )
}

function ReaderSearchPanel({
  chapters,
  onBack,
  onSelectMatch,
}: {
  chapters: readonly DocumentChapter[]
  onBack: () => void
  onSelectMatch: (chapterIndex: number, textOffset: number) => void
}) {
  const [query, setQuery] = useState('')
  const matches = useMemo(() => searchDocumentChapters(chapters, query), [chapters, query])

  return (
    <>
      <PanelHeader title="书内搜索" onBack={onBack} />
      <input
        type="search"
        autoFocus
        placeholder="搜索本书内容…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="mb-3 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
      />
      {query.trim() === '' ? (
        <p className="text-xs text-muted-foreground">输入关键词在全书章节中查找并跳转。</p>
      ) : matches.length === 0 ? (
        <p className="text-xs text-muted-foreground">未找到匹配内容。</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">找到 {matches.length} 处匹配</p>
          <ul className="max-h-64 space-y-1.5 overflow-y-auto">
            {matches.map((item, idx) => (
              <li key={`${item.chapterIndex}:${item.textOffset}:${idx}`}>
                <button
                  type="button"
                  className="w-full cursor-pointer rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-accent"
                  onClick={() => onSelectMatch(item.chapterIndex, item.textOffset)}
                >
                  <span className="block truncate text-[11px] font-medium text-muted-foreground">
                    {item.chapterTitle}
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-xs text-card-foreground">
                    {item.before}
                    <mark className="rounded bg-primary/20 px-0.5 text-foreground">{item.match}</mark>
                    {item.after}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function PanelHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-3 flex items-center gap-1.5 border-b border-border pb-2">
      <button
        type="button"
        aria-label="返回"
        className="cursor-pointer rounded-md border-0 bg-transparent p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-primary-hover"
        onClick={onBack}
      >
        <ChevronLeft className="size-4" />
      </button>
      <span className="text-sm font-medium">{title}</span>
    </div>
  )
}

interface ReaderNotesPanelProps {
  notes: DocumentNote[]
  bookmarks?: DocumentBookmark[]
  savingBookmark?: boolean
  bookmarkError?: string
  onAddBookmark?: (label: string) => void
  onRemoveBookmark?: (bookmarkId: string) => void
  onJumpToBookmark?: (bookmark: DocumentBookmark) => void
  chapterTitle: (chapterIndex: number) => string
  onBack: () => void
  onEditNote: (note: DocumentNote) => void
  onRemoveNote: (noteId: string) => void
  onJumpToNote: (note: DocumentNote) => void
}

function ReaderNotesPanel({ notes, chapterTitle, onBack, onEditNote, onRemoveNote, onJumpToNote }: ReaderNotesPanelProps) {
  return (
    <>
      <PanelHeader title={`划线与笔记 (${notes.length})`} onBack={onBack} />
      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有划线，选中正文即可划线。</p>
      ) : (
        <ul className="max-h-[min(24rem,55vh)] space-y-3 overflow-y-auto">
          {notes.map((note) => (
            <li key={note.id} className="text-sm">
              <button
                type="button"
                aria-label="跳到划线位置"
                title={note.highlight}
                className="block w-full cursor-pointer rounded-md border-0 bg-transparent p-0 text-left"
                onClick={() => onJumpToNote(note)}
              >
                <p className="line-clamp-3 border-l-2 border-primary/60 pl-2 text-muted-foreground">{note.highlight}</p>
              </button>
              {note.note && <p className="mt-1 line-clamp-2 pl-2">{note.note}</p>}
              <p className="mt-1 flex items-center gap-2 pl-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {chapterTitle(note.chapter_index)}
                  {' · '}
                  {note.source === 'import' ? '导入' : 'Pulse'}
                </span>
                <button
                  type="button"
                  className="cursor-pointer rounded border-0 bg-transparent px-0 text-xs text-primary-hover hover:underline"
                  onClick={() => onEditNote(note)}
                >
                  {note.note ? '编辑' : '添加笔记'}
                </button>
                <button
                  type="button"
                  className="cursor-pointer rounded border-0 bg-transparent px-0 text-xs text-destructive hover:underline"
                  onClick={() => onRemoveNote(note.id)}
                >
                  删除
                </button>
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

interface ReaderNoteEditorProps {
  highlight: string
  noteDraft: string
  onNoteDraftChange: (draft: string) => void
  savingNote: boolean
  noteError: string
  onSaveNote: () => void
  onCancel: () => void
  onBack: () => void
}

function ReaderNoteEditor({ highlight, noteDraft, onNoteDraftChange, savingNote, noteError, onSaveNote, onCancel, onBack }: ReaderNoteEditorProps) {
  return (
    <>
      <PanelHeader title="编辑笔记" onBack={onBack} />
      <p className="mb-2 line-clamp-3 border-l-2 border-primary/60 pl-2 text-sm text-muted-foreground" title={highlight}>
        {highlight}
      </p>
      <textarea
        rows={4}
        className="mb-2 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm"
        placeholder="这条划线想记录什么？"
        value={noteDraft}
        onChange={(event) => onNoteDraftChange(event.target.value)}
      />
      {noteError !== '' && <p className="mb-2 text-sm text-destructive">{noteError}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="cursor-pointer rounded-md border border-border bg-transparent px-3 py-1.5 text-sm"
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="cursor-pointer rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
          disabled={savingNote}
          onClick={onSaveNote}
        >
          保存笔记
        </button>
      </div>
    </>
  )
}

interface ReaderBookmarksPanelProps {
  bookmarks: DocumentBookmark[]
  chapterCount: number
  chapterTitle: (chapterIndex: number) => string
  saving: boolean
  error: string
  onBack: () => void
  onAdd: (label: string) => void
  onRemove: (bookmarkId: string) => void
  onJump: (bookmark: DocumentBookmark) => void
}

function ReaderBookmarksPanel({
  bookmarks,
  chapterCount,
  chapterTitle,
  saving,
  error,
  onBack,
  onAdd,
  onRemove,
  onJump,
}: ReaderBookmarksPanelProps) {
  const [label, setLabel] = useState('')
  const totalChapters = Math.max(chapterCount, 1)

  const handleAdd = () => {
    onAdd(label)
    setLabel('')
  }

  return (
    <>
      <PanelHeader title={`书签 (${bookmarks.length})`} onBack={onBack} />
      <div className="mb-3 flex gap-1.5">
        <input
          type="text"
          placeholder="书签备注（可选）"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !saving) {
              event.preventDefault()
              handleAdd()
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
        />
        <button
          type="button"
          className="shrink-0 cursor-pointer rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
          disabled={saving}
          onClick={handleAdd}
        >
          {saving ? '添加中…' : '添加书签'}
        </button>
      </div>
      {error !== '' && <p className="mb-2 text-xs text-destructive">{error}</p>}
      {bookmarks.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有书签，点击上方按钮记录当前阅读位置。</p>
      ) : (
        <ul className="max-h-[min(22rem,50vh)] space-y-1.5 overflow-y-auto">
          {bookmarks.map((bookmark) => {
            const percent = Math.min(
              100,
              Math.max(0, Math.round(((bookmark.chapter_index + bookmark.scroll_ratio) / totalChapters) * 100)),
            )
            const title = chapterTitle(bookmark.chapter_index)
            const displayLabel = bookmark.label?.trim() || title
            return (
              <li key={bookmark.id} className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-accent/60">
                <button
                  type="button"
                  aria-label={`跳到书签 ${displayLabel}`}
                  className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                  onClick={() => onJump(bookmark)}
                >
                  <span className="block truncate text-sm font-medium text-card-foreground">{displayLabel}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {title} · {percent}%
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`删除书签 ${displayLabel}`}
                  className="shrink-0 cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 text-xs text-destructive hover:underline"
                  onClick={() => onRemove(bookmark.id)}
                >
                  删除
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
