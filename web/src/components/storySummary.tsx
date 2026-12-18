import { useQuery } from '@tanstack/react-query'
import { FileText, Loader2 } from 'lucide-react'

import * as api from '../api'
import type { StoryAISummary, SummaryProfileID } from '../api'
import { queryKeys } from '../query'
import { Button } from './ui/button'

export const summaryProfileOptions: Array<{ id: SummaryProfileID; label: string }> = [
  { id: 'general', label: '通用摘要' },
  { id: 'tech-news', label: '科技快讯' },
  { id: 'tech-blog', label: '深度技术文' },
  { id: 'release', label: '版本变更' },
]

export const summaryProfileLabels: Record<string, string> = {
  general: '通用摘要',
  'tech-news': '科技快讯',
  'tech-blog': '深度技术文',
  release: '版本变更',
}

export function useSummaryProfileOptions(): Array<{ id: SummaryProfileID; label: string }> {
  const profilesQuery = useQuery({
    queryKey: queryKeys.aiProfiles,
    queryFn: () => api.listAIProfiles(),
  })
  if (!profilesQuery.data || profilesQuery.data.length === 0) {
    return summaryProfileOptions
  }
  return profilesQuery.data.map((profile) => ({ id: profile.id, label: profile.name }))
}

export const statusLabels: Record<string, string> = {
  not_requested: '尚未生成',
  queued: '排队中',
  pending: '排队中',
  running: '生成中',
  retry: '等待重试',
  completed: '已完成',
  partial: '部分完成',
  failed: '生成失败',
  dead: '已停止',
  stale: '内容已变化',
  unavailable: 'AI 不可用',
}

export function isStoredStorySummary(summary?: StoryAISummary) {
  return Boolean(summary && summary.status !== 'not_requested')
}

export function isActiveStorySummary(summary?: StoryAISummary) {
  return summary?.status === 'queued' || summary?.status === 'running'
}

export function StorySummaryCard({
  summary,
  loading = false,
  loadError = null,
  onRetry,
  onRegenerateProfile,
  regenerating = false,
}: {
  summary?: StoryAISummary
  loading?: boolean
  loadError?: Error | null
  onRetry?: () => void
  onRegenerateProfile?: (profile: SummaryProfileID) => void
  regenerating?: boolean
}) {
  if (loading) {
    return (
      <section className="ai-summary-card story-summary-card" aria-live="polite" role="status">
        <div className="ai-loading-state">
          <span className="ai-loading-icon" aria-hidden="true"><Loader2 size={22} className="animate-spin motion-reduce:animate-none" /></span>
          <strong>正在加载 AI 摘要</strong>
          <p>正在读取这个 Story 的摘要状态，请稍候。</p>
        </div>
      </section>
    )
  }
  if (loadError) {
    return (
      <section className="ai-summary-card story-summary-card" role="alert">
        <div className="ai-loading-state ai-error">
          <strong>暂时无法加载 AI 摘要</strong>
          <p>{loadError.message}</p>
          {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>重试加载</Button>}
        </div>
      </section>
    )
  }
  if (!summary || summary.status === 'not_requested') {
    return (
      <section className="ai-summary-card story-summary-card pb-6" aria-labelledby="story-summary-title">
        <header className="ai-card-heading story-summary-heading">
          <div className="ai-card-heading-title">
            <span className="ai-card-icon" aria-hidden="true"><FileText size={18} /></span>
            <div>
              <p className="ai-eyebrow">AI STORY SUMMARY</p>
              <h2 id="story-summary-title">内容摘要</h2>
            </div>
          </div>
          <span className="story-summary-request-status">按需生成</span>
        </header>
        <p className="story-summary-empty-copy">还没有摘要。点击「生成AI摘要」后，AI 才会读取这个 Story 的内容。</p>
      </section>
    )
  }
  const profileOptions = useSummaryProfileOptions()
  const activeProfile = (summary.profile || 'general') as SummaryProfileID
  const activeProfileLabel = profileOptions.find((option) => option.id === activeProfile)?.label
    ?? summaryProfileLabels[activeProfile]
    ?? activeProfile
  const hasBlocks = Boolean(summary.blocks && summary.blocks.length > 0)
  return (
    <section className="ai-summary-card story-summary-card pb-6" aria-labelledby="story-summary-title">
      <header className="ai-card-heading story-summary-heading">
        <div className="ai-card-heading-title">
          <span className="ai-card-icon" aria-hidden="true"><FileText size={18} /></span>
          <div>
            <p className="ai-eyebrow">AI STORY SUMMARY</p>
            <h2 id="story-summary-title">内容摘要</h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onRegenerateProfile ? (
            <select
              aria-label="切换摘要模板"
              className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              value={activeProfile}
              disabled={regenerating || isActiveStorySummary(summary)}
              onChange={(event) => onRegenerateProfile(event.target.value as SummaryProfileID)}
            >
              {profileOptions.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          ) : (
            <span className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {activeProfileLabel}
            </span>
          )}
          <span className={`ai-status ai-status-${summary.status}`}>{statusLabels[summary.status] ?? summary.status}</span>
        </div>
      </header>
      {summary.error && <p className="ai-error-box">{summary.error}</p>}
      {isActiveStorySummary(summary) && (
        <p className="story-summary-processing" role="status">
          <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          摘要正在生成，完成后会自动更新。
        </p>
      )}
      {hasBlocks ? (
        <div className="grid gap-3">
          {summary.blocks!.map((block) => (
            <div className={block.primary ? 'ai-overview' : 'story-summary-section'} key={block.id}>
              <span className="ai-overview-label">{block.title}</span>
              <p>{block.content}</p>
            </div>
          ))}
        </div>
      ) : (
        <>
          {summary.overview && (
            <div className="ai-overview">
              <span className="ai-overview-label">AI 速览</span>
              <p>{summary.overview}</p>
            </div>
          )}
          {summary.key_points && summary.key_points.length > 0 && (
            <section className="story-summary-section" aria-labelledby="story-key-points-title">
              <div className="story-summary-section-heading">
                <h3 id="story-key-points-title">重点提要</h3>
                <span>{summary.key_points.length} 条</span>
              </div>
              <ul className="ai-key-point-list">{summary.key_points.map((point) => <li key={point}>{point}</li>)}</ul>
            </section>
          )}
        </>
      )}
      {summary.sources && summary.sources.length > 0 && (
        <section className="ai-source-section story-summary-sources" aria-labelledby="story-summary-sources-title">
          <div className="ai-subsection-heading">
            <div>
              <p className="ai-eyebrow">REFERENCES</p>
              <h3 id="story-summary-sources-title">来源说明</h3>
            </div>
            <span>{summary.sources.length} 个</span>
          </div>
          <div className="ai-summary-source-list">
            {summary.sources.map((source) => (
              <a className="ai-summary-source" href={`#entry-${source.entry_id}`} key={source.entry_id}>
                <strong>{source.label} · {source.title}</strong>
                <span>{source.note || '来源已纳入摘要'}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </section>
  )
}
