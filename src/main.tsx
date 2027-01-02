import { useLayoutEffect, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CheckIcon as Check,
  HandTapIcon as HandTap,
  AppWindowIcon,
  FileAudioIcon,
  PowerIcon,
  CaretLeftIcon as ChevronLeft,
  ChartBarIcon as ChartBar,
  ClipboardTextIcon as ClipboardPaste,
  ClockCounterClockwiseIcon as Clock3,
  CopyIcon as Copy,
  GlobeHemisphereWestIcon as Globe2,
  KeyboardIcon as Keyboard,
  TranslateIcon as Languages,
  MicrophoneIcon as Mic,
  ArrowsClockwiseIcon as RefreshCw,
  MagnifyingGlassIcon as Search,
  DownloadSimpleIcon as Download,
  WaveformIcon as Waveform,
  GearSixIcon as Settings2,
  ShieldCheckIcon as ShieldCheck,
  StopIcon as Square,
  TrashIcon as Trash2,
} from '@phosphor-icons/react'
import icon from '../src-tauri/icons/128x128.png'
import {
  duration,
  idle,
  keys,
  languageFlag,
  languageName,
  languages,
  native,
  translations,
  useEvent,
  type Bar,
  type Locale,
  type Message,
  type Preferences,
  type Recording,
  type Snapshot,
  type Strings,
  type Tab,
} from './native'
import { Wave, Levels, Halo, WaveMark, useWaveMotion } from './Wave'
import { Pick } from './Pick'
import { Shortcut } from './Shortcut'
import './style.css'
import './controls.css'
import { BarSettings, Meter, VoiceText } from './Shortbar'
import { Storage, Subpages, Support } from './Settings'
import './settings.css'

import { Sticker, prepareStickers } from './Sticker'
import ModelSetup from './ModelSetup'
import { Startup } from './Startup'
import { StatisticsPage } from './StatisticsPage'

const meter = location.hash === '#meter'
if (meter) document.documentElement.className = 'meter'
type Entry = { text: string; seconds: number; at: number }

function IconButton({
  label,
  action,
  children,
}: {
  label: string
  action: () => void
  children: ReactNode
}) {
  return (
    <button className="icon" title={label} aria-label={label} onClick={action}>
      {children}
    </button>
  )
}

