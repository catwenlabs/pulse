import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  browseOPDSFeed,
  getOPDSSettings,
  importOPDSBook,
  updateOPDSSettings,
  type OPDSBook,
  type OPDSSettings,
} from '../api'

interface OPDSImportDialogProps {
  onClose: () => void
  onImported: () => void
}

type BookImportState = 'importing' | 'imported' | 'duplicate'

export function OPDSImportDialog({ onClose, onImported }: OPDSImportDialogProps) {
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({
    queryKey: ['documents', 'opds', 'settings'],
    queryFn: () => getOPDSSettings(),
  })

  const [showConfig, setShowConfig] = useState(false)
  const [baseURL, setBaseURL] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [clearPassword, setClearPassword] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState('')

  const [currentURL, setCurrentURL] = useState<string>('')
  const [history, setHistory] = useState<string[]>([])
  const [searchDraft, setSearchDraft] = useState('')
  const [activeSearch, setActiveSearch] = useState('')

  const [bookStates, setBookStates] = useState<Map<string, BookImportState>>(() => new Map())
  const [importError, setImportError] = useState('')

  const settings = settingsQuery.data
  const configured = Boolean(settings?.base_url)

  useEffect(() => {
    if (!settings) return
    setBaseURL(settings.base_url)
    setUsername(settings.username ?? '')
    setPassword('')
    setClearPassword(false)
    if (!settings.base_url) {
      setShowConfig(true)
    }
  }, [settings])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const feedQuery = useQuery({
    queryKey: ['documents', 'opds', 'feed', settings?.base_url ?? '', currentURL, activeSearch],
    queryFn: () => browseOPDSFeed({ url: currentURL || undefined, search: activeSearch || undefined }),
    enabled: configured,
  })

  const applySavedSettings = (saved: OPDSSettings) => {
    queryClient.setQueryData(['documents', 'opds', 'settings'], saved)
    setCurrentURL('')
    setHistory([])
    setSearchDraft('')
    setActiveSearch('')
    setImportError('')
    setShowConfig(!saved.base_url)
  }

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault()
    setSavingSettings(true)
    setSettingsError('')
    try {
      const saved = await updateOPDSSettings({
        base_url: baseURL.trim(),
        username: username.trim() || undefined,
        password: password || undefined,
        clear_password: clearPassword || undefined,
      })
      applySavedSettings(saved)
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '保存 OPDS 配置失败')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleClearSettings = async () => {
    setSavingSettings(true)
    setSettingsError('')
    try {
      const saved = await updateOPDSSettings({ base_url: '', clear_password: true })
      applySavedSettings(saved)
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '清空 OPDS 配置失败')
    } finally {
      setSavingSettings(false)
    }
  }

  const navigateTo = (url: string, pushHistory: boolean) => {
    if (pushHistory) {
      setHistory((prev) => [...prev, currentURL])
    }
    setCurrentURL(url)
    setActiveSearch('')
    setImportError('')
  }

  const goBack = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev
      const next = prev.slice(0, -1)
      setCurrentURL(prev[prev.length - 1] ?? '')
      setActiveSearch('')
      return next
    })
  }

  const goRoot = () => {
    setHistory([])
    setCurrentURL('')
    setSearchDraft('')
    setActiveSearch('')
    setImportError('')
  }

  const handleSearch = (event: FormEvent) => {
    event.preventDefault()
    setActiveSearch(searchDraft.trim())
    setImportError('')
  }

  const handleImportBook = async (book: OPDSBook) => {
    if (!book.download_url) return
    const key = book.id || book.download_url
    setImportError('')
    setBookStates((prev) => new Map(prev).set(key, 'importing'))
    try {
      await importOPDSBook({
        download_url: book.download_url,
        filename: book.filename || undefined,
      })
      setBookStates((prev) => new Map(prev).set(key, 'imported'))
      onImported()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '导入失败'
      if (message.includes('already imported') || message.includes('document_exists')) {
        setBookStates((prev) => new Map(prev).set(key, 'duplicate'))
        return
      }
      setBookStates((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      setImportError(`${book.title}：${message}`)
    }
  }

  const feed = feedQuery.data

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="从 OPDS 导入"
        className="flex max-h-[85vh] w-full max-w-[760px] flex-col rounded-xl border border-border bg-background shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold">从 OPDS 书库导入</h2>
            <p className="text-xs text-muted-foreground">
              可选连接 Calibre-Web、Calibre Content Server 或任意 OPDS 书库，按需选书导入
            </p>
          </div>
          <div className="flex items-center gap-2">
            {configured && (
              <button
                type="button"
                className="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setShowConfig((open) => !open)}
              >
                {showConfig ? '收起配置' : 'OPDS 配置'}
              </button>
            )}
            <button
              type="button"
              aria-label="关闭"
              className="rounded-md px-2 py-1 text-lg leading-none text-muted-foreground hover:text-foreground"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {settingsQuery.isPending ? (
            <p className="text-sm text-muted-foreground">正在读取配置…</p>
          ) : (
            <>
              {(showConfig || !configured) && (
                <form onSubmit={(event) => void handleSaveSettings(event)} className="mb-4 space-y-3 rounded-lg border border-border bg-muted/20 p-4">
                  <div>
                    <label htmlFor="opds-base-url" className="mb-1 block text-xs font-medium">
                      OPDS 目录地址
                    </label>
                    <input
                      id="opds-base-url"
                      type="url"
                      placeholder="例如 http://calibre-web:8083/opds 或 https://books.example.com/opds"
                      value={baseURL}
                      onChange={(event) => setBaseURL(event.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="opds-username" className="mb-1 block text-xs font-medium">
                        用户名（可选）
                      </label>
                      <input
                        id="opds-username"
                        type="text"
                        autoComplete="username"
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="opds-password" className="mb-1 block text-xs font-medium">
                        密码（可选{settings?.has_password ? '，已保存，留空保持不变' : ''}）
                      </label>
                      <input
                        id="opds-password"
                        type="password"
                        autoComplete="current-password"
                        placeholder={settings?.has_password ? '••••••••' : ''}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value)
                          if (event.target.value) setClearPassword(false)
                        }}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  {settings?.has_password && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(event) => {
                          setClearPassword(event.target.checked)
                          if (event.target.checked) setPassword('')
                        }}
                      />
                      清除已保存的密码
                    </label>
                  )}
                  {settingsError !== '' && (
                    <p role="alert" className="text-xs text-destructive">{settingsError}</p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
                    >
                      {savingSettings ? '保存中…' : '保存配置'}
                    </button>
                    {configured && (
                      <button
                        type="button"
                        disabled={savingSettings}
                        className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-destructive"
                        onClick={() => void handleClearSettings()}
                      >
                        清空配置
                      </button>
                    )}
                  </div>
                </form>
              )}

              {configured && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
                      onClick={goRoot}
                    >
                      根目录
                    </button>
                    {history.length > 0 && (
                      <button
                        type="button"
                        className="rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
                        onClick={goBack}
                      >
                        返回上一级
                      </button>
                    )}
                    <form onSubmit={handleSearch} className="ml-auto flex items-center gap-2">
                      <input
                        type="search"
                        placeholder="搜索 OPDS 书库"
                        value={searchDraft}
                        onChange={(event) => setSearchDraft(event.target.value)}
                        className="w-48 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm sm:w-60"
                      />
                      <button
                        type="submit"
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                      >
                        搜索
                      </button>
                    </form>
                  </div>

                  {importError !== '' && (
                    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      {importError}
                    </p>
                  )}

                  {feedQuery.isPending ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">正在加载 OPDS 目录…</p>
                  ) : feedQuery.isError ? (
                    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      {feedQuery.error instanceof Error ? feedQuery.error.message : '加载 OPDS 目录失败'}
                    </p>
                  ) : feed ? (
                    <div className="space-y-4">
                      {feed.title && (
                        <p className="text-xs font-medium text-muted-foreground">
                          当前目录：{feed.title}
                        </p>
                      )}

                      {feed.subsections.length > 0 && (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {feed.subsections.map((sub) => (
                            <li key={sub.url}>
                              <button
                                type="button"
                                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-accent/50"
                                onClick={() => navigateTo(sub.url, true)}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-medium">{sub.title}</span>
                                  {sub.summary && (
                                    <span className="block truncate text-xs text-muted-foreground">{sub.summary}</span>
                                  )}
                                </span>
                                <span className="shrink-0 text-xs text-muted-foreground">进入 →</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}

                      {feed.books.length > 0 && (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {feed.books.map((book) => {
                            const key = book.id || book.download_url || book.title
                            const state = bookStates.get(key)
                            const supported = Boolean(book.download_url && book.format)
                            return (
                              <li key={key} className="flex items-center gap-3 px-3.5 py-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-medium">{book.title}</span>
                                    {book.format && (
                                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                                        {book.format}
                                      </span>
                                    )}
                                  </div>
                                  {book.author && (
                                    <p className="truncate text-xs text-muted-foreground">{book.author}</p>
                                  )}
                                  {book.summary && (
                                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{book.summary}</p>
                                  )}
                                </div>
                                {state === 'imported' ? (
                                  <span className="shrink-0 rounded-md bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                    已导入
                                  </span>
                                ) : state === 'duplicate' ? (
                                  <span className="shrink-0 rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                                    已在文档库
                                  </span>
                                ) : supported ? (
                                  <button
                                    type="button"
                                    disabled={state === 'importing'}
                                    className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
                                    onClick={() => void handleImportBook(book)}
                                  >
                                    {state === 'importing' ? '导入中…' : '导入'}
                                  </button>
                                ) : (
                                  <span className="shrink-0 text-xs text-muted-foreground">不支持格式</span>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}

                      {feed.subsections.length === 0 && feed.books.length === 0 && (
                        <p className="py-6 text-center text-sm text-muted-foreground">当前目录没有可显示的内容</p>
                      )}

                      {(feed.prev_url || feed.next_url) && (
                        <div className="flex items-center justify-between pt-1">
                          <button
                            type="button"
                            disabled={!feed.prev_url}
                            className="rounded-md border border-border px-3 py-1.5 text-xs disabled:opacity-40"
                            onClick={() => feed.prev_url && navigateTo(feed.prev_url, false)}
                          >
                            上一页
                          </button>
                          <button
                            type="button"
                            disabled={!feed.next_url}
                            className="rounded-md border border-border px-3 py-1.5 text-xs disabled:opacity-40"
                            onClick={() => feed.next_url && navigateTo(feed.next_url, false)}
                          >
                            下一页
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
