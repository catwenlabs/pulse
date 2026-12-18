import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react'

import * as api from '../api'
import type { SummaryBlockSpec, SummaryProfile } from '../api'
import { queryKeys } from '../query'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

function emptyCustomDraft(): {
  id: string
  name: string
  description: string
  sampling: 'prefix' | 'head-middle-tail'
  maxChars: number
  blocks: SummaryBlockSpec[]
  writingRules: string
  triageGuidance: string
} {
  return {
    id: '',
    name: '',
    description: '',
    sampling: 'head-middle-tail',
    maxChars: 12000,
    blocks: [
      { id: 'summary', title: '核心摘要', description: '用 2-4 句概括核心内容与关键事实。', required: true, primary: true },
      { id: 'takeaway', title: '关键要点', description: '提炼最重要的 2-3 个结论或可操作信息。', required: false, primary: false },
    ],
    writingRules: '准确、克制，不编造材料中没有的事实；证据不足的可选区块直接省略。',
    triageGuidance: '优先高信息密度、有实质新进展的内容；过滤水文与重复搬运。',
  }
}

export function SummaryProfilesSettings() {
  const queryClient = useQueryClient()
  const profilesQuery = useQuery({
    queryKey: queryKeys.aiProfiles,
    queryFn: () => api.listAIProfiles(),
  })
  const profiles = profilesQuery.data ?? []

  const [creating, setCreating] = useState(false)
  const [selectedID, setSelectedID] = useState<string>('general')
  const [id, setID] = useState('general')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [sampling, setSampling] = useState<'prefix' | 'head-middle-tail'>('head-middle-tail')
  const [maxChars, setMaxChars] = useState(12000)
  const [blocks, setBlocks] = useState<SummaryBlockSpec[]>([])
  const [writingRules, setWritingRules] = useState('')
  const [triageGuidance, setTriageGuidance] = useState('')
  const [notice, setNotice] = useState('')

  const selectedProfile: SummaryProfile | undefined = creating
    ? undefined
    : profiles.find((item) => item.id === selectedID) ?? profiles[0]

  useEffect(() => {
    if (creating || !selectedProfile) return
    setSelectedID(selectedProfile.id)
    setID(selectedProfile.id)
    setName(selectedProfile.name)
    setDescription(selectedProfile.description)
    setSampling(selectedProfile.sampling)
    setMaxChars(selectedProfile.max_chars)
    setBlocks(selectedProfile.blocks.map((b) => ({ ...b })))
    setWritingRules(selectedProfile.writing_rules || '')
    setTriageGuidance(selectedProfile.triage_guidance || '')
  }, [creating, selectedProfile])

  const saveMutation = useMutation({
    mutationFn: ({ profileID, input }: { profileID: string; input: api.SummaryProfileInput }) =>
      api.saveAIProfile(profileID, input),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiProfiles })
      setCreating(false)
      setSelectedID(saved.id)
      setNotice(`模板「${saved.name}」已保存并立即生效。`)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (profileID: string) => api.deleteAIProfile(profileID),
    onSuccess: (_data, profileID) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiProfiles })
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources })
      if (selectedProfile?.is_builtin) {
        setNotice(`已将内置模板「${selectedProfile.name}」恢复为默认配置。`)
      } else {
        setSelectedID('general')
        setNotice(`已删除自定义模板「${profileID}」，原绑定订阅源已重置为通用摘要。`)
      }
    },
  })

  function startCreate() {
    const draft = emptyCustomDraft()
    setCreating(true)
    setID(draft.id)
    setName(draft.name)
    setDescription(draft.description)
    setSampling(draft.sampling)
    setMaxChars(draft.maxChars)
    setBlocks(draft.blocks)
    setWritingRules(draft.writingRules)
    setTriageGuidance(draft.triageGuidance)
    setNotice('')
    saveMutation.reset()
  }

  function selectProfile(profile: SummaryProfile) {
    setCreating(false)
    setSelectedID(profile.id)
    setNotice('')
    saveMutation.reset()
    deleteMutation.reset()
  }

  function updateBlock(index: number, patch: Partial<SummaryBlockSpec>) {
    setBlocks((current) => current.map((block, idx) => {
      if (patch.primary) {
        return idx === index ? { ...block, ...patch, primary: true } : { ...block, primary: false }
      }
      return idx === index ? { ...block, ...patch } : block
    }))
    setNotice('')
  }

  function addBlock() {
    setBlocks((current) => [
      ...current,
      {
        id: `section_${current.length + 1}`,
        title: `新区块 ${current.length + 1}`,
        description: '描述 AI 在这一区块应该提炼什么内容。',
        required: false,
        primary: current.length === 0,
      },
    ])
    setNotice('')
  }

  function removeBlock(index: number) {
    setBlocks((current) => {
      const next = current.filter((_, idx) => idx !== index)
      if (next.length > 0 && !next.some((b) => b.primary)) {
        next[0] = { ...next[0], primary: true }
      }
      return next
    })
    setNotice('')
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    saveMutation.mutate({
      profileID: id.trim(),
      input: {
        name: name.trim(),
        description: description.trim(),
        sampling,
        max_chars: Number(maxChars) || 12000,
        blocks,
        writing_rules: writingRules.trim(),
        triage_guidance: triageGuidance.trim(),
      },
    })
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-5" aria-labelledby="summary-profiles-title">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">AI · 摘要模板</p>
          <h1 id="summary-profiles-title" className="m-0 mt-1 font-serif text-3xl font-semibold tracking-tight text-foreground">
            摘要模板设置
          </h1>
          <p className="mb-0 mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
            自定义不同类型订阅源的 AI 摘要输出区块、采样方式与写作规则；保存后立即生效，并同步到信息源设置与文章摘要切换。
          </p>
        </div>
        <Button type="button" onClick={startCreate}>
          <Plus className="size-4" aria-hidden="true" /> 新建模板
        </Button>
      </header>

      {profilesQuery.isPending && (
        <div className="grid min-h-[160px] place-items-center rounded-xl border bg-card text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            正在加载摘要模板…
          </span>
        </div>
      )}

      {profilesQuery.error && (
        <div className="grid min-h-[160px] place-items-center gap-2 rounded-xl border bg-card text-sm text-destructive" role="alert">
          <span>无法加载摘要模板：{profilesQuery.error instanceof Error ? profilesQuery.error.message : '未知错误'}</span>
          <Button unstyled className="text-primary-hover underline" onClick={() => void profilesQuery.refetch()}>重试</Button>
        </div>
      )}

      {!profilesQuery.isPending && !profilesQuery.error && (
        <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          <nav className="flex flex-col gap-2" aria-label="摘要模板列表">
            {profiles.map((profile) => {
              const active = !creating && selectedProfile?.id === profile.id
              return (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => selectProfile(profile)}
                  className={`flex cursor-pointer flex-col items-start gap-0.5 rounded-xl border px-3.5 py-3 text-left shadow-sm transition-colors ${
                    active
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">{profile.name}</span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {profile.is_builtin ? (profile.customized ? '已自定义' : '内置') : '自定义'}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">{profile.id} · {profile.blocks.length} 个区块</span>
                </button>
              )
            })}
          </nav>

          <form className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border bg-card p-6 shadow-sm max-md:p-4" onSubmit={handleSubmit}>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">模板 ID（英文标识）</span>
                <Input
                  required
                  placeholder="例如：paper / finance / podcast"
                  disabled={!creating}
                  value={id}
                  onChange={(event) => {
                    setID(event.target.value)
                    setNotice('')
                  }}
                />
              </label>

              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">模板名称</span>
                <Input
                  required
                  placeholder="例如：论文速读"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value)
                    setNotice('')
                  }}
                />
              </label>
            </div>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">模板说明</span>
              <Input
                placeholder="简要说明这套模板适合哪类信息源"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value)
                  setNotice('')
                }}
              />
            </label>

            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">长文采样策略</span>
                <select
                  aria-label="长文采样策略"
                  className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  value={sampling}
                  onChange={(event) => {
                    setSampling(event.target.value as 'prefix' | 'head-middle-tail')
                    setNotice('')
                  }}
                >
                  <option value="head-middle-tail">头-中-尾采样（40%/30%/30%，适合深度长文）</option>
                  <option value="prefix">前缀截断（适合新闻快讯/日志）</option>
                </select>
              </label>

              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">最大读取字符数</span>
                <Input
                  type="number"
                  min={1000}
                  max={100000}
                  step={1000}
                  value={maxChars}
                  onChange={(event) => {
                    setMaxChars(Number(event.target.value))
                    setNotice('')
                  }}
                />
              </label>
            </div>

            <div className="grid gap-2.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">输出区块（Blocks）</span>
                <Button type="button" variant="secondary" size="sm" onClick={addBlock}>
                  <Plus size={14} aria-hidden="true" />
                  <span>添加区块</span>
                </Button>
              </div>
              <div className="grid gap-3">
                {blocks.map((block, index) => (
                  <div key={`${index}-${block.id}`} className="grid gap-2.5 rounded-lg border border-border/80 bg-background/60 p-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs">
                        <span className="text-muted-foreground">区块 ID</span>
                        <Input
                          required
                          value={block.id}
                          onChange={(event) => updateBlock(index, { id: event.target.value })}
                        />
                      </label>
                      <label className="grid gap-1 text-xs">
                        <span className="text-muted-foreground">区块标题</span>
                        <Input
                          required
                          value={block.title}
                          onChange={(event) => updateBlock(index, { title: event.target.value })}
                        />
                      </label>
                    </div>
                    <label className="grid gap-1 text-xs">
                      <span className="text-muted-foreground">输出要求（告诉 AI 这一块写什么）</span>
                      <Textarea
                        rows={2}
                        required
                        value={block.description}
                        onChange={(event) => updateBlock(index, { description: event.target.value })}
                      />
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <div className="flex items-center gap-4">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={block.required}
                            onChange={(event) => updateBlock(index, { required: event.target.checked })}
                          />
                          必填（不勾选则无证据时自动省略）
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="primary-summary-block"
                            checked={Boolean(block.primary)}
                            onChange={() => updateBlock(index, { primary: true })}
                          />
                          主摘要块
                        </label>
                      </div>
                      {blocks.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeBlock(index)}
                          aria-label={`删除区块 ${block.title}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>移除</span>
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">写作规则（Writing Rules）</span>
              <Textarea
                rows={3}
                placeholder="例如：区分厂商宣称与已落地事实，禁止空洞套话，证据不足直接省略可选区块。"
                value={writingRules}
                onChange={(event) => {
                  setWritingRules(event.target.value)
                  setNotice('')
                }}
              />
            </label>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">追更初筛偏好（Triage Guidance）</span>
              <Textarea
                rows={2}
                placeholder="例如：优先重大发布与架构权衡，过滤常规小版本修复和软文。"
                value={triageGuidance}
                onChange={(event) => {
                  setTriageGuidance(event.target.value)
                  setNotice('')
                }}
              />
            </label>

            {(saveMutation.isError || deleteMutation.isError) && (
              <p className="m-0 text-sm text-destructive" role="alert">
                {(saveMutation.error || deleteMutation.error) instanceof Error
                  ? (saveMutation.error || deleteMutation.error)?.message
                  : '操作失败'}
              </p>
            )}

            {notice && (
              <p className="m-0 flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />
                {notice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {!creating && selectedProfile && (
                  selectedProfile.is_builtin ? (
                    selectedProfile.customized && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(selectedProfile.id)}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        <span>恢复内置默认</span>
                      </Button>
                    )
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(selectedProfile.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>删除此模板</span>
                    </Button>
                  )
                )}
              </div>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? '保存中…' : '保存模板'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
