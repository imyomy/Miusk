import { getDesktopBridge } from './desktop'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { applyFavicon } from '@/lib/favicon'
import {
  DEFAULT_MONET_CONFIG,
  applyMonetCssVars,
  generateMonetCssVars,
  sanitizeMonetConfig,
} from '@/lib/monet'
import type { MonetConfig } from '@/lib/monet'
import {
  DEFAULT_DARK_BG,
  DEFAULT_LIGHT_BG,
  MONET_CONFIG_STORAGE_KEY,
  MONET_VARS_CACHE_KEY,
  THEME_STORAGE_KEY,
} from '@/lib/theme-init'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export {
  MONET_CONFIG_STORAGE_KEY,
  MONET_VARS_CACHE_KEY,
  THEME_STORAGE_KEY,
} from '@/lib/theme-init'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

function applyThemeColor(color: string): void {
  if (typeof document === 'undefined') return
  let meta = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  if (meta.content !== color) meta.content = color
}

interface ThemeContextValue {
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  setTheme: (mode: ThemeMode) => void
  monet: MonetConfig
  setMonet: (patch: Partial<MonetConfig>) => void
  resetMonet: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored
    }
  } catch {
    // ignore storage access errors
  }
  return 'system'
}

function readStoredMonet(): MonetConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_MONET_CONFIG }
  try {
    const raw = window.localStorage.getItem(MONET_CONFIG_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_MONET_CONFIG }
    return sanitizeMonetConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_MONET_CONFIG }
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyThemeClass(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (resolved === 'dark') {
    root.classList.add('dark')
  } else {
    root.classList.remove('dark')
  }
}

function persistMonetVars(config: MonetConfig, resolved: ResolvedTheme): string {
  const fallbackBg = resolved === 'dark' ? DEFAULT_DARK_BG : DEFAULT_LIGHT_BG
  if (!config.enabled) {
    applyMonetCssVars(null)
    applyFavicon(null)
    applyThemeColor(fallbackBg)
    try {
      window.localStorage.setItem(MONET_CONFIG_STORAGE_KEY, JSON.stringify(config))
      window.localStorage.setItem(MONET_VARS_CACHE_KEY, 'disabled')
    } catch {
      // ignore storage access errors
    }
    return fallbackBg
  }

  const lightVars = generateMonetCssVars(config, false)
  const darkVars = generateMonetCssVars(config, true)
  const activeVars = resolved === 'dark' ? darkVars : lightVars
  applyMonetCssVars(activeVars)
  // 标签栏深浅由浏览器决定，深色模式的浅主题色在浅色标签栏上看不清，因此固定用浅色模式的配色。
  applyFavicon({
    body: lightVars['--primary'],
    eyes: lightVars['--primary-foreground'],
  })
  const background = activeVars['--background'] || fallbackBg
  applyThemeColor(background)
  try {
    window.localStorage.setItem(MONET_CONFIG_STORAGE_KEY, JSON.stringify(config))
    window.localStorage.setItem(
      MONET_VARS_CACHE_KEY,
      JSON.stringify({ light: lightVars, dark: darkVars }),
    )
  } catch {
    // ignore storage access errors
  }
  return background
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('system')
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>('light')
  const [monet, setMonetState] = useState<MonetConfig>(DEFAULT_MONET_CONFIG)
  const [hydrated, setHydrated] = useState(false)

  useIsomorphicLayoutEffect(() => {
    const storedTheme = readStoredTheme()
    const storedMonet = readStoredMonet()
    const initialSystem = getSystemTheme()
    const initialResolved: ResolvedTheme =
      storedTheme === 'system' ? initialSystem : storedTheme

    setThemeState(storedTheme)
    setSystemTheme(initialSystem)
    setMonetState(storedMonet)
    applyThemeClass(initialResolved)
    persistMonetVars(storedMonet, initialResolved)
    setHydrated(true)

    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = (event: MediaQueryListEvent) => {
      const nextSystem: ResolvedTheme = event.matches ? 'dark' : 'light'
      setSystemTheme(nextSystem)
    }
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [])

  const resolvedTheme: ResolvedTheme = theme === 'system' ? systemTheme : theme

  useEffect(() => {
    if (!hydrated) return
    applyThemeClass(resolvedTheme)
    const backgroundColor = persistMonetVars(monet, resolvedTheme)
    getDesktopBridge()?.theme.sync({ mode: theme, resolved: resolvedTheme, backgroundColor })
  }, [hydrated, theme, resolvedTheme, monet])

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode)
    } catch {
      // ignore storage access errors
    }
  }, [])

  const setMonet = useCallback((patch: Partial<MonetConfig>) => {
    setMonetState((prev) => sanitizeMonetConfig({ ...prev, ...patch }))
  }, [])

  const resetMonet = useCallback(() => {
    setMonetState({ ...DEFAULT_MONET_CONFIG })
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme, monet, setMonet, resetMonet }),
    [theme, resolvedTheme, setTheme, monet, setMonet, resetMonet],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider.')
  }
  return context
}
