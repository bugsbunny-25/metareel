<!-- Your year as a story (#/year/{year}): one idea on each page, turned by you with the buttons, the
     arrow keys, a click or a swipe. The last page makes a picture to share, drawn in this browser.
     A year with too little to tell opens on its numbers instead. -->
<script>
  import { untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import Poster from '../components/Poster.svelte'
  import EmptyPage from '../components/EmptyPage.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { library } from '../lib/library.svelte.js'
  import { duration, rollIn, rollOut } from '../lib/motion.js'
  import { navigate, redirect } from '../lib/router.svelte.js'
  import { session } from '../lib/session.svelte.js'
  import { toast } from '../lib/toast.svelte.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { drawYear, SHAPES, toBlob } from '../lib/year-canvas.js'
  import { storyPages, yearPicture } from '../lib/year-story.js'

  let { year } = $props()
  const thisYear = $derived(Number(currentDay().slice(0, 4)))

  let d = $state(null) // { year, before, rated, days }
  let error = $state('')
  let nonce = $state(0)
  $effect(() => {
    nonce
    const y = year
    const range = [`${y}-01-01`, `${y}-12-31`]
    return cached(`me:year-story:${y}`, async (signal) => {
      const [now, before, rated, calendar] = await Promise.all([
        api.statsYear(y, signal), api.statsYear(y - 1, signal).catch(() => null), ratedFilms(range, signal).catch(() => []), api.statsCalendar(...range, signal).catch(() => null),
      ])
      return { year: now, before, rated, days: calendar?.days ?? [] }
    }, { show: (r) => { d = r; error = '' }, fail: (err, { cached }) => { if (!cached) error = err.message } })
  })

  /** The year's rated film watches, newest first. */
  async function ratedFilms([from, to], signal) {
    const all = []
    for (let cursor; ; ) {
      const r = await api.diary({ kind: 'movie', rated: true, from, to, cursor, limit: 200 }, signal)
      all.push(...(r.watches ?? []))
      cursor = r.next_cursor
      if (!cursor) return all
    }
  }

  const posterOf = (t) => library.get(t.tmdb_kind, t.tmdb_id)?.poster_path ?? null
  const ready = $derived(!!d && (library.loaded || library.failed))
  const story = $derived(ready ? storyPages({ ...d, posterOf, soFar: year === thisYear }) : [])
  const facts = $derived(ready ? yearPicture(d.year, posterOf) : null)
  const pages = $derived(story.length ? [...story, { id: 'share', kicker: 'Yours to share', big: [`Your ${year}`], sub: '', posters: [] }] : [])
  // Too little to tell: straight to the numbers.
  $effect(() => { if (ready && !story.length && d.year.totals?.watches) untrack(() => redirect('/stats', year === thisYear ? {} : { year })) })

  let at = $state(0)
  let dir = $state(1)
  const page = $derived(pages[Math.min(at, pages.length - 1)] ?? null)
  function turn(by) {
    const to = at + by
    if (to < 0 || to >= pages.length) return
    dir = by
    at = to
  }
  const close = () => navigate('/you')
  function onkeydown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, select, textarea')) return
    if (e.key === 'ArrowRight') turn(1)
    else if (e.key === 'ArrowLeft') turn(-1)
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
  }
  // A click on the page itself turns it; a swipe does too, either way.
  let from = null
  function onclick(e) {
    if (e.target.closest('a, button, input, label, canvas')) return
    if (page.id !== 'share' && !String(getSelection() ?? '')) turn(e.clientX < innerWidth / 3 ? -1 : 1)
  }
  const onpointerdown = (e) => { from = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY } }
  function ontouchend(e) {
    const t = e.changedTouches[0]
    if (!from) return
    const dx = t.clientX - from.x
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - from.y) * 1.5) { e.preventDefault(); turn(dx < 0 ? 1 : -1) }
    from = null
  }

  // The picture
  let shape = $state('tall')
  let named = $state(false)
  let canvas = $state(null)
  let drawn = $state(false)
  let busy = $state(false)
  $effect(() => {
    if (!canvas || !facts) return
    const [el, want] = [canvas, { facts, year, shape, name: named ? session.user.username : '' }]
    let stale = false
    drawn = false
    // Drawn aside and copied over whole, so a change of shape never shows half a picture.
    const aside = document.createElement('canvas')
    drawYear(aside, want).then(() => {
      if (stale) return
      el.width = aside.width
      el.height = aside.height
      el.getContext('2d').drawImage(aside, 0, 0)
      drawn = true
    })
    return () => (stale = true)
  })
  const canShare = typeof navigator.canShare === 'function' && matchMedia('(pointer: coarse)').matches
  async function save() {
    busy = true
    try {
      const file = new File([await toBlob(canvas)], `metareel-${year}.png`, { type: 'image/png' })
      if (canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] })
      else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(file)
        a.download = file.name
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
        toast(`Saved ${file.name}.`)
      }
    } catch (err) {
      if (err.name !== 'AbortError') toast(`Couldn’t save the picture. ${err.message}`, 'error', { actions: [{ label: 'Retry', run: save }] })
    } finally {
      busy = false
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="story" {onclick} {onpointerdown} {ontouchend}>
  {#if error}
    <p class="alert" role="alert">Your year didn’t load. {error} <button type="button" class="btn-secondary" onclick={() => nonce++}>Retry</button></p>
  {:else if ready && !d.year.totals?.watches}
    <EmptyPage heading="Nothing logged in {year}" text="Your year fills in as you log films and episodes." action={{ label: 'Back to You', href: '#/you' }} />
  {:else if page}
    <ol class="steps" aria-label="Page {at + 1} of {pages.length}">{#each pages as p, i (p.id)}<li class={{ on: i <= at }}><i></i></li>{/each}</ol>
    <div class="stage" aria-live="polite">
      {#key page.id}
        <section class={['page', { share: page.id === 'share' }]}>
          <div class="words" in:rollIn={{ up: dir, by: 28 }} out:rollOut={{ up: dir, by: 28 }}>
            <p class="kicker">{page.kicker}</p>
            <h1 class={{ long: page.big.join('').length > 16 }}>{#each page.big as line (line)}<span>{line}</span>{/each}</h1>
            {#if page.sub}<p class="sub">{page.sub}</p>{/if}
            {#if page.href}<a class="open" href={page.href}>Open its page</a>{/if}
            {#if page.id === 'share'}
              <div class="opts">
                <div class="seg" role="group" aria-label="Shape"><button type="button" aria-pressed={shape === 'tall'} onclick={() => (shape = 'tall')}>Tall</button><button type="button" aria-pressed={shape === 'square'} onclick={() => (shape = 'square')}>Square</button></div>
                <label><input type="checkbox" bind:checked={named} />Include my name</label>
                <button type="button" class="btn-primary" disabled={!drawn || busy} onclick={save}>{canShare ? 'Share picture' : 'Save picture'}</button>
                <p class="hint">Made in this browser. Nothing is uploaded, and prices and places are never on it.</p>
                <a href="#/stats{year === thisYear ? '' : `?year=${year}`}">See all the numbers</a>
              </div>
            {/if}
          </div>
          {#if page.id === 'share' && facts}
            <canvas bind:this={canvas} class={{ drawn }} width={SHAPES[shape].width * 3} height={SHAPES[shape].height * 3} style:aspect-ratio="{SHAPES[shape].width} / {SHAPES[shape].height}" aria-label="{named ? `${session.user.username}’s ` : ''}{year} in metareel. {facts.hours} {facts.hoursLabel}. {facts.numbers.map((n) => `${n.value} ${n.label}`).join('. ')}.{facts.most ? ` Most watched: ${facts.most}.` : ''}" in:fade={{ duration: duration('slow') }} out:fade={{ duration: duration('fast') }}></canvas>
          {:else if page.posters.length}
            <div class={['posters', { one: page.posters.length === 1 }]} aria-hidden="true" in:fade={{ duration: duration('slow') }} out:fade={{ duration: duration('fast') }}>
              {#each page.posters as p (p)}<span><Poster path={p} title="" width={page.posters.length === 1 ? 300 : 220} radius={14} size="w500" /></span>{/each}
            </div>
          {/if}
        </section>
      {/key}
    </div>
  {:else}
    <div class="stage" aria-busy="true" aria-label="Loading your year"></div>
  {/if}
  <footer>
    {#if at > 0 && page}<button type="button" class="btn-secondary" onclick={() => turn(-1)}>Back</button>{/if}
    {#if page && at < pages.length - 1}<button type="button" class="btn-primary" onclick={() => turn(1)}>Next</button>{/if}
    <button type="button" class="close" onclick={close}><span aria-hidden="true">✕</span> Close</button>
  </footer>
</div>

<style>
  .story { display: grid; grid-template-rows: auto 1fr auto; gap: 24px; min-height: 100dvh; padding: 28px var(--gutter); background: linear-gradient(150deg, color-mix(in srgb, var(--accent-yours) 20%, var(--bg-canvas)) 0, var(--bg-canvas) 58%); touch-action: pan-y; }
  .steps { grid-row: 1; display: flex; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .steps li { flex: 1; height: 4px; border-radius: 2px; background: var(--border-subtle); overflow: hidden; }
  .steps i { display: block; height: 100%; background: var(--accent-yours); transform: scaleX(0); transform-origin: left; transition: transform var(--dur-slow) var(--ease-out); }
  .steps .on i { transform: none; }
  .stage { grid-row: 2; display: grid; min-height: 0; }
  .page { grid-area: 1 / 1; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 40px; width: 100%; max-width: 1200px; margin: 0 auto; min-width: 0; }
  .words { display: grid; gap: 14px; justify-items: start; min-width: 0; }
  p { margin: 0; }
  .kicker { color: var(--text-muted); font: 700 13px/1.2 var(--font-sans); letter-spacing: 0.08em; text-transform: uppercase; }
  h1 { display: grid; margin: 0; font: 700 clamp(52px, 8.4vw, 112px)/1 var(--font-display); letter-spacing: -0.03em; overflow-wrap: anywhere; text-wrap: balance; }
  h1.long { font-size: clamp(38px, 5.4vw, 72px); line-height: 1.06; }
  .sub { max-width: 34ch; font-size: clamp(18px, 1.7vw, 22px); line-height: 1.4; }
  .open { color: var(--text-muted); }
  .posters { display: flex; }
  .posters span { border-radius: 14px; box-shadow: var(--shadow-art); }
  .posters:not(.one) span + span { margin-left: -100px; }
  canvas { justify-self: end; height: min(66vh, 640px); max-width: 100%; border-radius: var(--radius-hero); background: var(--bg-surface); opacity: 0.4; transition: opacity var(--dur-base) var(--ease-out); }
  canvas.drawn { opacity: 1; }
  .opts { display: grid; justify-items: start; gap: 14px; margin-top: 8px; }
  .opts label { display: inline-flex; align-items: center; gap: 10px; min-height: 32px; font-size: 16px; cursor: pointer; }
  .opts input { width: 20px; height: 20px; accent-color: var(--accent-yours); }
  .opts .hint { max-width: 40ch; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 32px; padding: 0 16px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  footer { grid-row: 3; display: flex; align-items: center; gap: 8px; min-height: 44px; }
  .close { margin-left: auto; min-height: 44px; padding: 0 8px; border: 0; background: none; color: var(--text-muted); font: 600 15px/1 var(--font-sans); cursor: pointer; }
  .close:hover { color: var(--text-primary); }
  @media (max-width: 720px) {
    .page { grid-template-columns: minmax(0, 1fr); align-content: center; gap: 28px; }
    .posters { order: -1; }
    .posters :global(.poster) { width: 150px !important; }
    .posters.one :global(.poster) { width: 200px !important; }
    .posters:not(.one) span + span { margin-left: -70px; }
    canvas { justify-self: center; height: min(46vh, 420px); order: -1; }
    .story { padding-bottom: max(20px, env(safe-area-inset-bottom)); }
  }
</style>
