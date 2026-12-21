import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark } from 'lucide-react'

import {
  deleteDocument,
  deleteDocumentBookmark,
  importDocument,
  listDocumentBookmarks,
  listDocuments,
  type DocumentBookmark,
  type DocumentProgress,
  type DocumentSummary,
} from '../api'
import { OPDSImportDialog } from './OPDSImportDialog'

// DocumentsPage is the reading hub's library: imported documents, upload,
// and the shared search box (title, author, chapter content). Deleting a
// document cascades to its chapters, reading progress, bookmarks, and notes,
// so the row delete uses a two-step confirm.
export function DocumentsPage({ onOpenDocument }: { onOpenDocument: (id: string, progress?: DocumentProgress) => void }) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const documentsQuery = useQuery({
    queryKey: ['documents', search],
    queryFn: () => listDocuments(search),
  })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [opdsOpen, setOpdsOpen] = useState(false)

  const documents = documentsQuery.data ?? []

  const upload = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    setUploadError('')
    try {
      await importDocument(file)
      await queryClient.invalidateQueries({ queryKey: ['documents'] })
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : '导入失败')
    } finally {
      setUploading(false)
    }
  }

  const remove = async (doc: DocumentSummary) => {
    try {
      await deleteDocument(doc.id)
      await queryClient.invalidateQueries({ queryKey: ['documents'] })
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : '删除失败')
    }
  }

  return (
    <div className="mx-auto h-full w-full max-w-[900px] overflow-y-auto px-4 py-6">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">文档库</h1>
        <div className="ml-auto flex items-center gap-2">
          <input
            type="search"
            placeholder="搜索书名、作者或章节内容"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="min-w-56 rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <button
            type="button"
            className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-accent"
            onClick={() => setOpdsOpen(true)}
          >
            从 OPDS 导入
          </button>
          <button
            type="button"
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? '导入中…' : '导入文档'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".epub,.txt,.md,.markdown"
            className="hidden"
            onChange={(event) => {
              void upload(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </div>
      </header>
      {uploadError !== '' && (
        <p className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {uploadError}
        </p>
      )}
      {documentsQuery.isPending ? (
        <p className="text-sm text-muted-foreground">加载中…</p>
      ) : documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有导入任何文档</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {documents.map((doc) => (
            <DocumentRow key={doc.id} document={doc} onOpen={onOpenDocument} onDelete={() => void remove(doc)} />
          ))}
        </ul>
      )}
      {opdsOpen && (
        <OPDSImportDialog
          onClose={() => setOpdsOpen(false)}
          onImported={() => {
            void queryClient.invalidateQueries({ queryKey: ['documents'] })
          }}
        />
      )}
    </div>
  )
}

function computeProgressPercent(doc: DocumentSummary): number | null {
  if (!doc.progress) return null
  const chapters = Math.max(doc.chapter_count, 1)
  const raw = ((doc.progress.chapter_index + doc.progress.scroll_ratio) / chapters) * 100
  return Math.min(100, Math.max(0, Math.round(raw)))
}

function DocumentRow({
  document: doc,
  onOpen,
  onDelete,
}: {
  document: DocumentSummary
  onOpen: (id: string, progress?: DocumentProgress) => void
  onDelete: () => void
}) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [bookmarksOpen, setBookmarksOpen] = useState(false)
  const percent = computeProgressPercent(doc)
  const bookmarkCount = doc.bookmark_count ?? 0
  const bookmarksQuery = useQuery({
    queryKey: ['documents', doc.id, 'bookmarks'],
    queryFn: () => listDocumentBookmarks(doc.id),
    enabled: bookmarksOpen && bookmarkCount > 0,
  })
  const bookmarks = bookmarksQuery.data ?? []

  const openBookmark = (bookmark: DocumentBookmark) => {
    onOpen(doc.id, {
      chapter_index: bookmark.chapter_index,
      scroll_ratio: bookmark.scroll_ratio,
      ...(bookmark.text_offset !== undefined ? { text_offset: bookmark.text_offset } : {}),
    })
  }

  const removeBookmark = async (bookmarkId: string) => {
    await deleteDocumentBookmark(doc.id, bookmarkId)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['documents', doc.id, 'bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['documents'] }),
    ])
  }

  return (
    <li>
      <div className="flex items-center">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-accent/50"
          onClick={() => onOpen(doc.id)}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{doc.title}</span>
            {doc.author && <span className="block truncate text-sm text-muted-foreground">{doc.author}</span>}
            {percent !== null && (
              <span className="mt-1.5 flex items-center gap-2">
                <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary/70"
                    style={{ width: `${percent}%` }}
                  />
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  已读 {percent}%
                </span>
              </span>
            )}
          </span>
          <span className="shrink-0 text-sm text-muted-foreground">{doc.chapter_count} 章</span>
        </button>
        {bookmarkCount > 0 && (
          <button
            type="button"
            aria-expanded={bookmarksOpen}
            aria-label={`查看 ${doc.title} 的书签`}
            className="mr-2 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => setBookmarksOpen((open) => !open)}
          >
            <Bookmark className="size-3.5" />
            <span className="tabular-nums">{bookmarkCount}</span>
          </button>
        )}
        {confirming ? (
          <button
            type="button"
            className="mr-3 shrink-0 rounded-md border border-destructive/50 px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10"
            aria-label={`确认删除 ${doc.title}`}
            onClick={onDelete}
          >
            确认删除
          </button>
        ) : (
          <button
            type="button"
            className="mr-3 shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-destructive"
            aria-label={`删除 ${doc.title}`}
            onClick={() => setConfirming(true)}
          >
            删除
          </button>
        )}
      </div>
      {bookmarksOpen && bookmarkCount > 0 && (
        <div className="border-t border-border/60 bg-muted/20 px-4 py-2">
          {bookmarksQuery.isPending ? (
            <p className="text-xs text-muted-foreground">加载书签…</p>
          ) : bookmarks.length === 0 ? (
            <p className="text-xs text-muted-foreground">暂无书签</p>
          ) : (
            <ul className="space-y-1">
              {bookmarks.map((bookmark) => {
                const chapters = Math.max(doc.chapter_count, 1)
                const bmPercent = Math.min(
                  100,
                  Math.max(0, Math.round(((bookmark.chapter_index + bookmark.scroll_ratio) / chapters) * 100)),
                )
                const label = bookmark.label?.trim() || `第 ${bookmark.chapter_index + 1} 章`
                return (
                  <li key={bookmark.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent"
                      onClick={() => openBookmark(bookmark)}
                    >
                      <Bookmark className="size-3 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        第 {bookmark.chapter_index + 1} 章 · {bmPercent}%
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`删除书签 ${label}`}
                      className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => { void removeBookmark(bookmark.id) }}
                    >
                      删除
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}
