// Rasterise one row once. A moving lens compresses its columns, then folds
// individual scanlines back through the row to produce different echoes.
const width = 666,
  height = 90
function glyphs() {
  const tile = document.createElement('canvas')
  tile.width = width
  tile.height = height
  const ctx = tile.getContext('2d')!
  ctx.fillStyle = '#fff'
  for (let i = 0; i < 9; i++) {
    ctx.save()
    ctx.translate(74 * i, 0)
    if (i % 3 === 1) {
      ctx.fill(new Path2D('M17 76 V17 L66 5 V65 H60 V23 L23 32 V76 Z'))
      ctx.fill(new Path2D('M18 37 L66 25 V32 L18 44 Z'))
      for (const x of [13, 56]) {
        ctx.beginPath()
        ctx.ellipse(x, x === 13 ? 76 : 65, 13, 9, -0.45, 0, Math.PI * 2)
        ctx.fill()
      }
    } else {
      ctx.beginPath()
      ctx.ellipse(26, 73, 19, 12, -0.45, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillRect(38, 4, 6, 68)
      if (i % 3 === 0) ctx.fill(new Path2D('M43 4 C48 24 83 28 58 61 Q66 35 43 30 Z'))
    }
    ctx.restore()
  }
  return new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer)
}

// A complete period moves three repeated motifs. Opposite sampling
// directions make the middle row travel right while its neighbours move left.
export function rowShift(row: number, elapsed: number) {
  return Math.floor(((elapsed % 6080) * width) / 6080) * (row === 1 ? -1 : 1)
}

export function animateNotes(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const source = glyphs()
  const frame = ctx.createImageData(width, height)
  const pixels = new Uint32Array(frame.data.buffer)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const root = document.documentElement
  let request = 0,
    last = -Infinity
  const start = performance.now()
  function draw(now: number) {
    const still = motion.matches || root.dataset.reduce === 'true'
    if (!still) request = requestAnimationFrame(draw)
    if (now - last < 33 && !still) return
    last = now
    const phase = (2 * Math.PI * (now - start)) / 6080
    for (let row = 0; row < 3; row++) {
      if (still) pixels.set(source)
      else {
        const shift = rowShift(row, now - start)
        const angle = phase * 3 + row * 2.15 + 0.45 * Math.sin(phase)
        const center = width * (0.5 + 0.43 * Math.cos(angle))
        for (let x = 0; x < width; x++) {
          const d = (x - center) / 128
          const power = 1 / (1 + d * d)
          const u = x + power * (76 * d + 34 * Math.sin(4 * d + angle))
          const wave = Math.sin(x * 0.021 + angle)
          const bend = power * (36 + 27 * wave)
          const arc = Math.cos(x * 0.016 + angle) * 145
          const fold = 1.3 + power * 1.8
          const sweep = x + 124 * power * Math.sin(angle + x * 0.006)
          for (let y = 0; y < height; y++) {
            const t = y / height - 0.5
            // The bottom row stretches into repeated arcs. All sampling
            // wraps within the same line, leaving the gutters untouched.
            const sx =
              row === 2 ? sweep + 52 * t * wave : u + t * (bend * (row === 0 ? 1 : -2) - 12)
            const sy =
              row === 2
                ? y * fold + arc + 3 * Math.floor(y / 5)
                : y + bend * (row === 1 ? 2 : 1) * t + power * (x % 5)
            const ix = (Math.floor(sx) + shift + width * 2) % width
            const iy = (Math.floor(sy) + height) % height
            pixels[y * width + x] = source[iy * width + ix]
          }
        }
      }
      ctx!.putImageData(frame, 0, row * 123)
    }
  }
  function update() {
    cancelAnimationFrame(request)
    last = -Infinity
    if (!document.hidden) draw(performance.now())
  }
  const observer = new MutationObserver(update)
  observer.observe(root, { attributes: true, attributeFilter: ['data-reduce'] })
  motion.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
  update()
  return () => {
    cancelAnimationFrame(request)
    observer.disconnect()
    motion.removeEventListener('change', update)
    document.removeEventListener('visibilitychange', update)
  }
}
