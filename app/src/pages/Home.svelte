<!-- Home (#/?date=YYYY-MM-DD for a past day's chart). It starts with you: one thing to watch tonight, the next
     episode of the shows you're watching, and a line about your list when something happened. Then
     Trending, In cinemas, the Top 10, Movement and Breaking out, for the scope picked beside the Top 10.
     The first two show together, once the show queue, your library and the services your watchlist
     is on are in; rails and tables that load on their own hold their height while they do. -->
<script>
  import { fromAction } from 'svelte/attachments'
  import EmptyPage from '../components/EmptyPage.svelte'
  import Poster from '../components/Poster.svelte'
  import Icon from '../components/Icon.svelte'
  import LeadCard from '../components/LeadCard.svelte'
  import ScopePicker from '../components/ScopePicker.svelte'
  import ChartDatePicker from '../components/ChartDatePicker.svelte'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { loadCharts, offersFor, tmdbKind, chartDateParam } from '../lib/charts.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { scope, providerName, countryName, inCountry } from '../lib/scope.svelte.js'
  import { dayLabel } from '../lib/dates.js'
  import { leadPicks } from '../lib/lead.js'
  import { plural } from '../lib/duration.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { episodeName } from '../lib/spoilers.js'
  import { UP, DOWN, isYours } from '../lib/rows.js'
  import { epCode } from '../lib/shows.js'
  import { ShowQueue } from '../lib/show-queue.svelte.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { SKELETON_DELAY, after, arrive, easeHeight, fold, leave, settle, unfold } from '../lib/motion.js'
  import Mark from '../components/Mark.svelte'
  import Roll from '../components/Roll.svelte'
  import SaveError from '../components/SaveError.svelte'
  import TitleRail from '../components/TitleRail.svelte'
  import Numeral from '../components/Numeral.svelte'

  let { onlog } = $props()

  // Trending today (TMDB, worldwide) and what is in cinemas in the scope's country.
  let trending = $state(null)
  let cinemas = $state(null)
  // Each load paints the last result first (lib/cache.js) and refreshes it quietly.
  $effect(() =>
    cached('pub:trending', (signal) => api.trending('', signal), {
      show: (r) => (trending = r.items ?? []),
      fail: (_, { cached }) => { if (!cached) trending = [] },
    }),
  )
  $effect(() => {
    const country = scope.country
    return cached(`pub:in-cinemas:${country}`, (signal) => api.inCinemas(country, signal), {
      show: (r) => (cinemas = r.items ?? []),
      fail: (_, { cached }) => { if (!cached) cinemas = [] }, // not the last country's
    })
  })

  // Up next: the next episode of each show you're watching (including returning shows with
  // new seasons), keeping the queue's stage order so new seasons stay ahead of older watches.
  // A tick shows at once and is put back if it's refused (lib/show-queue.svelte.js).
  const shows = new ShowQueue()
  // A failed queue still lets the page show (without Up next).
  const queued = $derived(shows.queue !== null || !!shows.error)
  $effect(() => shows.load())
  const upNext = $derived(
    shows.shows
      .filter((s) => (s.stage === 'watching' || (s.stage === 'new_episodes' && s.watched_episodes)) && s.next_episode)
      .slice(0, 6),
  )
  const nextMotion = listMotion(() => upNext.map((s) => s.tmdb_id))

  // Where your watchlist streams, for a film to suggest. Without it there are still shows.
  let streaming = $state(null)
  $effect(() => {
    const country = scope.country
    return cached(`me:watchlist-insights:${country}:30:mine`, (signal) => api.watchlistInsights(country, { days: 30, services: 'mine', signal }), {
      last: true,
      show: (r) => (streaming = r.streaming_now ?? []),
      fail: (_, { cached }) => { if (!cached) streaming = [] },
    })
  })
  const picks = $derived(leadPicks({ shows: shows.shows, watchlist: [...library.byKey.values()], streaming: streaming ?? [], today: currentDay() }))
  // They land together instead of pushing each other down as they arrive.
  const ready = $derived(queued && (library.loaded || library.failed) && streaming !== null)
  // Nothing in the account yet: setup fills it.
  const fresh = $derived(ready && library.loaded && !library.byKey.size && !shows.queue?.shows?.length)

  let loading = $state(true)
  let error = $state('')
  let data = $state(null)
  let tab = $state('tv')
  // '' is the latest chart; a past day comes from the query so it survives reloads.
  const date = $derived(chartDateParam(route.query.date))

  $effect(() => {
    const { country, provider } = scope
    const day = date
    loading = true
    error = ''
    return cached(`pub:home:${country}:${provider}:${day}`, (signal) => load(country, provider, day, signal), {
      show: (d) => { data = d; error = ''; loading = false },
      fail: (err, { cached }) => { if (!cached) error = err.message; loading = false },
    })
  })

  async function load(country, provider, day, signal) {
    // Movement and breakouts are asked for the chart date on screen, so a scrape that is a
    // day behind still shows matching data instead of a 404 for "today".
    const [charts, changes] = await Promise.all([
      loadCharts(country, provider, signal, day),
      api.availabilityChanges(country, signal).catch(() => ({ events: [] })),
    ])
    const [movers, breakouts] = await Promise.all([
      charts.date ? api.movers(country, provider, charts.date, signal).catch(() => null) : null,
      charts.date ? api.breakouts(charts.date, signal).catch(() => ({ items: [] })) : { items: [] },
    ])
    return { country, provider, charts, movers, breakouts: breakouts?.items ?? [], events: changes?.events ?? [] }
  }

  // Library state joins in here, so watchlist changes show immediately.
  const withState = (chart) => chart?.entries.map((e) => {
    const kind = tmdbKind(e.item.kind)
    const state = library.get(kind, e.item.tmdb_id)
    const offers = state?.status === 'watchlist' ? offersFor(data.events, kind, e.item.tmdb_id) : []
    return { ...e, state, offers }
  }) ?? []
  // After a failed reload, data still holds the last scope's chart: join nothing against it.
  const tvRows = $derived(data && !error ? withState(data.charts.tv) : [])
  const movieRows = $derived(data && !error ? withState(data.charts.movies) : [])
  const rail = $derived(tab === 'tv' ? tvRows : movieRows)

  // Your list today: what the chart and the changes feed say about titles you want or are watching.
  const news = $derived.by(() => {
    if (!data || error || !library.loaded) return []
    const pos = new Map()
    for (const e of [...tvRows, ...movieRows]) if (e.item.tmdb_id) pos.set(libKey(tmdbKind(e.item.kind), e.item.tmdb_id), e)
    const out = []
    for (const t of library.active) {
      const offers = offersFor(data.events, t.tmdb_kind, t.tmdb_id)
      const left = offers.find((o) => o.event === 'removed')
      const here = offers.find((o) => o.event === 'added')
      const e = pos.get(libKey(t.tmdb_kind, t.tmdb_id))
      if (left) out.push({ t, at: 0, text: `left ${left.provider_name}` })
      else if (e) out.push({ t, at: e.item.rank, text: `is No. ${e.item.rank} on ${providerName(data.provider)}` })
      else if (here) out.push({ t, at: 50, text: `is new on ${here.provider_name}` })
    }
    return out.sort((a, b) => a.at - b.at)
  })

  const ORDER = { up: 0, debut: 1, down: 2 }
  const size = (m) => (m.previous_rank == null ? 0 : Math.abs(m.previous_rank - m.rank))
  const moves = $derived.by(() => {
    const rows = []
    for (const c of data?.movers?.charts ?? []) {
      for (const m of c.climbers ?? []) rows.push({ ...m, type: 'up' })
      for (const m of c.debuts ?? []) rows.push({ ...m, type: 'debut' })
      for (const m of c.fallers ?? []) rows.push({ ...m, type: 'down' })
    }
    return rows.sort((a, b) => ORDER[a.type] - ORDER[b.type] || size(b) - size(a) || a.rank - b.rank).slice(0, 8)
  })
  const prevDate = $derived(data?.movers?.charts?.[0]?.previous_date)
  // A failed reload keeps the last scope's data; don't show it as this scope's chart.
  const hasChart = $derived(!error && !!data?.charts.date)
  // Copy says "today" only for the latest chart; a past day is named.
  const past = $derived(!!date && !!data?.charts.date)
  const when = $derived(past ? `on ${dayLabel(data.charts.date)}` : 'today')
  const titleHref = (kind, id) => (id ? `#/title/${tmdbKind(kind)}/${id}` : undefined)

  // Another scope or day: the last one stays, dimmed once the next takes more than 250 ms.
  let dim = $state(false)
  $effect(() => {
    if (!loading) return void (dim = false)
    return after(SKELETON_DELAY, () => (dim = true))
  })
</script>

<div class="home" aria-busy={loading || !ready}>
  {#if !ready}
    <!-- One placeholder for the top, replaced in a single frame. No temporary h1 here, so route-focus
         waits for the real heading instead of losing focus when this swaps out. -->
    <div class="loading" aria-label="Loading">
      <div class="skeleton" style="height:clamp(320px, 33vw, 460px)"></div>
      <div class="skeleton" style="height:178px"></div>
    </div>
  {:else}
  {#if picks.length}
    <LeadCard {picks} {shows} {onlog} />
  {:else}
    <h1 class="sr">Home</h1>
  {/if}
  {#if fresh}
    <p class="start"><span>Tell metareel what you’re watching, and this page starts with what’s next.</span><a class="btn-primary" href="#/setup">Set up</a></p>
  {/if}

  {#if upNext.length}
    <section class="upnext" aria-labelledby="un-h" in:unfold={nextMotion.play} out:fold={nextMotion.play}>
      <div class="block-head"><h2 id="un-h">Up next</h2><a class="more yours" href="#/tv">All your shows</a></div>
      <ul {@attach fromAction(easeHeight, () => nextMotion.size)}>
        {#each upNext as s (s.tmdb_id)}
          {const ep = $derived(s.next_episode)}
          {const mark = $derived(shows.mark(s))}
          {const ticked = $derived(shows.ticked(s))}
          {const done = $derived(mark?.state === 'finished')}
          <li in:arrive={nextMotion.play} out:leave={nextMotion.play} animate:settle={nextMotion.play}>
            <a class="un-art" href="#/episode/{s.tmdb_id}/{ep.season_number}/{ep.episode_number}" tabindex="-1" aria-hidden="true"><Poster path={s.poster_path} seed={s.tmdb_id} title={s.title} kind="tv" tmdbId={s.tmdb_id} width={52} radius={6} size="w185" /></a>
            <div class="un-text"><a class="un-body" href="#/episode/{s.tmdb_id}/{ep.season_number}/{ep.episode_number}">
              <b>{s.title}</b>
              <Roll line text={done ? 'All caught up' : epCode(ep.season_number, ep.episode_number)}>{#if done}All caught up{:else}<span class="code num">{epCode(ep.season_number, ep.episode_number)}</span>{' '}{episodeName(ep)}{/if}</Roll>
            </a>{#if mark?.state === 'failed'}<SaveError why={mark.error} onretry={() => shows.tick(s)} />{/if}</div>
            <button class={['tick', { on: ticked, 'pending-write': shows.saving(s) }]} data-act="watched" aria-busy={shows.saving(s)} aria-disabled={ticked || shows.stale} aria-label="Mark {s.title} {epCode(ep.season_number, ep.episode_number)} watched" title="Watched, just now" onclick={() => shows.tick(s)}><Mark name="check" on={ticked} live={ticked} /></button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if news.length}
    <section class="news" aria-label="Your list today" in:unfold out:fold>
      <b>Your list today</b>
      <span class="items">{#each news.slice(0, 3) as n (n.t.tmdb_kind + n.t.tmdb_id)}<a href={titleHref(n.t.tmdb_kind, n.t.tmdb_id)}>{n.t.title} {n.text}</a>{/each}{#if news.length > 3}<a class="muted" href="#/watchlist?chart=1">and {plural(news.length - 3, 'more', 'more')}</a>{/if}</span>
      <a class="more yours" href="#/watchlist">Watchlist</a>
    </section>
  {/if}

  <!-- Still loading (null): the rail keeps its height, so the Top 10 below doesn't move. -->
  {#if trending === null || trending.length}
    <section class="block" aria-labelledby="tr-h" aria-busy={trending === null}>
      <div class="block-head"><h2 id="tr-h">Trending</h2><span class="hint">Today on TMDB, worldwide</span></div>
      {#if trending}<TitleRail items={trending} label="Trending today" />{:else}<div class="skeleton rail-sk"></div>{/if}
    </section>
  {/if}
  {#if cinemas === null || cinemas.length}
    <section class="block" aria-labelledby="ic-h" aria-busy={cinemas === null}>
      <div class="block-head"><h2 id="ic-h">In cinemas</h2><span class="hint">Now playing in {countryName(scope.country)}</span></div>
      {#if cinemas}<TitleRail items={cinemas} label="In cinemas" />{:else}<div class="skeleton rail-sk"></div>{/if}
    </section>
  {/if}

  {#if error}
    <section class="block" aria-labelledby="top10err-h">
      <div class="block-head">
        <h2 id="top10err-h">Top 10</h2>
        <ScopePicker label="Top 10" />
        <ChartDatePicker country={scope.country} provider={scope.provider} value={date} onchange={(d) => setQuery({ date: d })} />
      </div>
      <p class="alert" role="alert">Couldn’t load the Top 10: {error}</p>
    </section>
  {:else if !data}
    <section class="block" aria-label="Top 10" aria-busy="true"><div class="skeleton" style="height:230px"></div></section>
  {:else if !hasChart}
    <section class="block empty" aria-labelledby="nochart-h">
      <div class="block-head">
        <h2 id="nochart-h">Top 10 in {inCountry(data.country)}</h2>
        <ScopePicker label="Top 10" />
        <ChartDatePicker country={scope.country} provider={scope.provider} value={date} onchange={(d) => setQuery({ date: d })} />
      </div>
      <EmptyPage heading={date ? 'No chart that day' : 'No Top 10 yet'} text={date ? `There is no ${providerName(data.provider)} Top 10 in ${inCountry(data.country)} for ${dayLabel(date)}.` : `metareel is still collecting the ${providerName(data.provider)} Top 10 in ${inCountry(data.country)}.`} action={date ? { label: 'Show the latest chart', onclick: () => setQuery({ date: '' }) } : null} />
    </section>
  {:else}
  <section class="block">
    <div class="block-head">
      <h2>Top 10 in {inCountry(data.country)} {when}</h2>
      <ScopePicker label="Top 10" />
      <ChartDatePicker country={scope.country} provider={scope.provider} value={date} shown={data.charts.date} onchange={(d) => setQuery({ date: d })} />
      <div class="seg" role="tablist" aria-label="Chart">
        <button role="tab" aria-selected={tab === 'tv'} onclick={() => (tab = 'tv')} disabled={!tvRows.length}>Shows</button>
        <button role="tab" aria-selected={tab === 'movies'} onclick={() => (tab = 'movies')} disabled={!movieRows.length}>Films</button>
      </div>
      <span class="hint">{providerName(data.provider)} · {dayLabel(data.charts.date)}</span>
      <a class="more" href="#/discover?cat={tab}{date ? `&date=${date}` : ''}">Full chart and trends</a>
    </div>
    <ol class={['top-rail held', { dim }]}>
      {#each rail as e (e.item.rank)}
        <li>
          <Numeral value={e.item.rank} class="big" />
          <a class="tile" href={titleHref(e.item.kind, e.item.tmdb_id)}>
            <Poster path={e.poster_path} seed={e.item.tmdb_id ?? e.item.slug} title={e.item.name} width={92} radius={8} size="w185" />
            {#if e.state?.status === 'watchlist'}<span class="mark" aria-hidden="true"><Icon name="bookmark-fill" size={12} /></span>
            {:else if e.state?.watch_count > 0 || e.state?.status === 'completed'}<span class="mark" aria-hidden="true"><Icon name="check" size={12} /></span>
            {:else if isYours(e.state)}<span class="mark" aria-hidden="true"><Icon name={e.state.favorite ? 'heart-fill' : 'list'} size={12} /></span>{/if}
            <span class="sr">No. {e.item.rank}: {e.item.name}{e.state?.status === 'watchlist' ? ', on your watchlist' : e.state?.watch_count > 0 ? ', watched' : isYours(e.state) ? ', in your library' : ''}</span>
          </a>
        </li>
      {/each}
    </ol>
  </section>
  {/if}

  {#if hasChart}
    <section class={['panel wide held', { dim }]}>
      <div class="panel-h"><h2>Movement</h2><span class="hint">Shows and films{prevDate ? ` · vs ${dayLabel(prevDate)}` : ''}</span></div>
      {#if moves.length}
        <table class="tbl">
          <thead><tr><th scope="col">Title</th><th scope="col" class="right">Now</th><th scope="col" class="right opt">Was</th><th scope="col" class="right">Change</th></tr></thead>
          <tbody>
            {#each moves as m}
              <tr>
                <td><a class="cell" href={titleHref(m.kind, m.tmdb_id)}><Poster path={m.poster_path} seed={m.tmdb_id ?? m.slug} title={m.name} width={26} radius={4} size="w92" /><span class="ell">{m.name}</span></a></td>
                <td class="right num">{m.rank}</td>
                <td class="right num muted opt">{m.previous_rank ?? '–'}</td>
                <td class="right"><span class="chg {m.type}" aria-hidden="true">{m.type === 'debut' ? 'New' : `${m.type === 'up' ? UP : DOWN} ${size(m)}`}</span><span class="sr">{m.type === 'debut' ? 'New' : `${m.type === 'up' ? 'Up' : 'Down'} ${size(m)}`}</span></td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="empty-note">No movement to show: the chart hasn’t changed since the last scrape.</p>
      {/if}
    </section>
  {/if}

  {#if hasChart && data.breakouts.length}
    <section class={['panel wide held', { dim }]}>
      <div class="panel-h"><h2>Breaking out</h2><span class="hint">Entered or climbed 3+ places in 2+ countries over 3 days</span></div>
      <table class="tbl">
        <thead><tr><th scope="col">Title</th><th scope="col" class="opt">Service</th><th scope="col" class="right opt">Countries</th><th scope="col" class="right opt">Score</th><th scope="col">Where</th></tr></thead>
        <tbody>
          {#each data.breakouts.slice(0, 8) as b}
            <tr>
              <td><a class="cell" href={titleHref(b.kind, b.tmdb_id)}><Poster path={b.poster_path} seed={b.tmdb_id ?? b.slug} title={b.name} width={26} radius={4} size="w92" /><span class="ell">{b.name}</span></a></td>
              <td class="muted opt">{providerName(b.countries[0]?.provider ?? '')}</td>
              <td class="right num opt">{b.rising_countries}</td>
              <td class="right num opt">{b.score}</td>
              <td><span class="codes">{#each b.countries as c}<span class="code"><b>{c.country}</b> <span class="num">#{c.rank}</span>{#if c.movement === 'entered'}{' '}<span class="new">New</span>{/if}</span>{/each}</span></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}
  {/if}
</div>

<style>
  .upnext { display: grid; gap: 10px; margin: 24px var(--gutter) 0; }
  .upnext .block-head { margin-bottom: 0; }
  .upnext ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
  .upnext li { display: grid; grid-template-columns: 52px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px; border-radius: 14px; background: var(--bg-surface); }
  .un-art { display: block; }
  .un-text { min-width: 0; }
  .un-body { display: grid; gap: 2px; min-width: 0; color: inherit; text-decoration: none; }
  .un-body b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 16px/1.25 var(--font-display); }
  .un-body > :global(.roll) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-size: 13.5px; }
  .un-body:hover b { text-decoration: underline; text-underline-offset: 3px; }
  .upnext .code { color: var(--accent-yours); font-weight: 700; }
  .tick { display: grid; place-items: center; width: 36px; height: 36px; border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }
  .tick.on, .tick:hover { background: var(--accent-yours); color: #1a0d05; }
  .home { padding-bottom: 40px; }
  .loading { display: grid; gap: 16px; margin: 6px var(--gutter) 0; }
  .rail-sk { height: 267px; }

  .start { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; margin: 16px var(--gutter) 0; padding: 18px 20px; border-radius: 16px; background: var(--bg-surface); font: 500 17px/1.4 var(--font-display); }
  .news { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 14px var(--gutter) 0; padding: 14px 18px; border-radius: 16px; background: var(--bg-surface); font-size: 14.5px; }
  .items { display: flex; flex-wrap: wrap; gap: 6px 22px; min-width: 0; }
  .items a { text-decoration: none; }
  .items a:hover { text-decoration: underline; text-underline-offset: 3px; }

  .block { margin: 32px var(--gutter) 0; }
  .block-head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; margin-bottom: 12px; }
  h2 { margin: 0; font: 700 21px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .more { margin-left: auto; color: var(--text-muted); font-size: 13.5px; text-decoration: none; }
  .more.yours { color: var(--accent-yours); font-weight: 600; }
  .more:hover { color: var(--text-primary); text-decoration: underline; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 28px; padding: 0 14px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-selected='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .seg button:disabled { opacity: 0.4; cursor: default; }
  .top-rail { display: flex; gap: 4px; margin: 0; padding: 6px 0 12px; list-style: none; overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: thin; }
  .top-rail li { position: relative; display: flex; align-items: flex-end; flex: none; }
  /* The numeral's font box is taller than its 0.78 line; clipping to the line (digits sit inside
     it) keeps the rail free of vertical overflow, so it only ever scrolls sideways. */
  :global(.numeral.big) { margin-right: -18px; font-size: 150px; }
  .tile { position: relative; z-index: 1; display: block; border-radius: 8px; transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  .tile:hover { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  .tile:active { transform: translateY(-1px) scale(0.98); }
  .mark { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--accent-yours); color: var(--bg-canvas); }

  .panel.wide { margin: 32px var(--gutter) 0; }
  .panel.wide + .panel.wide { margin-top: 16px; }
  .cell { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 300px; color: inherit; text-decoration: none; }
  .cell:hover .ell { text-decoration: underline; text-underline-offset: 3px; }
  .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 15px/1.2 var(--font-display); }
  .tbl td { white-space: nowrap; }
  .codes { display: flex; flex-wrap: wrap; gap: 2px 14px; color: var(--text-muted); }
  .tbl td:has(.codes) { white-space: normal; }
  .code b { color: var(--text-primary); font-weight: 700; }
  .new { color: var(--delta-debut); font-weight: 700; font-size: 12px; }
  .empty-note { margin: 4px 12px 10px; color: var(--text-muted); }

  @media (max-width: 640px) {
    :global(.numeral.big) { font-size: 124px; }
    .panel, .panel.wide { overflow-x: auto; }
    /* Phones: the columns that matter most stay; the title gets what's left. */
    .tbl .opt { display: none; }
    .cell { max-width: 52vw; }
    .tbl td:has(.cell) { white-space: normal; }
  }
</style>
