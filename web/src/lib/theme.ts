import { useCallback, useEffect, useState } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'pulse.theme'
const LIGHT_THEME_COLOR = '#f4f1ea'
const DARK_THEME_COLOR = '#171614'

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

export function readStoredTheme(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return isThemePreference(raw) ? raw : 'system'
  } catch {
    return 'system'
  }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') {
    return preference
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'light'
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.classList.toggle('dark', resolved === 'dark')
    root.dataset.theme = preference
    root.style.colorScheme = resolved
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (meta) {
      meta.content = resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR
    }
  }
  return resolved
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === 'system') return 'light'
  if (current === 'light') return 'dark'
  return 'system'
}

export function themeLabel(preference: ThemePreference): string {
  if (preference === 'light') return '浅色模式'
  if (preference === 'dark') return '深色模式'
  return '跟随系统'
}

export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readStoredTheme())
  const [resolved, setResolved] = useState<ResolvedTheme>(() => applyTheme(readStoredTheme()))

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Ignore storage quota or private-mode errors.
    }
    setResolved(applyTheme(next))
  }, [])

  const cycleTheme = useCallback(() => {
    setPreference(nextThemePreference(preference))
  }, [preference, setPreference])

  useEffect(() => {
    setResolved(applyTheme(preference))
    if (preference !== 'system' || typeof window.matchMedia !== 'function') {
      return
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setResolved(applyTheme('system'))
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [preference])

  return { preference, resolved, setPreference, cycleTheme }
}
