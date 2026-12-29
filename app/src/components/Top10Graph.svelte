<!-- A title's Top 10 run over the last 30 days in one country: rank (1 at the top) by day, one line per service, a
     gap where it left the chart. The country is the first in your country order (Settings) that
     the title has charted in; with no order set, the chart country you browse. Nothing renders
     when it charted in none of them.
     rankings: /titles/tmdb/{kind}/{id}/rankings → rankings [{ date, country, provider, rank }] -->
<script module>
  import { prefs } from '../lib/prefs.svelte.js'
  import { scope } from '../lib/scope.svelte.js'

  /** The countries the graph looks in, in order (the title page reserves room by it). */
  export function graphOrder() {
    const list = prefs.values.countries?.length ? prefs.values.countries : [scope.country, prefs.values.country].filter(Boolean)
    return [...new Set(list)]
  }
</script>

<script>
  import { providerName, countryName } from '../lib/scope.svelte.js'
  import { axisDay, dayLabel } from '../lib/dates.js'
  import { dayPoints, nearestIndex, stepIndex, tooltipSide } from '../lib/top10-graph.js'

  let { rankings = [] } = $props()

  const COLORS = ['var(--accent-yours)', '#8eb4f0', '#30d158', '#bf5af2', '#ffd60a', '#ff6482']
  const order = $derived(graphOrder())
  // The first country in your order the title charted in (in the 30 days asked for), in that order.
  const country = $derived(order.find((c) => rankings.some((r) => r.country === c)) ?? null)
  const rows = $derived(country ? rankings.filter((r) => r.country === country) : [])

  // A fixed, compact height; the width is the panel's, measured (a viewBox would grow tall on wide screens).
  let W = $state(320)
  const H = 112
  const PAD = { l: 26, r: 10, t: 8, b: 22 }
  const graph = $derived.by(() => {
    if (!rows.length) return null
    const days = [...new Set(rows.map((r) => r.date))].sort()
    const t0 = Date.parse(days[0])
    const t1 = Date.parse(days.at(-1))
    const span = Math.max(1, (t1 - t0) / 86400000)
    const x = (d) => PAD.l + ((Date.parse(d) - t0) / 86400000 / span) * (W - PAD.l - PAD.r)
    const y = (rank) => PAD.t + ((rank - 1) / 9) * (H - PAD.t - PAD.b)
    const xs = days.map(x)
    const providers = [...new Set(rows.map((r) => r.provider))]
    const lines = providers.map((p, i) => {
      const pts = rows.filter((r) => r.provider === p).sort((a, b) => a.date.localeCompare(b.date))
      // Break the line where a day is missing (it left the Top 10).
      let d = ''
      let prev = null
      for (const r of pts) {
        const gap = prev && (Date.parse(r.date) - Date.parse(prev.date)) / 86400000 > 1.5
        d += `${!prev || gap ? 'M' : 'L'}${x(r.date).toFixed(1)},${y(r.rank).toFixed(1)}`
        prev = r
      }
      const best = Math.min(...pts.map((r) => r.rank))
      return { provider: p, color: COLORS[i % COLORS.length], d, pts, best, days: pts.length }
    })
    const ticks = span <= 1 ? [days[0]] : [days[0], days[Math.floor(days.length / 2)], days.at(-1)].filter((v, i, a) => a.indexOf(v) === i)
    return { days, xs, lines, x, y, ticks, single: days.length === 1 }
  })

  // Active inspected day index: driven by pointer hover, tap/drag on touch, or arrow keys.
  let active = $state(null)
  let pinned = $state(false)
  let plotEl = $state(null)

  $effect(() => {
    // Reset inspection if the underlying country or days change.
    graph?.days
    active = null
    pinned = false
  })

  const inspected = $derived.by(() => {
    if (!graph || active == null || active < 0 || active >= graph.days.length) return null
    const date = graph.days[active]
    const pts = dayPoints(graph.lines, date)
    if (!pts.length) return null
    const x = graph.xs[active]
    const side = tooltipSide(x, W)
    const text = `${dayLabel(date)}: ${pts.map((p) => `${providerName(p.provider)} No. ${p.rank}`).join(', ')}`
    return { date, x, side, pts, text }
  })

  function pickAt(clientX) {
    if (!graph || !plotEl) return -1
    const rect = plotEl.getBoundingClientRect()
    return nearestIndex(graph.xs, clientX - rect.left)
  }

  function onpointermove(e) {
    if (!graph) return
    if (e.pointerType !== 'mouse' && !pinned) return
    const i = pickAt(e.clientX)
    if (i >= 0) active = i
  }

  function onpointerdown(e) {
    if (!graph) return
    const i = pickAt(e.clientX)
    if (i < 0) return
    if (e.pointerType !== 'mouse') {
      if (pinned && active === i) {
        pinned = false
        active = null
      } else {
        pinned = true
        active = i
      }
    } else {
      active = i
    }
  }

  function onpointerleave(e) {
    if (e.pointerType === 'mouse' && !pinned && document.activeElement !== plotEl) active = null
  }

  function onfocus() {
    if (graph && active == null) active = graph.days.length - 1
  }

  function onblur() {
    if (!pinned) active = null
  }

  function onkeydown(e) {
    if (!graph) return
    const next = stepIndex(active, graph.days.length, e.key)
    if (next === undefined) return
    e.preventDefault()
    active = next
    pinned = false
  }