function History({
  entries,
  t,
  locale,
  copy,
  clear,
}: {
  entries: Entry[]
  t: Strings
  locale: Locale
  copy: (text: string) => void
  clear: () => void
}) {
  const [search, setSearch] = useState('')
  const [confirm, setConfirm] = useState(false)
  const rows = entries.filter((e) =>
    e.text.toLocaleLowerCase(locale).includes(search.toLocaleLowerCase(locale)),
  )
  return (
    <section className="page history">
      <div className="heading">
        <h1>{t.history}</h1>
        {entries.length > 0 && (
          <div className="actions">
            {confirm && <button onClick={() => setConfirm(false)}>{t.cancel}</button>}
            <button
              className={confirm ? 'danger' : ''}
              onClick={() => {
                if (confirm) {
                  clear()
                  setSearch('')
                }
                setConfirm(!confirm)
              }}
            >
              {confirm ? <Check /> : <Trash2 />}
              {t.clear}
            </button>
          </div>
        )}
      </div>
      <p className="sub">{t.temporary}</p>
      {entries.length > 0 && (
        <label className="search">
          <Search />
          <input
            value={search}
            placeholder={t.search}
            aria-label={t.search}
            type="search"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      )}
      {rows.length === 0 && (
        <div className="empty">
          <Sticker name="duck" />
          {search ? t.search + ' · 0' : t.empty}
        </div>
      )}
      {rows.map((e) => (
        <article key={e.at}>
          <div>
            <time>
              <Waveform weight="bold" />
              {new Date(e.at).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              · {duration(e.seconds)}
            </time>
            <p dir="auto">{e.text}</p>
          </div>
          <IconButton label={t.copy} action={() => copy(e.text)}>
            <Copy />
          </IconButton>
        </article>
      ))}
    </section>
  )
}

function Switch({
  value,
  toggle,
  label,
  disabled = false,
}: {
  value: boolean
  toggle: () => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      className="switch"
      role="switch"
      aria-label={label}
      disabled={disabled}
      aria-checked={value}
      onClick={toggle}
    >
      <i />
    </button>
  )
}

function Row({
  icon,
  permission,
  label,
  children,
  note,
}: {
  permission?: { title: string; action: () => void; disabled?: boolean }
  icon: ReactNode
  label: string
  children: ReactNode
  note?: ReactNode
}) {
  return (
    <div className="row">
      {permission ? (
        <button
          type="button"
          className="setting-icon"
          aria-label={label + ' · ' + permission.title}
          title={permission.title}
          disabled={permission.disabled}
          onClick={permission.action}
        >
          {icon}
        </button>
      ) : (
        <span className="setting-icon">{icon}</span>
      )}
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      {children}
    </div>
  )
}

function PermissionHint({
  check,
  granted,
  action,
  disabled,
  children,
}: {
  check: () => Promise<boolean>
  granted: (allowed: boolean) => void
  action: () => void
  disabled?: boolean
  children: ReactNode
}) {
  const [phase, setPhase] = useState<'visible' | 'leaving' | 'hidden'>('visible')
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (phase === 'hidden') return
    let alive = true
    const poll = window.setInterval(async () => {
      if (document.hidden || disabled) return
      const allowed = await check().catch(() => false)
      if (alive && allowed) granted(true)
    }, 750)
    return () => {
      alive = false
      window.clearInterval(poll)
    }
  }, [check, granted, disabled, phase])
  useEffect(() => {
    if (phase === 'hidden' || focused || disabled) return
    const timer = window.setTimeout(
      () => setPhase(phase === 'visible' ? 'leaving' : 'hidden'),
      phase === 'visible' ? 5000 : 240,
    )
    return () => window.clearTimeout(timer)
  }, [phase, focused, disabled])
  if (phase === 'hidden') return null
  return (
    <button
      className="link permission-hint"
      data-leaving={phase === 'leaving'}
      disabled={disabled}
      onFocus={(event) => {
        setFocused(event.currentTarget.matches(':focus-visible'))
        setPhase('visible')
      }}
      onBlur={() => setFocused(false)}
      onClick={() => {
        setFocused(false)
        action()
      }}
    >
      {children}
    </button>
  )
}

