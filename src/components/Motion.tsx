import { useEffect, useRef } from 'react'
import { animateNotes } from '../animations/kinetic'
import cassette from '../../assets/images/cassette.svg'
import '../styles/motion.css'

function Glyph({ type }: { type: number }) {
  return (
    <svg viewBox="0 0 64 72" aria-hidden fill="currentColor">
      {type === 1 ? (
        <>
          <path d="M14 54V14l41-9v40h-4V17l-33 7v30Z" />
          <ellipse cx="9" cy="55" rx="10" ry="7" transform="rotate(-25 9 55)" />
          <ellipse cx="46" cy="46" rx="10" ry="7" transform="rotate(-25 46 46)" />
        </>
      ) : (
        <>
          <ellipse cx="24" cy="55" rx="14" ry="9" transform="rotate(-28 24 55)" />
          <path d="M33 53V6h4v47Z" />
          {type === 0 && <path d="M36 6q2 8 11 15q14 11 0 27q6-15-3-20l-8-4Z" />}
        </>
      )}
    </svg>
  )
}

export function Cassette({ open }: { open: () => void }) {
  return (
    <button className="cassette" aria-label="Импортировать запись" onClick={open}>
      <span className="cassette-stage" aria-hidden>
        {[0, 1, 2].map((n) => (
          <span className="music-card" key={n}>
            <svg viewBox="0 0 100 130">
              <path d="M9 10h22m42 0h18M9 115h82" stroke="currentColor" strokeWidth="1.3" />
              <circle cx="50" cy="10" r="2" fill="currentColor" />
              <g transform="translate(24 11) scale(.52)">
                <Glyph type={n} />
              </g>
              <path d="M9 98h82M9 103h82M9 108h82" stroke="currentColor" opacity=".35" />
            </svg>
          </span>
        ))}
        <span className="cassette-body">
          <img src={cassette} alt="" />
        </span>
      </span>
    </button>
  )
}

export function NoteMotion() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current) return animateNotes(canvas.current)
  }, [])
  return <canvas aria-hidden className="note-motion" ref={canvas} width="768" height="432" />
}

export function Atom() {
  return (
    <div className="atom" aria-hidden>
      {[0, 60, 120].map((a) => (
        <span key={a} style={{ transform: 'rotate(' + a + 'deg)' }}>
          <i />
        </span>
      ))}
    </div>
  )
}

// One shared lens per active toolbar. No animation loop, no React render on pointer move.
export function GlassNavigation() {
  useEffect(() => {
    const lens = document.createElement('span')
    lens.className = 'nav-lens'
    lens.setAttribute('aria-hidden', 'true')
    let current: HTMLElement | null = null
    function clear() {
      lens.remove()
      current = null
    }
    function move(event: Event) {
      const el = event.target
      const next =
        el instanceof Element
          ? el.closest<HTMLElement>(
              'button.tool:not(:disabled), .segments button:not(:disabled), .models-button',
            )
          : null
      const bar = next?.closest<HTMLElement>(
        '.transport,.workspace-bar,.segments,.home nav,.mixer header',
      )
      if (!next || !bar) {
        if (el !== lens.parentElement) clear()
        return
      }
      if (next === current) return
      if (bar !== lens.parentElement) {
        clear()
        bar.append(lens)
      }
      const r = next.getBoundingClientRect(),
        parent = bar.getBoundingClientRect()
      const before = current?.getBoundingClientRect()
      Object.assign(lens.style, {
        left: r.left - parent.left + bar.scrollLeft - bar.clientLeft + 'px',
        top: r.top - parent.top + bar.scrollTop - bar.clientTop + 'px',
        width: r.width + 'px',
        height: r.height + 'px',
      })
      current = next
      if (
        document.documentElement.dataset.reduce === 'true' ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
      )
        return
      const dx = before ? before.left + before.width / 2 - r.left - r.width / 2 : 0
      lens.getAnimations().forEach((a) => a.cancel())
      lens.animate(
        [
          {
            transform:
              'translateX(' + dx + 'px) scale(' + (before ? before.width / r.width : 0.8) + ',.92)',
            opacity: before ? 1 : 0,
          },
          {
            transform:
              'translateX(' +
              dx * 0.35 +
              'px) scale(' +
              (1 + Math.min(0.6, Math.abs(dx) / 180)) +
              ',.86)',
            offset: 0.42,
          },
          { transform: 'scale(.96,1.04)', offset: 0.77 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: before ? 285 : 145, easing: 'cubic-bezier(.22,.62,.34,1)' },
      )
    }
    function leave(event: Event) {
      if (event.target === current && !(event as FocusEvent).relatedTarget) clear()
    }
    document.addEventListener('pointerover', move)
    document.addEventListener('focusin', move)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusout', leave)
    window.addEventListener('resize', clear)
    return () => {
      clear()
      document.removeEventListener('pointerover', move)
      document.removeEventListener('focusin', move)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusout', leave)
      window.removeEventListener('resize', clear)
    }
  }, [])
  return null
}
