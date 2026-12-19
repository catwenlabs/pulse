import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Loader2, PlugZap, XCircle } from 'lucide-react'

import * as api from '../api'
import type {
  AIProviderMode,
  AIProviderSettingsInput,
  AIProviderTestResult,
  EmbeddingProviderMode,
  EmbeddingSettingsInput,
  EmbeddingTestResult,
} from '../api'
import { queryKeys } from '../query'
import { Button } from './ui/button'
import { Input } from './ui/input'

interface ProviderPreset {
  id: string
  label: string
  provider: AIProviderMode
  baseURL: string
  model: string
  disableThinking: boolean
}

const providerPresets: ProviderPreset[] = [
  {
    id: 'zhipu',
    label: '智谱 GLM',
    provider: 'openai-compatible',
    baseURL: 'https://open.bigmodel.cn/api/coding/paas/v4',
    model: 'glm-4-flash',
    disableThinking: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    provider: 'openai-compatible',
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    disableThinking: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    provider: 'openai-compatible',
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    disableThinking: false,
  },
  {
    id: 'qwen',
    label: '通义千问',
    provider: 'openai-compatible',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    disableThinking: false,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    provider: 'openai-compatible',
    baseURL: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    disableThinking: false,
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    provider: 'ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    model: 'qwen3:8b',
    disableThinking: true,
  },
]

const sourceLabels: Record<string, string> = {
  database: '页面已保存',
  env: '环境变量回退',
  default: '尚未配置',
}

