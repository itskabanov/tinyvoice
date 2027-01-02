import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import {
  ArrowsOutCardinalIcon,
  ArrowCounterClockwiseIcon,
  CheckIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react'
import {
  duration,
  languageFlag,
  languageName,
  native,
  type Bar,
  type BarSize,
  type Strings,
  type Recording,
} from './native'
import { Levels, WaveMark, useWaveMotion } from './Wave'

const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null
function segments(text: string) {
  return segmenter ? Array.from(segmenter.segment(text), (p) => p.segment) : text.split(/(\s+)/)
}

export const VoiceText = memo(function VoiceText({ text }: { text: string }) {
  const root = useRef<HTMLSpanElement>(null)
  const tail = text.length > 400 ? text.slice(-400).replace(/^[^ ]{1,30} /, '') : text
  const previous = useRef('')
  useLayoutEffect(() => {
    const el = root.current!
    el.scrollTop = el.scrollHeight
    const old = previous.current
    previous.current = tail
    let overlap = Math.min(old.length, tail.length)
    while (overlap > 0 && !tail.startsWith(old.slice(-overlap))) overlap--
    let prefix = 0
    while (prefix < Math.min(old.length, tail.length) && tail[prefix] === old[prefix]) prefix++
    const stable = Math.max(overlap, prefix)
    const incoming = el.querySelectorAll<HTMLSpanElement>('span:not([data-shown])')
    let order = 0
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    incoming.forEach((word) => {
      word.dataset.shown = 'true'
      if (Number(word.dataset.end) <= stable) return
      const i = order++
      if (!reduced && word.animate)
        word.animate(
          [
            { opacity: 0, transform: 'translateY(5px)', filter: 'blur(3px)' },
            { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' },
          ],
          {
            duration: 290,
            delay: Math.min(i * 42, 220),
            fill: 'backwards',
            easing: 'cubic-bezier(.23,.82,.27,1)',
          },
        )
    })
  }, [tail])
  let end = 0
  return (
    <span className="voice-text" ref={root} dir="auto">
      {segments(tail).map((word, i) => {
        end += word.length
        return word.trim() ? (
          <span data-end={end} key={i + '-' + word}>
            {word}
          </span>
        ) : (
          word
        )
      })}
    </span>
  )
})

export function Meter({
  state,
  t,
  size,
  locale,
  demo = false,
}: {
  state: Recording
  t: Strings
  size: BarSize
  locale: string
  demo?: boolean
}) {
  const listening = state.phase === 'listening'
  const large = size === 'large'
  const inline = size === 'compact'
  const active = state.phase !== 'idle'
  const motion = useWaveMotion(state, active)
  const status = state.phase === 'idle' ? '' : t[state.phase]
  const compact = size === 'small' || inline
  const last = useRef(state)
  useLayoutEffect(() => {
    if (active) last.current = state
  }, [active, state])
  const { text, seconds, holding } = active ? state : last.current
  const minimal = inline && holding
  const track = Boolean(minimal && listening && !demo)
  const [hovered, setHovered] = useState(false)
  useEffect(() => {
    if (!track) return
    let stopped = false
    let timer: number | undefined
    async function sample() {
      const inside = await native.meterHovered().catch(() => false)
      if (stopped) return
      setHovered(inside)
      timer = window.setTimeout(sample, 80)
    }
    void sample()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      setHovered(false)
    }
  }, [track])
  const language = state.lang || last.current.lang
  const languageLabel = useMemo(
    () => language && languageName(language, locale),
    [language, locale],
  )
  const caption = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const line = caption.current
    if (!line) return
    function followEnd(el: HTMLDivElement) {
      const rtl = getComputedStyle(el).direction === 'rtl'
      el.scrollLeft = rtl ? -el.scrollWidth : el.scrollWidth
      el.style.maskImage =
        el.scrollWidth > el.clientWidth
          ? `linear-gradient(to ${rtl ? 'left' : 'right'}, transparent, black 14px)`
          : ''
    }
    followEnd(line)
    const resize = new ResizeObserver(() => followEnd(line))
    resize.observe(line)
    return () => resize.disconnect()
  }, [text, size, status])
  const controls = (
    <>
      <button
        className="icon"
        aria-label={t.cancel}
        tabIndex={demo ? -1 : 0}
        onClick={() => !demo && native.toggle(true)}
      >
        <XIcon weight="bold" />
      </button>
      <Levels motion={motion} compact={compact} />
      {inline && (
        <div className="inline-caption" dir="auto" ref={caption}>
          {text || status}
        </div>
      )}
      {size !== 'small' && <time>{duration(seconds)}</time>}
      {!inline && language && (
        <span className="flag bar-flag" role="img" title={languageLabel} aria-label={languageLabel}>
          {languageFlag(language)}
        </span>
      )}
      <button
        className={'icon state-icon' + (listening ? '' : ' processing')}
        aria-label={listening ? t.stop : status}
        disabled={!listening}
        tabIndex={demo ? -1 : 0}
        onClick={() => !demo && native.toggle()}
      >
        <StopIcon className="stop" weight="fill" />
        <WaveMark />
      </button>
    </>
  )
  return (
    <div
      role="status"
      aria-label={status || undefined}
      data-holding={minimal || undefined}
      data-demo={demo || undefined}
      data-over={track && hovered || undefined}
      data-phase={state.phase}
      data-result={Boolean(!active && state.message)}
      data-copied={!active && state.message === 'copied'}
      dir="ltr"
      className={'pill ' + size + (large ? ' expanded' : '')}
      onMouseDown={(e) => {
        if (!demo && !inline && e.button === 0 && !(e.target as Element).closest('button')) {
          e.preventDefault()
          void native.drag().catch(() => {})
        }
      }}
    >
      {large && (
        <div className="bar-caption" aria-hidden={!active}>
          {text ? <VoiceText text={text} /> : <span dir="auto">{status}</span>}
        </div>
      )}
      <div className="bar-strip" inert={!active} aria-hidden={!active}>
        {controls}
      </div>
      {!active && state.message && (
        <span className="receipt" dir="auto">
          {state.message === 'copied' && <CheckIcon weight="bold" />}
          {t[state.message]}
        </span>
      )}
    </div>
  )
}

