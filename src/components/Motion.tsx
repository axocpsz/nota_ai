import { useEffect, useRef } from 'react'
import { animateNotes } from '../animations/kinetic'
import '../styles/motion.css'

export function NoteMotion() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current) return animateNotes(canvas.current)
  }, [])
  return <canvas aria-hidden className="note-motion" ref={canvas} width="666" height="336" />
}

export function ProjectMotion({ index }: { index: number }) {
  if (index === 1)
    return (
      <svg className="loader-wave" viewBox="0 0 220 140" aria-hidden>
        {Array.from({ length: 17 }, (_, i) => {
          const h = 12 + 98 * Math.sin((Math.PI * i) / 16) ** 2
          return (
            <path
              key={i}
              d={'M' + (14 + i * 12) + ' ' + (70 - h / 2) + 'v' + h}
              stroke={i === 8 ? 'var(--accent)' : 'currentColor'}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray=".01 11"
              style={{ animationDelay: -i * 0.075 + 's' }}
            />
          )
        })}
      </svg>
    )
  if (index === 2)
    return (
      <svg className="loader-dial" viewBox="-90 -90 180 180" aria-hidden>
        {[74, 56, 38].map((r, i) => (
          <circle
            key={r}
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            strokeLinecap="round"
            pathLength="48"
            strokeDasharray=".01 .99"
            style={{ animationDelay: -i * 0.37 + 's' }}
          />
        ))}
        <circle r="10" fill="var(--accent)" />
      </svg>
    )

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
    const points = document.createElement('i')
    points.className = 'led-cluster'
    lens.append(points)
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
      lens.classList.toggle('compact', r.width < 60)
      current = next
      if (
        document.documentElement.dataset.reduce === 'true' ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
      )
        return
      points.getAnimations().forEach((a) => a.cancel())
      points.animate(
        [
          { opacity: 0, scale: '.45' },
          { opacity: 1, scale: '1.2', offset: 0.65 },
          { opacity: 1, scale: '1' },
        ],
        { duration: 280, easing: 'ease-out' },
      )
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