export function AIModelSettings() {
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({
    queryKey: queryKeys.aiSettings,
    queryFn: () => api.getAISettings(),
  })

  const [provider, setProvider] = useState<AIProviderMode>('disabled')
  const [baseURL, setBaseURL] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setAPIKey] = useState('')
  const [clearAPIKey, setClearAPIKey] = useState(false)
  const [disableThinking, setDisableThinking] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [testResult, setTestResult] = useState<AIProviderTestResult | null>(null)

  useEffect(() => {
    const data = settingsQuery.data
    if (!data) return
    setProvider(data.provider)
    setBaseURL(data.base_url)
    setModel(data.model)
    setDisableThinking(data.disable_thinking)
    setAPIKey('')
    setClearAPIKey(false)
  }, [settingsQuery.data])

  function buildPayload(): AIProviderSettingsInput {
    return {
      provider,
      base_url: baseURL.trim(),
      model: model.trim(),
      api_key: apiKey.trim() || undefined,
      clear_api_key: clearAPIKey,
      disable_thinking: disableThinking,
    }
  }

  const saveMutation = useMutation({
    mutationFn: api.updateAISettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.aiSettings, updated)
      void queryClient.invalidateQueries({ queryKey: queryKeys.digests })
      setAPIKey('')
      setClearAPIKey(false)
      setSavedNotice(true)
    },
  })

  const testMutation = useMutation({
    mutationFn: api.testAISettings,
    onSuccess: (result) => {
      setTestResult(result)
    },
  })

  function applyPreset(preset: ProviderPreset) {
    setProvider(preset.provider)
    setBaseURL(preset.baseURL)
    setModel(preset.model)
    setDisableThinking(preset.disableThinking)
    setSavedNotice(false)
    setTestResult(null)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setSavedNotice(false)
    saveMutation.mutate(buildPayload())
  }

  function handleTest() {
    setTestResult(null)
    testMutation.reset()
    testMutation.mutate(buildPayload())
  }

  const current = settingsQuery.data

  return (
    <section className="grid min-w-0 grid-cols-1 gap-5" aria-labelledby="ai-model-settings-title">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">AI · 模型配置</p>
          <h1 id="ai-model-settings-title" className="m-0 mt-1 font-serif text-3xl font-semibold tracking-tight text-foreground">
            AI 模型配置
          </h1>
          <p className="mb-0 mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
            配置 OpenAI 兼容接口（如智谱 GLM、DeepSeek、OpenAI、通义千问、Ollama），保存后立即生效，无需重启服务。
          </p>
        </div>
        {current && (
          <span className="rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm">
            {sourceLabels[current.source] ?? current.source}
          </span>
        )}
      </header>

      {current && !current.master_key_configured && (
        <div className="flex min-w-0 items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200" role="note">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 break-words">
            <strong>未检测到 PULSE_MASTER_KEY</strong>：你可以直接点「测试连接」验证模型，但保存 API Key 需要先在根目录 <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code> 中设置 32 字节 Base64 的 <code className="rounded bg-muted px-1 py-0.5 text-xs">PULSE_MASTER_KEY</code>（如 <code className="rounded bg-muted px-1 py-0.5 text-xs">openssl rand -base64 32</code>）并重启后端。
          </div>
        </div>
      )}

      {settingsQuery.isPending && (
        <div className="grid min-h-[160px] place-items-center rounded-xl border bg-card text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            正在读取 AI 配置…
          </span>
        </div>
      )}

      {settingsQuery.error && (
        <div className="grid min-h-[160px] place-items-center gap-2 rounded-xl border bg-card text-sm text-destructive" role="alert">
          <span>无法加载 AI 模型配置：{settingsQuery.error instanceof Error ? settingsQuery.error.message : '未知错误'}</span>
          <Button unstyled className="text-primary-hover underline" onClick={() => void settingsQuery.refetch()}>重试</Button>
        </div>
      )}

      {!settingsQuery.isPending && !settingsQuery.error && (
        <form className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border bg-card p-6 shadow-sm max-md:p-4" onSubmit={handleSubmit}>
          <div>
            <span className="mb-2 block text-xs font-medium text-muted-foreground">快捷预设（点击填充地址与模型）</span>
            <div className="flex flex-wrap gap-2">
              {providerPresets.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">接口模式</span>
              <select
                aria-label="接口模式"
                className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                value={provider}
                onChange={(event) => {
                  setProvider(event.target.value as AIProviderMode)
                  setSavedNotice(false)
                  setTestResult(null)
                }}
              >
                <option value="disabled">禁用 AI</option>
                <option value="openai-compatible">OpenAI 兼容接口</option>
                <option value="ollama">Ollama 本地接口</option>
              </select>
            </label>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">模型名称（Model）</span>
              <Input
                placeholder="例如：glm-4-flash / deepseek-chat / gpt-4o-mini"
                disabled={provider === 'disabled'}
                value={model}
                onChange={(event) => {
                  setModel(event.target.value)
                  setSavedNotice(false)
                  setTestResult(null)
                }}
              />
            </label>
          </div>

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-foreground">Base URL</span>
            <Input
              type="url"
              placeholder="例如：https://open.bigmodel.cn/api/coding/paas/v4"
              disabled={provider === 'disabled'}
              value={baseURL}
              onChange={(event) => {
                setBaseURL(event.target.value)
                setSavedNotice(false)
                setTestResult(null)
              }}
            />
          </label>

          {provider !== 'disabled' && (
            <div className="grid gap-2">
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">
                  API Key {current?.has_api_key ? '（已保存，留空保持不变）' : ''}
                </span>
                <Input
                  type="password"
                  autoComplete="off"
                  placeholder={current?.has_api_key ? '留空以沿用已保存的密钥' : '输入模型 API Key'}
                  value={apiKey}
                  disabled={clearAPIKey}
                  onChange={(event) => {
                    setAPIKey(event.target.value)
                    setSavedNotice(false)
                    setTestResult(null)
                  }}
                />
              </label>
              {current?.has_api_key && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={clearAPIKey}
                    onChange={(event) => {
                      setClearAPIKey(event.target.checked)
                      if (event.target.checked) setAPIKey('')
                      setSavedNotice(false)
                      setTestResult(null)
                    }}
                  />
                  清除已保存的 API Key
                </label>
              )}
            </div>
          )}

          {provider !== 'disabled' && (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={disableThinking}
                onChange={(event) => {
                  setDisableThinking(event.target.checked)
                  setSavedNotice(false)
                  setTestResult(null)
                }}
              />
              <span>关闭模型思考模式（适用于 DeepSeek / Qwen / OpenRouter 等支持 thinking 参数的模型）</span>
            </label>
          )}

          {testMutation.isError && (
            <p className="m-0 flex items-center gap-1.5 text-sm text-destructive" role="alert">
              <XCircle size={15} aria-hidden="true" />
              {testMutation.error instanceof Error ? testMutation.error.message : '测试失败'}
            </p>
          )}

          {testResult && (
            <p
              className={`m-0 flex items-center gap-1.5 text-sm ${testResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}
              role={testResult.ok ? 'status' : 'alert'}
            >
              {testResult.ok
                ? <CheckCircle2 size={15} aria-hidden="true" />
                : <XCircle size={15} aria-hidden="true" />}
              {testResult.ok
                ? `连接测试成功 · 模型：${testResult.model || model} · 耗时 ${testResult.latency_ms} ms`
                : `连接测试失败（${testResult.latency_ms} ms）：${testResult.error || '未知错误'}`}
            </p>
          )}

          {saveMutation.isError && (
            <p className="m-0 text-sm text-destructive" role="alert">
              {saveMutation.error instanceof Error ? saveMutation.error.message : '保存失败'}
            </p>
          )}

          {savedNotice && (
            <p className="m-0 flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400" role="status">
              <CheckCircle2 size={15} aria-hidden="true" />
              AI 模型配置已保存并立即生效。
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            {provider !== 'disabled' && (
              <Button
                type="button"
                variant="secondary"
                disabled={testMutation.isPending || saveMutation.isPending}
                onClick={handleTest}
              >
                {testMutation.isPending
                  ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  : <PlugZap size={15} aria-hidden="true" />}
                <span>{testMutation.isPending ? '测试中…' : '测试连接'}</span>
              </Button>
            )}
            <Button type="submit" disabled={saveMutation.isPending || testMutation.isPending}>
              {saveMutation.isPending ? '保存中…' : '保存模型配置'}
            </Button>
          </div>
        </form>
      )}

      <EmbeddingSettingsCard />
    </section>
  )
}

interface EmbeddingPreset {
  id: string
  label: string
  baseURL: string
  model: string
}

const embeddingPresets: EmbeddingPreset[] = [
  {
    id: 'siliconflow',
    label: '硅基流动 (bge-m3)',
    baseURL: 'https://api.siliconflow.cn/v1',
    model: 'BAAI/bge-m3',
  },
  {
    id: 'zhipu',
    label: '智谱 (embedding-3)',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'embedding-3',
  },
  {
    id: 'openai',
    label: 'OpenAI (text-embedding-3-small)',
    baseURL: 'https://api.openai.com/v1',
    model: 'text-embedding-3-small',
  },
  {
    id: 'qwen',
    label: '通义 (text-embedding-v3)',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'text-embedding-v3',
  },
]

function EmbeddingSettingsCard() {
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({
    queryKey: queryKeys.embeddingSettings,
    queryFn: () => api.getEmbeddingSettings(),
  })

  const [provider, setProvider] = useState<EmbeddingProviderMode>('disabled')
  const [baseURL, setBaseURL] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setAPIKey] = useState('')
  const [clearAPIKey, setClearAPIKey] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [testResult, setTestResult] = useState<EmbeddingTestResult | null>(null)

  useEffect(() => {
    const data = settingsQuery.data
    if (!data) return
    setProvider(data.provider)
    setBaseURL(data.base_url)
    setModel(data.model)
    setAPIKey('')
    setClearAPIKey(false)
  }, [settingsQuery.data])

  function buildPayload(): EmbeddingSettingsInput {
    return {
      provider,
      base_url: baseURL.trim(),
      model: model.trim(),
      api_key: apiKey.trim() || undefined,
      clear_api_key: clearAPIKey,
    }
  }

  const saveMutation = useMutation({
    mutationFn: api.updateEmbeddingSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.embeddingSettings, updated)
      setAPIKey('')
      setClearAPIKey(false)
      setSavedNotice(true)
    },
  })

  const testMutation = useMutation({
    mutationFn: api.testEmbeddingSettings,
    onSuccess: (result) => {
      setTestResult(result)
    },
  })

  function applyPreset(preset: EmbeddingPreset) {
    setProvider('openai-compatible')
    setBaseURL(preset.baseURL)
    setModel(preset.model)
    setSavedNotice(false)
    setTestResult(null)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setSavedNotice(false)
    saveMutation.mutate(buildPayload())
  }

  function handleTest() {
    setTestResult(null)
    testMutation.reset()
    testMutation.mutate(buildPayload())
  }

  const current = settingsQuery.data

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border bg-card p-6 shadow-sm max-md:p-4" aria-labelledby="embedding-settings-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="embedding-settings-title" className="m-0 text-lg font-semibold text-foreground">
            Story 聚合向量（Embedding · 可选）
          </h2>
          <p className="mb-0 mt-1 text-xs leading-5 text-muted-foreground">
            可选配置 OpenAI 兼容的 <code className="rounded bg-muted px-1 py-0.5">/embeddings</code> 接口提升跨来源同事件归类精度；关闭时仅使用标题与正文指纹聚合，不产生外部请求。
          </p>
        </div>
        {current && (
          <span className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-muted-foreground">
            {sourceLabels[current.source] ?? current.source}
          </span>
        )}
      </div>

      {settingsQuery.isPending ? (
        <p className="m-0 text-sm text-muted-foreground">正在读取 Embedding 配置…</p>
      ) : settingsQuery.error ? (
        <p className="m-0 text-sm text-destructive" role="alert">
          无法加载 Embedding 配置：{settingsQuery.error instanceof Error ? settingsQuery.error.message : '未知错误'}
        </p>
      ) : (
        <form className="grid min-w-0 grid-cols-1 gap-4" onSubmit={handleSubmit}>
          <div>
            <span className="mb-2 block text-xs font-medium text-muted-foreground">快捷预设</span>
            <div className="flex flex-wrap gap-2">
              {embeddingPresets.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">Embedding 模式</span>
              <select
                aria-label="Embedding 模式"
                className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                value={provider}
                onChange={(event) => {
                  setProvider(event.target.value as EmbeddingProviderMode)
                  setSavedNotice(false)
                  setTestResult(null)
                }}
              >
                <option value="disabled">禁用（仅文本聚合）</option>
                <option value="openai-compatible">OpenAI 兼容接口</option>
              </select>
            </label>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">Embedding 模型</span>
              <Input
                placeholder="例如：BAAI/bge-m3 / embedding-3 / text-embedding-3-small"
                disabled={provider === 'disabled'}
                value={model}
                onChange={(event) => {
                  setModel(event.target.value)
                  setSavedNotice(false)
                  setTestResult(null)
                }}
              />
            </label>
          </div>

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-foreground">Embedding Base URL</span>
            <Input
              type="url"
              placeholder="例如：https://api.siliconflow.cn/v1"
              disabled={provider === 'disabled'}
              value={baseURL}
              onChange={(event) => {
                setBaseURL(event.target.value)
                setSavedNotice(false)
                setTestResult(null)
              }}
            />
          </label>

          {provider !== 'disabled' && (
            <div className="grid gap-2">
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">
                  Embedding API Key {current?.has_api_key ? '（已保存，留空保持不变）' : ''}
                </span>
                <Input
                  type="password"
                  autoComplete="off"
                  placeholder={current?.has_api_key ? '留空以沿用已保存的密钥' : '输入 Embedding API Key'}
                  value={apiKey}
                  disabled={clearAPIKey}
                  onChange={(event) => {
                    setAPIKey(event.target.value)
                    setSavedNotice(false)
                    setTestResult(null)
                  }}
                />
              </label>
              {current?.has_api_key && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={clearAPIKey}
                    onChange={(event) => {
                      setClearAPIKey(event.target.checked)
                      if (event.target.checked) setAPIKey('')
                      setSavedNotice(false)
                      setTestResult(null)
                    }}
                  />
                  清除已保存的 Embedding API Key
                </label>
              )}
            </div>
          )}

          {testMutation.isError && (
            <p className="m-0 flex items-center gap-1.5 text-sm text-destructive" role="alert">
              <XCircle size={15} aria-hidden="true" />
              {testMutation.error instanceof Error ? testMutation.error.message : '测试失败'}
            </p>
          )}

          {testResult && (
            <p
              className={`m-0 flex items-center gap-1.5 text-sm ${testResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}
              role={testResult.ok ? 'status' : 'alert'}
            >
              {testResult.ok
                ? <CheckCircle2 size={15} aria-hidden="true" />
                : <XCircle size={15} aria-hidden="true" />}
              {testResult.ok
                ? `连接测试成功 · 模型：${testResult.model || model} · 维度 ${testResult.dimensions ?? '-'} · 耗时 ${testResult.latency_ms} ms`
                : `连接测试失败（${testResult.latency_ms} ms）：${testResult.error || '未知错误'}`}
            </p>
          )}

          {saveMutation.isError && (
            <p className="m-0 text-sm text-destructive" role="alert">
              {saveMutation.error instanceof Error ? saveMutation.error.message : '保存失败'}
            </p>
          )}

          {savedNotice && (
            <p className="m-0 flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400" role="status">
              <CheckCircle2 size={15} aria-hidden="true" />
              Embedding 配置已保存并立即生效。
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            {provider !== 'disabled' && (
              <Button
                type="button"
                variant="secondary"
                disabled={testMutation.isPending || saveMutation.isPending}
                onClick={handleTest}
              >
                {testMutation.isPending
                  ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  : <PlugZap size={15} aria-hidden="true" />}
                <span>{testMutation.isPending ? '测试中…' : '测试连接'}</span>
              </Button>
            )}
            <Button type="submit" disabled={saveMutation.isPending || testMutation.isPending}>
              {saveMutation.isPending ? '保存中…' : '保存 Embedding 配置'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
