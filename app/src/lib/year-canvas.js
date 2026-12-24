// Draws the picture of your year on a canvas (docs/design/app-spec.html, Your year): always dark and
// at one size, laid out like the phone's (mobile/src/components/YearPicture.tsx) at 360 points wide.
export const SHAPES = { tall: { width: 360, height: 640 }, square: { width: 360, height: 360 } }
const SCALE = 3
const C = { surface: '#161618', elevated: '#222225', text: '#f5f5f7', muted: '#a1a1a8', yours: '#ff8a4c' }
const DISPLAY = "'Source Serif 4 Variable', Georgia, serif", SANS = "'Source Sans 3', system-ui, sans-serif"

// Its own address, so the browser doesn't reuse a copy it loaded without CORS (it would taint the canvas).
const load = (path) => new Promise((resolve) => {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => resolve(img)
  img.onerror = () => resolve(null)
  img.src = `https://image.tmdb.org/t/p/w500${path}?picture`
})

/** facts: yearPicture(). Resolves once every poster is on it (one that can't load leaves its box). */
export async function drawYear(canvas, { facts, year, name, shape }) {
  const { width, height } = SHAPES[shape]
  const tall = shape === 'tall'
  const [posters] = await Promise.all([Promise.all(facts.posters.map(load)), document.fonts?.load?.(`700 60px ${DISPLAY}`), document.fonts?.load?.(`600 13px ${SANS}`)])
  canvas.width = width * SCALE
  canvas.height = height * SCALE
  const g = canvas.getContext('2d')
  g.scale(SCALE, SCALE)
  g.fillStyle = C.surface
  g.fillRect(0, 0, width, height)
  const wash = g.createLinearGradient(width * 0.4, 0, width * 0.6, height)
  for (const [at, a] of [[0, 0.25], [0.38, 0.08], [0.7, 0]]) wash.addColorStop(at, `rgb(255 138 76 / ${a})`)
  g.fillStyle = wash
  g.fillRect(0, 0, width, height)

  const pad = tall ? 28 : 24, room = width - pad * 2, gap = 8
  g.textBaseline = 'alphabetic'
  /** Text at a baseline, made smaller until it fits, then cut. */
  const write = (text, x, y, weight, size, family, colour, max = room, spacing = '0px') => {
    g.fillStyle = colour
    g.letterSpacing = spacing
    let s = size
    do g.font = `${weight} ${s}px ${family}`
    while (g.measureText(text).width > max && --s > size * 0.6)
    let out = text
    while (g.measureText(out).width > max && out.length > 1) out = `${out.slice(0, -2).trimEnd()}…`
    g.fillText(out, x, y)
    g.letterSpacing = '0px'
  }
  write((name ? `${name}’s ${year} in metareel` : `${year} in metareel`).toUpperCase(), pad, pad + 12, 600, 13, SANS, C.yours, room, '0.8px')
  const big = tall ? 72 : 60
  write(facts.hours, pad, pad + 16 + big * 0.86, 700, big, DISPLAY, C.text)
  const under = pad + 16 + big * 0.86 + 25
  write(facts.hoursLabel, pad, under, 600, 18, DISPLAY, C.text)

  const box = (img, x, y, w) => {
    const h = w * 1.5
    g.save()
    g.beginPath()
    g.roundRect(x, y, w, h, 8)
    g.clip()
    g.fillStyle = C.elevated
    g.fillRect(x, y, w, h)
    if (img) g.drawImage(img, x, y, w, h)
    g.restore()
  }
  const foot = height - pad
  const numbersAt = foot - (facts.most ? (tall ? 32 : 26) : 0)
  // The posters stand in the middle of what's left.
  const top = under + 6, bottom = numbersAt - 46
  const n = posters.length
  if (n) {
    if (tall && n === 4) {
      const small = (room - gap - (gap * 2) / 1.5) / 4, large = room - gap - small
      const y = top + (bottom - top - large * 1.5) / 2
      box(posters[0], pad, y, large)
      posters.slice(1).forEach((p, i) => box(p, pad + large + gap, y + i * (small * 1.5 + gap), small))
    } else {
      const w = tall ? Math.min((room - gap * (n - 1)) / n, 200) : Math.min((room - gap * 3) / 4, (bottom - top) / 1.5)
      const y = top + (bottom - top - w * 1.5) / 2
      posters.forEach((p, i) => box(p, pad + i * (w + gap), y, w))
    }
  }
  const col = room / Math.max(1, facts.numbers.length)
  facts.numbers.forEach((x, i) => {
    write(x.value, pad + i * col, numbersAt - 18, 700, 24, DISPLAY, C.text, col - 6)
    write(x.label, pad + i * col, numbersAt, 600, 13, SANS, C.muted, col - 6)
  })
  if (facts.most) write(`Most watched: ${facts.most}`, pad, foot, 400, 14, SANS, C.muted)
}

export const toBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the picture couldn’t be made'))), 'image/png'))