function App({ initial, launchError }: { initial: Snapshot; launchError?: unknown }) {
  const [config, setConfig] = useState(initial)
  const [state, setState] = useState(idle)
  const [tab, setTab] = useState<Tab>('dictate')
  const settings = useRef<HTMLElement>(null)
  const scroll = useRef(0)
  useLayoutEffect(() => {
    if (tab === 'settings' && settings.current) settings.current.scrollTop = scroll.current
    else if (tab === 'dictate') scroll.current = 0
  }, [tab])
  const subpage = tab === 'models' || tab === 'cache' || tab === 'shortbar'
  const back = subpage ? 'settings' : 'dictate'
  const [entries, setEntries] = useState<Entry[]>([])
  const [notice, setNotice] = useState<{ message: Message; id: number }>()
  const [menuRevision, setMenuRevision] = useState(0)
  const [devices, setDevices] = useState<string[]>([])
  const [permission, setPermission] = useState(true)
  const [micAllowed, setMicAllowed] = useState(true)
  const [asking, setAsking] = useState(false)
  const needsPack = initial.portable && !config.installed.length
  const suggested =
    initial.first || needsPack
      ? languages.find((l) => l.code === initial.system && !initial.installed.includes(l.code))
          ?.code
      : undefined
  const [pending, setPending] = useState(suggested || (needsPack ? 'en' : ''))
  const [preparing, setPreparing] = useState(Boolean(initial.first && !pending && !meter))
  const [progress, setProgress] = useState<number>()
  const [edits, setEdits] = useState<Partial<Preferences>[]>([])
  const writes = useRef(Promise.resolve())
  const committed = useRef(initial.prefs)
  const timer = useRef<number>(0)
  const processingUntil = useRef(0)
  const completion = useRef(0)
  const holding = useRef(false)
  const ignoreClick = useRef(false)
  const { locale, installed, platform, keyboard, wayland, bound } = config
  const prefs = edits.reduce<Preferences>(
    (current, edit) => ({ ...current, ...edit }),
    config.prefs,
  )
  const mac = platform === 'macos'
  const fnHold = mac && prefs.shortcut === 'Fn'
  const t = translations(locale)
  const live = state.phase !== 'idle'
  const motion = useWaveMotion(state, !meter && tab === 'dictate' && !pending && !preparing)
  const locked = live || progress !== undefined
  const latest = entries[0]
  const displayed = live ? state.text : (latest?.text ?? '')

  const canAsk = mac && prefs.paste && !permission
  const needsMic = mac && !micAllowed

  function beginHold() {
    ignoreClick.current = true
    if (needsMic) {
      void requestMic()
      return
    }
    holding.current = true
    void native.hold(true).catch(issue)
  }

  function releaseHold() {
    if (!holding.current) return
    holding.current = false
    void native.hold(false).catch(issue)
  }

  function notify(message: Message) {
    window.clearTimeout(timer.current)
    setNotice({ message, id: performance.now() })
    timer.current = window.setTimeout(
      () => setNotice(undefined),
      message === 'copied' ? 1600 : 4200,
    )
  }

  function issue(error: unknown) {
    notify(typeof error === 'string' && Object.hasOwn(t, error) ? (error as Message) : 'saveError')
  }

  function refreshDevices() {
    if (meter) return
    void native.devices().then((list) => {
      const unique = Array.from(new Set(list))
      setDevices((prev) =>
        prev.length === unique.length && prev.every((name, i) => name === unique[i])
          ? prev
          : unique,
      )
    })
  }

  function refresh() {
    if (meter) return
    refreshDevices()
    if (mac) void native.microphone().then(setMicAllowed)
    void native.access().then(setPermission)
  }

  async function requestMic() {
    setAsking(true)
    try {
      const allowed = await native.microphone(true)
      setMicAllowed(allowed)
      if (allowed) refresh()
    } catch {
      notify('micDenied')
    } finally {
      setAsking(false)
    }
  }

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = ['ar', 'fa', 'ur', 'he', 'ku-Sorani'].includes(locale)
      ? 'rtl'
      : 'ltr'
  }, [locale])

  useEffect(() => {
    void native.ready()
    if (launchError) issue(launchError)
    if (preparing)
      void native
        .prepare()
        .catch(issue)
        .finally(() => setPreparing(false))
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', releaseHold)
    return () => {
      window.clearTimeout(completion.current)
      window.clearTimeout(timer.current)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('blur', releaseHold)
    }
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (pending) {
        if (progress === undefined) setPending('')
        return
      }
      if (live) void native.toggle(true)
      else setTab(back)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [live, pending, progress, back])

  useEvent<Recording>('recording', (next) => {
    window.clearTimeout(completion.current)
    if (next.phase !== 'idle') {
      if (next.phase !== 'transcribing') processingUntil.current = 0
      else if (!processingUntil.current && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        processingUntil.current = performance.now() + 260
      if (next.phase === 'starting') setNotice(undefined)
      if (next.phase === 'listening') setMicAllowed(true)
      setState(next)
      return
    }
    holding.current = false
    if (next.message === 'micDenied') setMicAllowed(false)
    if (!meter && next.text)
      setEntries((prev) =>
        [{ text: next.text, seconds: next.seconds, at: Date.now() }, ...prev].slice(0, 100),
      )
    const finish = () => {
      setState({ ...next, text: '' })
      if (!meter && next.message) notify(next.message)
    }
    const remaining = processingUntil.current - performance.now()
    processingUntil.current = 0
    if (remaining > 0 && next.text && (!next.message || next.message === 'copied'))
      completion.current = window.setTimeout(finish, remaining)
    else finish()
  })
  useEvent<number>('progress', setProgress)
  useEvent<string | null>('release-ready', (release) => setConfig((c) => ({ ...c, release })))
  useEvent<Locale>('locale', (locale) => setConfig((c) => ({ ...c, locale })))
  useEvent<Tab>('navigate', setTab)
  useEvent<Bar>('shortbar', (shortbar) => {
    committed.current = { ...committed.current, shortbar }
    setConfig((c) => ({ ...c, prefs: { ...c.prefs, shortbar } }))
  })
  useEvent<Message>('storage-error', notify)

  const names = useMemo(
    () =>
      languages
        .map((l) => ({
          id: l.code,
          label: languageName(l.code, locale),
          alias: languageName(l.code, 'en') + ' ' + languageName(l.code, l.code),
          download: !installed.includes(l.code),
        }))
        .sort(
          (a, b) =>
            Number(installed.includes(b.id)) - Number(installed.includes(a.id)) ||
            a.label.localeCompare(b.label, locale),
        ),
    [locale, installed],
  )
  const speechOptions = useMemo(
    () =>
      keyboard
        ? [{ id: 'auto', label: t.keyboardLanguage, alias: 'Automatic keyboard layout' }, ...names]
        : names,
    [keyboard, names, t.keyboardLanguage],
  )
  const interfaces = useMemo(
    () => [
      { id: 'auto', label: t.auto },
      ...names
        .map(({ id, label, alias }) => ({
          id,
          label: languageName(id, id),
          alias: label + ' ' + alias,
        }))
        .sort(
          (a, b) =>
            Number(b.id === 'en') - Number(a.id === 'en') || a.label.localeCompare(b.label, locale),
        ),
    ],
    [names, t.auto, locale],
  )
  useEvent('refresh-inputs', refreshDevices)
  useEvent<Message>('tray-status', notify)
  useEvent<string>('tray-action', (id) => {
    if (meter) return
    if (locked || pending || preparing) return
    if (id === 'startRecording') void native.toggle().catch(issue)
    else if (id === 'file') void native.transcribe().catch(issue)
    else if (id === 'device:' + prefs.device) setMenuRevision((v) => v + 1)
    else if (id === 'lang:auto') {
      if (prefs.followKeyboard) setMenuRevision((v) => v + 1)
      else void save({ followKeyboard: true })
    } else if (id === 'lang:' + prefs.lang && !prefs.followKeyboard) setMenuRevision((v) => v + 1)
    else if (id.startsWith('device:')) void save({ device: id.slice(7) })
    else if (id.startsWith('lang:')) {
      const lang = id.slice(5)
      if (installed.includes(lang)) void save({ lang, followKeyboard: false })
      else setPending(lang)
    }
  })
  const menuBusy = live || !!pending || preparing
  useEffect(() => {
    if (meter) return
    const labels = names.map(({ id, label }) => [id, languageFlag(id) + ' ' + label])
    void native.tray(labels, devices, menuBusy).catch(issue)
  }, [
    names,
    devices,
    menuBusy,
    config.prefs.device,
    config.prefs.lang,
    config.prefs.followKeyboard,
    menuRevision,
  ])
  if (meter) return <Meter locale={locale} state={state} t={t} size={prefs.shortbar.size} />

  function save(changes: Partial<Preferences>) {
    setEdits((prev) => [...prev, changes])
    const write = writes.current.then(async () => {
      try {
        const next = await native.save({ ...committed.current, ...changes })
        committed.current = next.prefs
        setConfig((prev) => ({
          ...next,
          installed:
            prev.installed.length === next.installed.length &&
            prev.installed.every((id, i) => next.installed[i] === id)
              ? prev.installed
              : next.installed,
        }))
      } catch (e) {
        if ('shortcut' in changes) throw e
        if ('lang' in changes || 'device' in changes || 'followKeyboard' in changes)
          setMenuRevision((v) => v + 1)
        issue(e)
      } finally {
        setEdits((prev) => prev.filter((edit) => edit !== changes))
      }
    })
    writes.current = write.catch(() => {})
    return write
  }
  async function copy(text: string) {
    try {
      await native.copy(text)
      notify('copied')
      return true
    } catch (e) {
      issue(e)
      return false
    }
  }
  async function install() {
    setProgress(0)
    try {
      const installed = await native.install(pending)
      if (tab === 'models') {
        setConfig((c) => ({ ...c, installed }))
      } else {
        await save({ lang: pending, followKeyboard: false })
        setPreparing(true)
        await native.prepare()
      }
      setPending('')
    } catch (e) {
      issue(e)
      if (!needsPack) setPending('')
    } finally {
      setProgress(undefined)
      setPreparing(false)
    }
  }

  if (pending || preparing)
    return (
      <main className={mac ? 'mac' : ''}>
        <header data-tauri-drag-region="">
          <div className="wordmark" data-tauri-drag-region="">
            TinyVoice
          </div>
        </header>
        <ModelSetup
          lang={pending || prefs.lang}
          locale={locale}
          progress={progress}
          local={preparing}
          install={install}
          cancel={() => setPending('')}
          choose={needsPack ? setPending : undefined}
        />
        {notice && (
          <div className="toast" role="status">
            {t[notice.message]}
          </div>
        )}
      </main>
    )
  const speech = (
    <Pick
      disabled={locked}
      label={t.language}
      value={prefs.followKeyboard ? 'auto' : prefs.lang}
      choose={(lang) => {
        if (lang === 'auto') void save({ followKeyboard: true })
        else if (installed.includes(lang)) void save({ lang, followKeyboard: false })
        else setPending(lang)
      }}
      search={t}
      showFlag={tab === 'settings'}
      options={speechOptions}
    >
      {prefs.followKeyboard && tab === 'dictate' ? (
        <span dir="auto">{live && state.lang ? languageName(state.lang, locale) : t.auto}</span>
      ) : null}
    </Pick>
  )
  const mic = (
    <Pick
      disabled={locked}
      label={t.mic}
      value={prefs.device}
      options={[
        { id: '', label: t.system },
        ...Array.from(new Set([prefs.device, ...devices].filter(Boolean))).map((name) => ({
          id: name,
          label: name,
        })),
      ]}
      choose={(device) => save({ device })}
    />
  )
  const requestAccess = () => void native.access(true).then(setPermission).catch(issue)
  const allow = (
    <PermissionHint
      key="access"
      check={native.access}
      granted={setPermission}
      action={requestAccess}
    >
      <ShieldCheck size={15} />
      {t.access}
    </PermissionHint>
  )
  const allowMic = (
    <PermissionHint
      key="mic"
      check={native.microphone}
      granted={setMicAllowed}
      disabled={asking || live}
      action={requestMic}
    >
      <Mic weight="fill" />
      {t.allowMic}
    </PermissionHint>
  )
  return (
    <main className={mac ? 'mac' : ''}>
      <header data-tauri-drag-region="">
        <div className="wordmark" data-tauri-drag-region="">
          <img alt="" src={icon} />
          TinyVoice
        </div>
        <nav>
          {tab !== 'dictate' && (
            <IconButton action={() => setTab(back)} label={t[back]}>
              <ChevronLeft />
            </IconButton>
          )}
          {tab !== 'history' && (
            <IconButton label={t.history} action={() => setTab('history')}>
              <Clock3 />
            </IconButton>
          )}
          {tab !== 'statistics' && !subpage && (
            <IconButton label={t.statistics} action={() => setTab('statistics')}>
              <ChartBar />
            </IconButton>
          )}
          {tab !== 'settings' && !subpage && (
            <IconButton label={t.settings} action={() => setTab('settings')}>
              <Settings2 />
            </IconButton>
          )}
        </nav>
      </header>
      {tab === 'dictate' && (
        <>
          <div className="studio">
            <div className="signal" data-phase={state.phase}>
              <Wave motion={motion} />
              <div className="disc">
                <Halo motion={motion} />
                <button
                  className="record"
                  aria-label={
                    state.phase === 'idle'
                      ? t.dictate
                      : state.phase === 'listening'
                        ? t.stop
                        : t[state.phase]
                  }
                  disabled={
                    asking ||
                    state.phase === 'transcribing' ||
                    (state.phase === 'starting' && !holding.current)
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary) return
                    ignoreClick.current = false
                    if (!(fnHold || prefs.pushToTalk) || live) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    beginHold()
                  }}
                  onPointerUp={releaseHold}
                  onPointerCancel={releaseHold}
                  onLostPointerCapture={releaseHold}
                  onKeyDown={(e) => {
                    if (![' ', 'Enter'].includes(e.key)) return
                    if (e.repeat) {
                      e.preventDefault()
                      return
                    }
                    ignoreClick.current = false
                    if (!(fnHold || prefs.pushToTalk) || live) return
                    e.preventDefault()
                    beginHold()
                  }}
                  onKeyUp={(e) => {
                    if (holding.current && [' ', 'Enter'].includes(e.key)) {
                      e.preventDefault()
                      releaseHold()
                    }
                  }}
                  onBlur={releaseHold}
                  onClick={() => {
                    if (ignoreClick.current) {
                      ignoreClick.current = false
                      return
                    }
                    if (!live && needsMic) void requestMic()
                    else void native.toggle().catch(issue)
                  }}
                >
                  <Mic className="record-mic" weight="fill" />
                  <Square className="record-stop" weight="fill" />
                  <WaveMark />
                </button>
              </div>
              <Wave motion={motion} reverse />
            </div>
            {live ? (
              <div className="prompt" key="live">
                <h1 key={state.phase}>
                  {t[state.phase === 'idle' ? 'ready' : state.phase]}{' '}
                  <time dir="ltr">{duration(state.seconds)}</time>
                </h1>
                <div className="live-level">
                  <Levels motion={motion} />
                  <button onClick={() => native.toggle(true)}>{t.cancel}</button>
                </div>
              </div>
            ) : (
              <div className="prompt" key="idle">
                <h1>{t.ready}</h1>
                {bound ? (
                  <>
                    <button
                      className="keys"
                      dir="ltr"
                      aria-label={t.shortcut}
                      onClick={() => setTab('settings')}
                    >
                      {keys(prefs.shortcut, mac).map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </button>
                  </>
                ) : (
                  <button className="link" onClick={() => setTab('settings')}>
                    {t.shortcutError}
                  </button>
                )}
              </div>
            )}
            <div className="preview">
              {!live && needsMic && !latest ? (
                allowMic
              ) : live || latest ? (
                <div className="message" key="voice">
                  {displayed ? (
                    <button
                      className="last"
                      aria-disabled={live}
                      tabIndex={live ? -1 : 0}
                      onClick={() => !live && setTab('history')}
                    >
                      <VoiceText text={displayed} />
                    </button>
                  ) : (
                    <span className="typing">
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                  {!live && latest && (
                    <IconButton label={t.copy} action={() => copy(latest.text)}>
                      <Copy />
                    </IconButton>
                  )}
                </div>
              ) : canAsk ? (
                allow
              ) : null}
            </div>
          </div>
          <footer>
            <div className="source">
              <Mic weight="fill" />
              {mic}
            </div>
            <div className="source">
              <span className="flag" aria-hidden="true">
                {languageFlag(
                  live && state.lang ? state.lang : prefs.followKeyboard ? 'auto' : prefs.lang,
                )}
              </span>
              {speech}
            </div>
          </footer>
        </>
      )}
      {tab === 'history' && (
        <History t={t} locale={locale} entries={entries} copy={copy} clear={() => setEntries([])} />
      )}
      {tab === 'statistics' && (
        <StatisticsPage
          t={t}
          locale={locale}
          latest={latest?.at}
          issue={issue}
          typingSpeed={prefs.typingSpeed}
          setTypingSpeed={(typingSpeed) => save({ typingSpeed })}
        />
      )}
      {tab === 'settings' && (
        <section
          ref={settings}
          className="page settings"
          onScroll={(e) => {
            scroll.current = e.currentTarget.scrollTop
          }}
        >
          <div className="heading">
            <h1>{t.settings}</h1>
          </div>
          <div className="setting-group">
            <Row label={t.shortcut} icon={<Keyboard />}>
              <Shortcut
                t={t}
                mac={mac}
                disabled={locked || edits.some((edit) => 'shortcut' in edit)}
                value={prefs.shortcut}
                presets={config.shortcuts}
                save={(shortcut) => save({ shortcut })}
              />
            </Row>
            <Row
              label={t.mic}
              icon={<Mic weight="fill" />}
              permission={
                needsMic
                  ? { title: t.allowMic, action: requestMic, disabled: asking || live }
                  : undefined
              }
            >
              {mic}
            </Row>
            {needsMic && allowMic}
            <Row label={t.language} icon={<Languages weight="duotone" />}>
              {speech}
            </Row>
            <Row label={t.interface} icon={<Globe2 />}>
              <Pick
                label={t.interface}
                disabled={locked}
                search={t}
                options={interfaces}
                value={prefs.interfaceLanguage ?? 'auto'}
                choose={(id) => save({ interfaceLanguage: id === 'auto' ? null : (id as Locale) })}
              />
            </Row>
            <Row
              label={t.paste}
              icon={canAsk ? <ShieldCheck /> : <ClipboardPaste />}
              permission={canAsk ? { title: t.access, action: requestAccess } : undefined}
            >
              <Switch
                disabled={locked || wayland}
                value={prefs.paste && !wayland}
                label={t.paste}
                toggle={() => save({ paste: !prefs.paste })}
              />
            </Row>
            {canAsk && allow}
            <Row label={t.pushToTalk} icon={<HandTap weight="fill" />} note={t.hold}>
              <Switch
                label={t.pushToTalk}
                disabled={locked || fnHold}
                value={fnHold || prefs.pushToTalk}
                toggle={() => save({ pushToTalk: !prefs.pushToTalk })}
              />
            </Row>
            {mac && (
              <Row
                label={t.showInMenuBar}
                icon={<AppWindowIcon weight="fill" />}
                note={
                  !prefs.showInMenuBar && (
                    <>
                      <bdi>{t.open}</bdi> · Finder / Spotlight
                    </>
                  )
                }
              >
                <Switch
                  disabled={locked}
                  label={t.showInMenuBar}
                  value={prefs.showInMenuBar}
                  toggle={() => save({ showInMenuBar: !prefs.showInMenuBar })}
                />
              </Row>
            )}
          </div>
          <Subpages t={t} go={setTab} />
          <div className="setting-group maintenance">
            <Row label={t.updates} icon={<RefreshCw />}>
              <Switch
                value={prefs.updates}
                label={t.updates}
                toggle={() => save({ updates: !prefs.updates })}
              />
            </Row>
            <Row
              label={t.appUpdates}
              icon={<Download weight="bold" />}
              note={
                config.release && (
                  <span role="status">
                    <bdi>{config.release}</bdi> · {t.available}
                  </span>
                )
              }
            >
              <Switch
                value={prefs.appUpdates}
                label={t.appUpdates}
                toggle={() => save({ appUpdates: !prefs.appUpdates })}
              />
            </Row>
            {prefs.appUpdates && config.release && (
              <div className="app-actions">
                <button
                  className="link"
                  disabled={locked || !!edits.length}
                  onClick={() => native.restartToUpdate().catch(issue)}
                >
                  <RefreshCw />
                  {t.restart}
                </button>
              </div>
            )}
          </div>
          {mac && (
            <div className="setting-group app-actions">
              {!prefs.showInMenuBar && (
                <button
                  className="link"
                  disabled={locked}
                  onClick={() => native.transcribe().catch(issue)}
                >
                  <FileAudioIcon />
                  {t.file}
                </button>
              )}
              <button className="link" onClick={() => native.checkForUpdates().catch(issue)}>
                <RefreshCw />
                {t.check}
              </button>
              <button className="link" disabled={locked} onClick={() => native.quit().catch(issue)}>
                <PowerIcon />
                {t.quit}
              </button>
            </div>
          )}
          <Support t={t} copy={copy} version={config.version} />
        </section>
      )}
      {tab === 'shortbar' && (
        <BarSettings
          holding={prefs.pushToTalk || prefs.shortcut === 'Fn'}
          locale={locale}
          t={t}
          bar={prefs.shortbar}
          save={(shortbar) => save({ shortbar })}
          locked={locked}
        />
      )}
      {(tab === 'models' || tab === 'cache') && (
        <Storage
          mode={tab}
          portable={initial.portable}
          active={prefs.lang}
          t={t}
          locale={locale}
          locked={locked}
          install={setPending}
          sync={(installed) => setConfig((c) => ({ ...c, installed }))}
          issue={issue}
        />
      )}
      {notice && (
        <div
          key={notice.id}
          className="toast"
          role="status"
          data-copied={notice.message === 'copied'}
        >
          {notice.message === 'copied' && <Check />}
          {t[notice.message]}
        </div>
      )}
    </main>
  )
}

const snapshot = native.snapshot()
if (!meter) prepareStickers()
snapshot.then((initial) => {
  const root = createRoot(document.getElementById('root')!)
  const finish = (error?: unknown) => root.render(<App initial={initial} launchError={error} />)
  if (!meter && initial.startup) root.render(<Startup initial={initial} finish={finish} />)
  else finish()
})
