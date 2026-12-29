<!-- Movies (#/movies?seg=towatch|upcoming): films from your library. To watch: out already and on
     your watchlist, in watchlist order (logging a film takes it off; a film put back on the
     watchlist to see again is listed again), the same rule as mobile. Upcoming: not out yet, by
     month of first release. As a list or a poster grid; the segment and the view are remembered
     in this browser (as on mobile). "On my services" narrows To watch to films streaming on a
     service you pay for in your country (the watchlist insights call, made only while it's on).
     The Watchlist page has where each one streams. -->
<script>
  import EmptyPage from '../components/EmptyPage.svelte'
  import { search } from '../lib/search.svelte.js'
  import Poster from '../components/Poster.svelte'
  import Icon from '../components/Icon.svelte'
  import Mark from '../components/Mark.svelte'
  import Roll from '../components/Roll.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import TitleMenu from '../components/TitleMenu.svelte'
  import { library, libKey } from '../lib/library.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { remembered } from '../lib/remember.svelte.js'
  import { tabScroll } from '../lib/tab-scroll.js'
  import { daysUntil, dayLabel, hm } from '../lib/dates.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { api } from '../lib/api.js'
  import { SvelteMap } from 'svelte/reactivity'
  import { fromAction } from 'svelte/attachments'
  import { Held } from '../lib/held.svelte.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { arrive, leave, settle, fold, unfold, easeHeight, wait, LOG_HOLD } from '../lib/motion.js'
  import { stars } from '../lib/rows.js'
  import { scope, countryName } from '../lib/scope.svelte.js'

  let { onlog } = $props()

  const savedSeg = remembered('tabs.movies.segment', 'towatch', ['towatch', 'upcoming'])
  const view = remembered('tabs.movies.view', 'list', ['list', 'grid'])
  // To watch: in the order added (your watchlist order), or by release date (the film's main release).
  const sort = remembered('tabs.movies.sort', 'added', ['added', 'latest', 'earliest'])
  const SORTS = [['added', 'Added'], ['latest', 'Latest release'], ['earliest', 'Earliest release']]
  // To watch, only what's streaming on the services you pay for.
  const onMine = remembered('tabs.movies.onmine', 'off', ['off', 'on'])
  const seg = $derived(route.query.seg === 'towatch' || route.query.seg === 'upcoming' ? route.query.seg : savedSeg.value)
  // Each segment keeps its own scroll position.
  const switchTab = tabScroll()
  function pickSeg(v) {
    switchTab(seg, v, () => {
      savedSeg.value = v
      setQuery({ seg: v }, { replace: true })
    })
  }

  const today = $derived(currentDay())
  // Films just logged from here: { t (its row as it was), at, saving, rating }. The row stays where
  // it was, with its tick and stars, long enough to read them, and then leaves.
  const sent = new SvelteMap()
  const movies = $derived.by(() => {
    const all = [...library.byKey.values()].filter((t) => t.tmdb_kind === 'movie').map((t) => sent.get(t.tmdb_id)?.t ?? t)
    const out = (t) => !t.release_date || t.release_date <= today
    const byAdded = (a, b) => (a.watchlist_position ?? 1e9) - (b.watchlist_position ?? 1e9) || (b.created_at ?? '').localeCompare(a.created_at ?? '')
    // Undated films go last either way.
    const byRelease = (dir) => (a, b) => (!a.release_date ? 1 : !b.release_date ? -1 : dir * a.release_date.localeCompare(b.release_date)) || byAdded(a, b)
    const toWatch = all
      .filter((t) => t.status === 'watchlist' && out(t))
      .sort(sort.value === 'latest' ? byRelease(-1) : sort.value === 'earliest' ? byRelease(1) : byAdded)
    const upcoming = all
      .filter((t) => !out(t) && t.status !== 'dropped' && t.status !== 'not_interested')
      .sort((a, b) => a.release_date.localeCompare(b.release_date))
    return { toWatch, upcoming, minutes: toWatch.reduce((n, t) => n + (t.runtime || 0), 0) }
  })

  // { keys, services } once loaded: the films on one of your services, and how many services you've set.
  const insights = new Held()
  const mine = $derived(insights.value)
  const filtering = $derived(onMine.value === 'on')
  $effect(() => {
    if (seg !== 'towatch' || !filtering) return
    const country = scope.country
    return insights.load(`me:watchlist-insights:${country}:30:mine`, (signal) => api.watchlistInsights(country, { days: 30, services: 'mine', signal }), (r) => ({
      keys: new Set((r.streaming_now ?? []).filter((s) => s.on_my_services).map((s) => libKey(s.tmdb_kind, s.tmdb_id))),
      services: (r.my_services ?? []).length,
    }))
  })
  // Until the services have been checked, every film stays on screen.
  const narrowed = $derived(filtering && !!mine)
  const shown = $derived(narrowed ? movies.toWatch.filter((t) => mine.keys.has(libKey('movie', t.tmdb_id))) : movies.toWatch)
  const shownMinutes = $derived(shown.reduce((n, t) => n + (t.runtime || 0), 0))

  const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
  const months = $derived.by(() => {
    const groups = []
    for (const t of movies.upcoming) {
      const key = t.release_date.slice(0, 7)
      if (groups.at(-1)?.key !== key) groups.push({ key, title: MONTH.format(new Date(`${key}-15T12:00:00`)), items: [] })
      groups.at(-1).items.push(t)
    }
    return groups
  })
  const countdown = (date) => {
    const n = daysUntil(date, today)
    return n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 60 ? `${n} days` : dayLabel(date)
  }
  const year = (d) => d?.slice(0, 4) ?? ''
  const meta = (t) => [year(t.release_date), t.runtime ? hm(t.runtime) : ''].filter(Boolean).join(' · ')
  const log = (t) => {
    if (sent.has(t.tmdb_id)) return
    onlog({
      kind: 'movie', id: t.tmdb_id, name: t.title, poster: t.poster_path,
      onsent: (w) => sent.set(t.tmdb_id, { t, at: Date.now(), saving: true, rating: w.rating }),
      onfailed: () => sent.delete(t.tmdb_id),
      onsaved: async () => {
        const mark = sent.get(t.tmdb_id)
        if (!mark) return
        sent.set(t.tmdb_id, { ...mark, saving: false })
        await wait(Math.max(0, mark.at + LOG_HOLD - Date.now()))
        sent.delete(t.tmdb_id)
      },
    })
  }
  const waiting = listMotion(() => shown.map((t) => t.tmdb_id), () => `${sort.value}:${view.value}:${narrowed}`)
  const coming = listMotion(() => movies.upcoming.map((t) => t.tmdb_id), () => view.value)
  const summary = $derived(
    seg === 'towatch'
      ? shown.length ? `${shown.length} film${shown.length === 1 ? '' : 's'}${shownMinutes ? ` · about ${hm(shownMinutes)}` : ''} to watch${narrowed ? ' on your services' : ''}` : ''
      : movies.upcoming.length ? `${movies.upcoming.length} coming · next: ${movies.upcoming[0].title}, ${dayLabel(movies.upcoming[0].release_date)}` : '',
  )
</script>

<div class="page">
  <header class="head">
    <h1>Movies</h1>
    <div class="tabs" role="tablist" aria-label="To watch or upcoming">
      <button role="tab" aria-selected={seg === 'towatch'} onclick={() => pickSeg('towatch')}>To watch</button>
      <button role="tab" aria-selected={seg === 'upcoming'} onclick={() => pickSeg('upcoming')}>Upcoming</button>
    </div>
    <a class="more" href="#/watchlist">Watchlist and where to stream</a>
    <div class="seg view" role="group" aria-label="View">
      <button aria-pressed={view.value === 'list'} aria-label="List" title="List" onclick={() => (view.value = 'list')}><Icon name="list" size={16} /></button>
      <button aria-pressed={view.value === 'grid'} aria-label="Grid" title="Grid" onclick={() => (view.value = 'grid')}><Icon name="grid" size={16} /></button>
    </div>
  </header>

  <div class="bar2">
    {#if summary}<p class="hint sum num"><RollCounts text={summary} /></p>{/if}
    {#if seg === 'towatch'}
      <button class="chip mine" aria-pressed={filtering} onclick={() => (onMine.value = filtering ? 'off' : 'on')}>On my services</button>
      <label class="sortby">Sort
        <select value={sort.value} onchange={(e) => (sort.value = e.currentTarget.value)}>
          {#each SORTS as [v, label]}<option value={v}>{label}</option>{/each}
        </select>
      </label>
    {/if}
  </div>

  {#if !library.loaded}
    <div class="skeleton" style="height:320px" aria-busy="true" aria-label="Loading"></div>
  {:else if seg === 'towatch'}
    {#if !movies.toWatch.length}
      <EmptyPage heading="Nothing waiting" text="Films on your watchlist wait here once they’re out." art="movie" action={{ label: 'Find a film', onclick: () => (search.open = true) }} arrives={seg === 'towatch'} />
    {:else if filtering && insights.error}
      <p class="hint">Couldn’t check where these stream ({insights.error}). <button class="link" onclick={() => (onMine.value = 'off')}>Show every film</button></p>
    {:else if narrowed && !mine.services}
      <EmptyPage heading="Which services do you pay for?" text="Pick them once, and this shows the films on your watchlist you can watch without paying for anything else." action={{ label: 'Pick your services', href: '#/discover?tab=services' }} />
    {:else if !shown.length}
      <EmptyPage heading="None on your services" text="No film on your watchlist is streaming on them in {countryName(scope.country)} right now." action={{ label: 'Show every film', onclick: () => (onMine.value = 'off') }} />
    {:else if view.value === 'grid'}
      <div class={['tiles held', { dim: filtering && insights.dim }]} aria-busy={filtering && insights.busy} {@attach fromAction(easeHeight, () => waiting.size)}>
        {#each shown as t (t.tmdb_id)}
          <a class="ptile" href="#/title/movie/{t.tmdb_id}" in:arrive={waiting.play} out:leave={waiting.play} animate:settle={waiting.play}>
            <span class="pwrap"><Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind="movie" tmdbId={t.tmdb_id} width={150} radius={10} size="w342" /></span>
            <span class="name">{t.title}</span>
            <span class="meta">{meta(t)}</span>
          </a>
        {/each}
      </div>
    {:else}
      <ul class={['rows held', { dim: filtering && insights.dim }]} aria-busy={filtering && insights.busy} {@attach fromAction(easeHeight, () => waiting.size)}>
        {#each shown as t (t.tmdb_id)}
          {const mark = $derived(sent.get(t.tmdb_id))}
          <li in:arrive={waiting.play} out:leave={waiting.play} animate:settle={waiting.play}>
            <a class="art" href="#/title/movie/{t.tmdb_id}" tabindex="-1" aria-hidden="true"><Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind="movie" tmdbId={t.tmdb_id} width={56} radius={6} size="w185" /></a>
            <div class="rbody">
              <a class="name" href="#/title/movie/{t.tmdb_id}">{t.title}</a>
              <span class="hint">{meta(t)}{#if t.watchlist_note}{' · '}<i>{t.watchlist_note}</i>{/if}</span>
            </div>
            <button class={['btn-secondary sm log', { done: !!mark, 'pending-write': mark?.saving }]} data-act="log" aria-disabled={!!mark} onclick={() => log(t)} aria-label={mark ? `${t.title}: watched` : `Log ${t.title}`}><Mark name="check" on={!!mark} live={!!mark} size={14} /><span class="label"><Roll text={mark ? stars(mark.rating) || 'Watched' : 'Log'} /></span></button>
            <TitleMenu {t} onlog={() => log(t)} />
          </li>
        {/each}
      </ul>
    {/if}
  {:else if !movies.upcoming.length}
    <EmptyPage heading="Nothing on the way" text="Films you save before they come out wait here, with a countdown." art="movie" action={{ label: 'Find a film', onclick: () => (search.open = true) }} arrives={seg === 'upcoming'} />
  {:else}
    {#each months as m (m.key)}
      <section class="month" aria-labelledby="mo-{m.key}" in:unfold={coming.play} out:fold={coming.play}>
        <h2 id="mo-{m.key}" class="pillhead">{m.title}</h2>
        {#if view.value === 'grid'}
          <div class="tiles" {@attach fromAction(easeHeight, () => ({ ...coming.size, n: m.items.length }))}>
            {#each m.items as t (t.tmdb_id)}
              <a class="ptile" href="#/title/movie/{t.tmdb_id}" in:arrive={coming.play} out:leave={coming.play} animate:settle={coming.play}>
                <span class="pwrap">
                  <Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind="movie" tmdbId={t.tmdb_id} width={150} radius={10} size="w342" />
                  <span class="corner">{countdown(t.release_date)}</span>
                </span>
                <span class="name">{t.title}</span>
                <span class="meta">{dayLabel(t.release_date)}</span>
              </a>
            {/each}
          </div>
        {:else}
          <ul class="rows" {@attach fromAction(easeHeight, () => ({ ...coming.size, n: m.items.length }))}>
            {#each m.items as t (t.tmdb_id)}
              <li in:arrive={coming.play} out:leave={coming.play} animate:settle={coming.play}>
                <a class="art" href="#/title/movie/{t.tmdb_id}" tabindex="-1" aria-hidden="true"><Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind="movie" tmdbId={t.tmdb_id} width={56} radius={6} size="w185" /></a>
                <div class="rbody">
                  <a class="name" href="#/title/movie/{t.tmdb_id}">{t.title}</a>
                  <span class="hint">{dayLabel(t.release_date)}</span>
                </div>
                <span class="count">{countdown(t.release_date)}</span>
                <TitleMenu {t} {onlog} />
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}
  {/if}
</div>

<style>
  .page { padding: 20px var(--gutter) 48px; display: flex; flex-direction: column; gap: 16px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
  h1 { margin: 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border-subtle); }
  .tabs button { height: 38px; padding: 0 18px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: none; color: var(--text-muted); font: 700 14px/1 var(--font-sans); letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; }
  .tabs button[aria-selected='true'] { color: var(--text-primary); border-bottom-color: var(--text-primary); }
  .more { margin-left: auto; color: var(--text-muted); font-size: 13.5px; font-weight: 600; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { display: grid; place-items: center; width: 38px; height: 30px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .sum { margin: 0; font-size: 14px; }
  .bar2 { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
  .bar2 .sum { margin-right: auto; }
  .chip { height: 32px; padding: 0 14px; border: 0; border-radius: 16px; background: var(--bg-elevated); color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .chip[aria-pressed='true'] { background: var(--text-primary); color: var(--bg-canvas); }
  .link { padding: 0; border: 0; background: none; color: var(--text-primary); text-decoration: underline; cursor: pointer; font: inherit; }
  .sortby { display: inline-flex; align-items: center; gap: 8px; color: var(--text-muted); font-size: 13.5px; font-weight: 600; }
  .sortby select { height: 32px; padding: 0 10px; border: 0; border-radius: 9px; background: var(--bg-elevated); color: var(--text-primary); font: 600 13.5px/1 var(--font-sans); }

  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 18px 14px; }
  .ptile { display: grid; gap: 5px; align-content: start; min-width: 0; color: inherit; text-decoration: none; }
  .ptile:hover .name { text-decoration: underline; text-underline-offset: 3px; }
  .pwrap { position: relative; display: block; border-radius: 10px; transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  .ptile:hover .pwrap { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  .ptile:active .pwrap { transform: translateY(-1px) scale(0.98); }
  .pwrap :global(.poster) { width: 100% !important; }
  .corner { position: absolute; right: 8px; bottom: 8px; padding: 3px 8px; border-radius: 8px; background: rgb(11 11 12 / 0.82); color: var(--accent-yours); font-size: 12.5px; font-weight: 700; }
  .ptile .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 15.5px/1.25 var(--font-display); }
  .meta { color: var(--text-muted); font-size: 13px; }

  .rows { display: grid; gap: 2px; margin: 0; padding: 6px; list-style: none; border-radius: 16px; background: var(--bg-surface); max-width: 980px; }
  .rows li { display: grid; grid-template-columns: 56px minmax(0, 1fr) auto auto; align-items: center; gap: 14px; padding: 8px; border-radius: 10px; }
  .rows li:hover { background: var(--bg-elevated); }
  .rbody { display: grid; gap: 3px; min-width: 0; }
  .rbody .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; font: 700 17px/1.25 var(--font-display); text-decoration: none; }
  .rbody .name:hover { text-decoration: underline; text-underline-offset: 3px; }
  .sm { height: 32px; padding: 0 14px; font-size: 13.5px; gap: 6px; }
  .log.done { color: var(--accent-yours); }
  .count { color: var(--accent-yours); font-weight: 700; font-size: 14px; white-space: nowrap; }

  .month { display: grid; gap: 12px; }
  .pillhead { justify-self: start; margin: 8px 0 0; padding: 6px 14px; border-radius: 16px; background: var(--bg-elevated); color: var(--text-muted); font: 700 12.5px/1.2 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; }

  @media (max-width: 600px) {
    .tabs { order: 5; flex-basis: 100%; }
    .tabs button { flex: 1; white-space: nowrap; padding: 0 8px; }
    .more { margin-left: 0; order: 5; width: 100%; }
    /* Art, title, the Log button (icon only) or countdown, and the options menu (a sheet on phones). */
    .rows li { grid-template-columns: 48px minmax(0, 1fr) auto auto; gap: 10px; }
    .rows .log { width: 34px; padding: 0; justify-content: center; }
    .rows .log .label { display: none; }
    .rows .log.done { width: auto; padding: 0 10px; }
    .rows .log.done .label { display: inline; }
  }
  @media (max-width: 760px) {
    /* As many columns as fit, at least 124px (Discover's grid): posters never grow to half the screen. */
    .tiles { grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 18px 12px; }
  }
</style>
