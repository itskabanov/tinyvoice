import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef } from 'react'
import locales from './locales.json'
import engine from '../engine.json'
import type { Days } from './statistics'

export type Locale = keyof typeof locales
export type Strings = typeof locales.en
export type Message = keyof Strings
export type Tab =
  'dictate' | 'history' | 'statistics' | 'settings' | 'models' | 'cache' | 'shortbar'
export type BarSize = 'small' | 'medium' | 'large' | 'compact'
export type Bar = { size: BarSize; position: { x: number; y: number } | null }
export type Space = {
  bundled: number
  downloaded: number
  temporary: number
  warmed: boolean
  installed: string[]
}
export type Preferences = {
  lang: string
  device: string
  shortcut: string
  pushToTalk: boolean
  followKeyboard: boolean
  typingSpeed: number
  shortbar: Bar
  interfaceLanguage: Locale | null
  paste: boolean
  updates: boolean
  appUpdates: boolean
  showInMenuBar: boolean
}
export type Snapshot = {
  prefs: Preferences
  locale: Locale
  platform: string
  keyboard: boolean
  installed: string[]
  shortcuts: string[]
  bound: boolean
  wayland: boolean
  first: boolean
  system: string
  version: string
  release: string | null
  startup: boolean
  portable: boolean
}
export type Recording = {
  holding?: boolean
  phase: 'idle' | 'starting' | 'listening' | 'transcribing'
  text: string
  message: Message | ''
  seconds: number
  level: number
  lang: string
}
export const idle: Recording = {
  phase: 'idle',
  text: '',
  seconds: 0,
  level: 0,
  message: '',
  lang: '',
}

export const native = {
  startup: () => invoke<void>('startup'),
  skipUpdate: () => invoke<void>('skip_update'),
  restartToUpdate: () => invoke<void>('restart_to_update'),
  prepare: () => invoke<void>('prepare'),
  ready: () => invoke<void>('ready'),
  snapshot: () => invoke<Snapshot>('snapshot'),
  devices: () => invoke<string[]>('devices'),
  microphone: (prompt = false) => invoke<boolean>('microphone', { prompt }),
  save: (prefs: Preferences) => invoke<Snapshot>('save', { prefs }),
  access: (prompt = false) => invoke<boolean>('access', { prompt }),
  editing: (active: boolean) => invoke<void>('editing', { active }),
  checkFnShortcut: () => invoke<void>('check_fn_shortcut'),
  hold: (pressed: boolean) => invoke<void>('hold', { pressed }),
  toggle: (cancel = false) => invoke<void>('toggle', { cancel }),
  copy: (text: string) => invoke<void>('copy', { text }),
  openAuthor: () => invoke<void>('open_author'),
  checkForUpdates: () => invoke<void>('check_for_updates'),
  quit: () => invoke<void>('quit'),
  tray: (labels: string[][], inputs: string[], busy: boolean) =>
    invoke<void>('refresh_tray', { labels, inputs, busy }),
  transcribe: () => invoke<void>('transcribe'),
  statistics: () => invoke<Days>('statistics'),
  clearStatistics: () => invoke<void>('clear_statistics'),
  storage: () => invoke<Space>('storage'),
  remove: (lang: string) => invoke<Space>('remove_pack', { lang }),
  clearCache: () => invoke<Space>('clear_cache'),
  meterHovered: () => invoke<boolean>('meter_hovered'),
  drag: () => invoke<void>('drag_meter'),
  install: (lang: string) => invoke<string[]>('install', { lang }),
}

export function useEvent<T>(event: string, handler: (value: T) => void) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const stop = listen<T>(event, (e) => ref.current(e.payload))
    return () => {
      void stop.then((fn) => fn())
    }
  }, [event])
}

export function translations(locale: string) {
  return locales[locale as Locale] ?? locales.en
}

const regions: Record<string, string> = {
  en: 'GB',
  yue: 'HK',
  'zh-Hans': 'CN',
  'zh-Hant': 'TW',
  'uz-Latn': 'UZ',
  'uz-Cyrl': 'UZ',
  pt: 'PT',
  ar: 'SA',
  'ku-Kurmanji': 'TR',
  'ku-Sorani': 'IQ',
}

export function languageFlag(lang: string) {
  if (lang === 'auto') return '🌐'
  const region = regions[lang] ?? new Intl.Locale(lang).maximize().region
  if (!region || !/^[A-Z]{2}$/.test(region)) return ''
  return String.fromCodePoint(...Array.from(region, (c) => 0x1f1e6 + c.charCodeAt(0) - 65))
}

const nativeNames: Record<string, string> = {
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  'uz-Cyrl': 'Ўзбекча',
  'uz-Latn': 'Oʻzbekcha',
  'ku-Sorani': 'کوردیی سۆرانی',
  'ku-Kurmanji': 'Kurdî (Kurmancî)',
  yue: '粵語',
  ba: 'Башҡортса',
  tt: 'Татарча',
  tk: 'Türkmençe',
  as: 'অসমীয়া',
  or: 'ଓଡ଼ିଆ',
  sr: 'Српски',
  no: 'Norsk',
  tg: 'Тоҷикӣ',
  ky: 'Кыргызча',
  lo: 'ລາວ',
}
export function languageName(lang: string, locale: string) {
  if (lang === locale && lang in nativeNames) return nativeNames[lang as Locale]
  if (lang === 'ku-Kurmanji') return 'Kurmancî'
  if (lang === 'ku-Sorani') return 'سۆرانی'
  if (lang === 'yue') return '粵語'
  try {
    const label = new Intl.DisplayNames([locale, 'en'], { type: 'language' }).of(lang) || lang
    return label[0].toLocaleUpperCase(locale) + label.slice(1)
  } catch {
    return lang
  }
}

export const languages = engine.packs.flatMap((pack) =>
  pack.languages.map((code) => ({ code, mb: pack.bytes / 1e6 })),
)
export function duration(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
const symbols: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backquote: '`',
  Minus: '−',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
  PageDown: 'PgDn',
  PageUp: 'PgUp',
  Backspace: '⌫',
  Delete: '⌦',
  Enter: '↵',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  NumpadDivide: 'Num ÷',
  NumpadMultiply: 'Num ×',
  NumpadDecimal: 'Num .',
  NumpadEnter: 'Num ↵',
  NumpadEqual: 'Num =',
}
export function keys(shortcut: string, mac: boolean) {
  const modifiers: Record<string, string> = mac
    ? { Alt: '⌥', Control: '⌃', Shift: '⇧', Super: '⌘' }
    : { Alt: 'Alt', Control: 'Ctrl', Shift: 'Shift', Super: 'Super' }
  return shortcut
    .split('+')
    .map((key) => modifiers[key] || symbols[key] || key.replace(/^Numpad/, 'Num '))
}
