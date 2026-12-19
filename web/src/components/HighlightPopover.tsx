import { useEffect, useRef, useState } from 'react'

import type { DocumentNote } from '../api'

export interface HighlightAnchor {
  noteId: string
  left: number
  top: number
  bottom: number
}

export const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: '琥珀黄', swatch: '#facc15' },
  { id: 'green', label: '草绿', swatch: '#4ade80' },
  { id: 'blue', label: '天蓝', swatch: '#60a5fa' },
  { id: 'pink', label: '绯红', swatch: '#f472b6' },
] as const

interface HighlightPopoverProps {
  note: DocumentNote
  anchor: HighlightAnchor
  onSaveNote: (noteId: string, text: string, color?: string) => Promise<void>
  onRemoveHighlight: (noteId: string) => Promise<void>
  onClose: () => void
}

// HighlightPopover opens in place when tapping or clicking an existing
// highlight mark: it previews any attached note, offers inline note editing,
// copying the highlighted passage, and removing the highlight without leaving
// the reading position.
export function HighlightPopover({
  note,
  anchor,
  onSaveNote,
  onRemoveHighlight,
  onClose,
}: HighlightPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setEditing(false)
    setDraft(note.note ?? '')
    setError('')
    setCopied(false)
  }, [note.id, note.note])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null
      if (target && popoverRef.current?.contains(target)) return
      if (target instanceof Element && target.closest(`mark.document-highlight[data-note-id="${CSS.escape(note.id)}"]`)) {
        return
      }
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const onSelectionChange = () => {
      if (editing) return
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && selection.toString().trim() !== '') {
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('selectionchange', onSelectionChange)
    const handleChangeColor = async (color: string) => {
    setSaving(true)
    setError('')
    try {
      await onSaveNote(note.id, note.note ?? '', color)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '修改高亮颜色失败')
    } finally {
      setSaving(false)
    }
  }

  const activeColor = note.highlight_color || 'yellow'

  return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [editing, note.id, onClose])

  const hasNote = Boolean(note.note?.trim())
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 800
  const maxWidth = Math.min(340, Math.max(240, viewportWidth - 24))
  const half = maxWidth / 2
  const clampedLeft = Math.min(Math.max(anchor.left, half + 12), Math.max(half + 12, viewportWidth - half - 12))
  const showAbove = anchor.top > (editing || hasNote ? 210 : 120)

  const handleSave = async () => {
    setSaving(true)
    setError('')
    try {
      await onSaveNote(note.id, draft)
      setEditing(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存笔记失败')
    } finally {
      setSaving(false)
    }
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(note.highlight)
      setCopied(true)
    } catch {
      setError('复制失败')
    }
  }

  const handleRemove = async () => {
    setSaving(true)
    setError('')
    try {
      await onRemoveHighlight(note.id)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '取消划线失败')
      setSaving(false)
    }
  }

  const handleChangeColor = async (color: string) => {
    setSaving(true)
    setError('')
    try {
      await onSaveNote(note.id, note.note ?? '', color)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '修改高亮颜色失败')
    } finally {
      setSaving(false)
    }
  }

  const activeColor = note.highlight_color || 'yellow'

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="划线操作"
      style={{
        left: `${clampedLeft}px`,
        top: showAbove ? `${anchor.top - 10}px` : `${anchor.bottom + 10}px`,
        transform: showAbove ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
        width: `${maxWidth}px`,
      }}
      className="fixed z-40 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
    >
      {editing ? (
        <div className="space-y-2">
          <textarea
            aria-label="笔记内容"
            placeholder="这条划线想记录什么？"
            rows={3}
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="w-full resize-none rounded-md border border-input bg-background px-2.5 py-2 text-sm"
          />
          {error !== '' && (
            <p role="alert" className="text-xs text-destructive">{error}</p>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              className="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                setEditing(false)
                setDraft(note.note ?? '')
                setError('')
              }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
              onClick={() => void handleSave()}
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {hasNote && (
            <p className="max-h-36 overflow-y-auto whitespace-pre-wrap border-l-2 border-primary/60 pl-2.5 text-sm leading-relaxed">
              {note.note}
            </p>
          )}
          {error !== '' && (
            <p role="alert" className="text-xs text-destructive">{error}</p>
          )}
          <div className="flex items-center gap-1.5" role="group" aria-label="高亮颜色">
            {HIGHLIGHT_COLORS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                aria-pressed={activeColor === option.id}
                disabled={saving}
                className={`size-5 cursor-pointer rounded-full border transition-transform ${
                  activeColor === option.id ? 'scale-110 border-foreground ring-1 ring-foreground/40' : 'border-black/20 hover:scale-105'
                }`}
                style={{ backgroundColor: option.swatch }}
                onClick={() => void handleChangeColor(option.id)}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              className="rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
              onClick={() => {
                setDraft(note.note ?? '')
                setEditing(true)
              }}
            >
              {hasNote ? '编辑笔记' : '添加笔记'}
            </button>
            <button
              type="button"
              disabled={saving}
              className="rounded-md border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => void handleCopy()}
            >
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              disabled={saving}
              className="ml-auto rounded-md px-2.5 py-1.5 text-xs text-destructive hover:bg-destructive/10"
              onClick={() => void handleRemove()}
            >
              取消划线
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