</script>

{#if graph}
  <section class="panel pad t10g" aria-labelledby="t10g-h">
    <div class="ph">
      <h2 id="t10g-h">Top 10 in {countryName(country)}</h2>
      <span class="hint">Last 30 days{order.length > 1 ? ' · first country in your order it charted in' : ''}</span>
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="plot"
      bind:this={plotEl}
      bind:clientWidth={W}
      tabindex="0"
      role="group"
      aria-roledescription="interactive chart"
      aria-label="Daily Top 10 rank in {countryName(country)}: {graph.lines.map((l) => `${providerName(l.provider)} best No. ${l.best} over ${l.days} days`).join('; ')}. Use left and right arrow keys to inspect each day."
      {onpointermove}
      {onpointerdown}
      {onpointerleave}
      {onfocus}
      {onblur}
      {onkeydown}
    >
      <svg width={W} height={H} viewBox="0 0 {W} {H}" aria-hidden="true">
        {#each [1, 5, 10] as r}
          <line x1={PAD.l} x2={W - PAD.r} y1={graph.y(r)} y2={graph.y(r)} class="grid" />
          <text x={PAD.l - 8} y={graph.y(r) + 4} class="axis" text-anchor="end">{r}</text>
        {/each}
        {#each graph.ticks as d}
          <text x={graph.x(d)} y={H - 6} class="axis" text-anchor={d === graph.ticks[0] ? 'start' : d === graph.ticks.at(-1) ? 'end' : 'middle'}>{axisDay(d)}</text>
        {/each}
        {#if inspected}
          <line x1={inspected.x} x2={inspected.x} y1={PAD.t} y2={H - PAD.b} class="guide" />
        {/if}
        {#key country}
          {#each graph.lines as l (l.provider)}
            <path class="series-line" pathLength="1" d={l.d} fill="none" stroke={l.color} stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
            {#each l.pts as p (p.date)}
              {const hot = $derived(inspected?.date === p.date)}
              <circle
                class="series-pt"
                cx={graph.x(p.date)}
                cy={graph.y(p.rank)}
                r={hot ? 4.5 : graph.single ? 4 : 2.2}
                fill={l.color}
                stroke={hot ? 'var(--bg-surface)' : 'none'}
                stroke-width={hot ? 2 : 0}
              />
            {/each}
          {/each}
        {/key}
      </svg>
      {#if inspected}
        <div
          class={['tip', { left: inspected.side === 'left' }]}
          style:left="{inspected.side === 'right' ? Math.min(W - 8, inspected.x + 10) : Math.max(8, inspected.x - 10)}px"
          aria-hidden="true"
        >
          <span class="tip-d">{dayLabel(inspected.date)}</span>
          {#each inspected.pts as pt (pt.provider)}
            <span class="tip-r"><i style:background={pt.color}></i>{providerName(pt.provider)} <b class="num">No. {pt.rank}</b></span>
          {/each}
        </div>
      {/if}
      <span class="sr" aria-live="polite">{inspected?.text ?? ''}</span>
    </div>
    <ul class="legend">
      {#each graph.lines as l (l.provider)}
        <li><i style:background={l.color}></i>{providerName(l.provider)} <span class="hint num">best No. {l.best} · {l.days} {l.days === 1 ? 'day' : 'days'}</span></li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .t10g { gap: 10px; }
  .ph { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
  /* min-width 0: in the panel's grid the drawing must not set the column's width. */
  .plot { position: relative; width: 100%; min-width: 0; border-radius: 8px; touch-action: pan-y; cursor: crosshair; }
  svg { display: block; }
  .grid { stroke: var(--border-subtle); stroke-width: 1; }
  .series-line { stroke-dasharray: 1.02; stroke-dashoffset: 0; animation: line-draw 600ms var(--ease-out) both; }
  .series-pt { animation: pt-in var(--dur-base) var(--ease-out) 220ms both; }
  @keyframes line-draw { from { stroke-dashoffset: 1.02; } to { stroke-dashoffset: 0; } }
  @keyframes pt-in { from { opacity: 0; } to { opacity: 1; } }
  .guide { stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 3 3; }
  .axis { fill: var(--text-muted); font: 600 11px var(--font-sans); }
  .tip {
    position: absolute; top: 6px; z-index: 2; pointer-events: none;
    display: grid; gap: 2px; padding: 6px 10px; border-radius: 10px;
    border: 1px solid var(--border-subtle); background: color-mix(in srgb, var(--bg-elevated) 94%, transparent);
    box-shadow: 0 8px 22px rgb(0 0 0 / 0.32); font-size: 12.5px; line-height: 1.3; white-space: nowrap;
  }
  .tip.left { transform: translateX(-100%); }
  .tip-d { color: var(--text-muted); font-size: 11.5px; font-weight: 700; }
  .tip-r { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
  .tip-r i { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .tip-r b { color: var(--text-primary); font-weight: 700; }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; padding: 0; list-style: none; font-size: 13.5px; font-weight: 600; }
  .legend li { display: inline-flex; align-items: center; gap: 7px; }
  .legend i { width: 10px; height: 10px; border-radius: 50%; }
</style>
