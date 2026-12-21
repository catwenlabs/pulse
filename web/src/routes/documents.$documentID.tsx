import { createFileRoute } from '@tanstack/react-router'

import type { DocumentProgress } from '../api'
import { AppContent } from '../App'

type DocumentReaderSearch = {
  chapter?: number
  ratio?: number
  offset?: number
}

function parseNonNegativeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return undefined
}

function DocumentReaderRoute() {
  const { documentID } = Route.useParams()
  const { chapter, ratio, offset } = Route.useSearch()
  const initialProgress: DocumentProgress | undefined =
    chapter !== undefined
      ? {
          chapter_index: Math.floor(chapter),
          scroll_ratio: Math.min(1, Math.max(0, ratio ?? 0)),
          ...(offset !== undefined ? { text_offset: Math.floor(offset) } : {}),
        }
      : undefined
  return <AppContent view="document-reader" sourceID="" documentID={documentID} initialDocumentProgress={initialProgress} />
}

export const Route = createFileRoute('/documents/$documentID')({
  validateSearch: (search: Record<string, unknown>): DocumentReaderSearch => {
    const chapter = parseNonNegativeNumber(search.chapter)
    const ratio = parseNonNegativeNumber(search.ratio)
    const offset = parseNonNegativeNumber(search.offset)
    return {
      ...(chapter !== undefined ? { chapter: Math.floor(chapter) } : {}),
      ...(ratio !== undefined ? { ratio: Math.min(1, ratio) } : {}),
      ...(offset !== undefined ? { offset: Math.floor(offset) } : {}),
    }
  },
  component: DocumentReaderRoute,
})