const variants: BarSize[] = ['small', 'medium', 'large', 'compact']
const clamp = (x: number) => Math.min(1, Math.max(0, x))
type Point = { x: number; y: number }
const center = { x: 0.5, y: 0.92 }

function Demo({ size, t, locale, holding }: { holding: boolean; size: BarSize; t: Strings; locale: string }) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let timer = 0
    function start() {
      window.clearInterval(timer)
      if (reduced.matches) setTick(-1)
      else {
        setTick(0)
        timer = window.setInterval(() => setTick((v) => (v + 1) % 112), 70)
      }
    }
    start()
    reduced.addEventListener('change', start)
    return () => {
      window.clearInterval(timer)
      reduced.removeEventListener('change', start)
    }
  }, [])
  const text = segments(t.sample)
  const sample =
    tick < 0 ? t.sample : text.slice(0, Math.ceil((text.length * (tick + 1)) / 62)).join('')
  const state: Recording = {
    holding,
    phase: 'listening',
    text: sample,
    message: '',
    level: 0,
    seconds: tick < 0 ? 4 : Math.floor(tick * 0.07),
    lang: locale,
  }
  return <Meter t={t} locale={locale} state={state} size={size} demo />
}

export function BarSettings({
  holding,
  bar,
  t,
  locale,
  save,
  locked,
}: {
  holding: boolean
  bar: Bar
  t: Strings
  locale: string
  save: (bar: Bar) => void
  locked: boolean
}) {
  const [local, setLocal] = useState<Point>()
  const from = useRef<{ start: Point; pos: Point; free: Point; end: Point } | undefined>(undefined)
  const docked = bar.size === 'compact'
  const current = docked ? { x: 0.5, y: 0 } : (local ?? bar.position ?? center)
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || locked || docked || !e.isPrimary) return
    const el = e.currentTarget
    const box = el.parentElement!.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    from.current = {
      start: { x: e.clientX, y: e.clientY },
      pos: current,
      free: { x: Math.max(1, box.width - rect.width), y: Math.max(1, box.height - rect.height) },
      end: current,
    }
    el.setPointerCapture(e.pointerId)
    setLocal(current)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const drag = from.current
    if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    drag.end = {
      x: clamp(drag.pos.x + (e.clientX - drag.start.x) / drag.free.x),
      y: clamp(drag.pos.y + (e.clientY - drag.start.y) / drag.free.y),
    }
    setLocal(drag.end)
  }
  function finish(commit: boolean) {
    const drag = from.current
    from.current = undefined
    setLocal(undefined)
    if (commit && drag && !locked && drag.end !== drag.pos) save({ ...bar, position: drag.end })
  }
  return (
    <section className="page bar-page">
      <div className="heading">
        <h1>{t.shortbar}</h1>
        <button
          className="link"
          disabled={locked || docked || !bar.position}
          onClick={() => save({ ...bar, position: null })}
        >
          <ArrowCounterClockwiseIcon />
          {t.reset}
        </button>
      </div>
      <div className="bar-choice" role="group" aria-label={t.shortbar}>
        {variants.map((size) => (
          <button
            key={size}
            aria-pressed={bar.size === size}
            disabled={locked}
            onClick={() => save({ ...bar, size })}
          >
            <i className={'bar-shape ' + size} />
            {t[size]}
          </button>
        ))}
      </div>
      <div className="landscape" dir="ltr">
        <div className={docked ? 'demo-area docked' : 'demo-area'}>
          <div
            className="demo-drag"
            role="group"
            tabIndex={docked ? -1 : 0}
            aria-label={docked ? t.shortbar : t.drag}
            style={{
              left: current.x * 100 + '%',
              top: current.y * 100 + '%',
              transform: 'translate(' + -current.x * 100 + '%,' + -current.y * 100 + '%)',
            }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={() => finish(true)}
            onPointerCancel={() => finish(false)}
            onLostPointerCapture={() => finish(false)}
            onKeyDown={(e) => {
              const dirs: Record<string, number[]> = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              }
              const dir = dirs[e.key]
              if (locked || docked || !dir) return
              e.preventDefault()
              save({
                ...bar,
                position: {
                  x: clamp(current.x + dir[0] * 0.05),
                  y: clamp(current.y + dir[1] * 0.05),
                },
              })
            }}
          >
            <div aria-hidden="true" inert>
              <Demo holding={holding} t={t} locale={locale} key={bar.size} size={bar.size} />
            </div>
          </div>
        </div>
      </div>
      {!docked && (
        <p className="bar-hint">
          <ArrowsOutCardinalIcon weight="bold" />
          {t.drag}
        </p>
      )}
    </section>
  )
}
