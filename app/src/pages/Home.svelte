<!-- Home (#/?date=YYYY-MM-DD for a past day). A breakout hero tinted from its poster, Up next (the next episode of the
     shows you're watching, as on mobile's Tonight), KPI tiles with 14-day trends, the Top 10 rail,
     movement and your-list tables, and breakouts by country. Everything is for the scope picked beside the Top 10.
     Up next, Trending, In cinemas and your list don't need a chart: with none for the scope (a cold
     start, or a country or service that isn't scraped) only the chart parts give way to an empty state.
     Loading doesn't move what is already on screen: the top of the page (hero, Up next, KPIs) waits
     for the chart and the show queue and then appears in one frame, and rails and tables that load
     on their own hold their height while they do. -->
<script>
  import EmptyPage from '../components/EmptyPage.svelte'
  import Poster from '../components/Poster.svelte'
  import Icon from '../components/Icon.svelte'
  import ScopePicker from '../components/ScopePicker.svelte'
  import ChartDatePicker from '../components/ChartDatePicker.svelte'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { loadCharts, offersFor, tmdbKind, chartDateParam } from '../lib/charts.js'
  import { canList } from '../lib/title-state.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { scope, providerName, countryName, inCountry } from '../lib/scope.svelte.js'
  import { sampleColor, seriesPath, debutsPerDay, dayMonth } from '../lib/viz.js'
  import { shortDate, UP, DOWN, isYours } from '../lib/rows.js'
  import { epCode } from '../lib/shows.js'
  import { bookmark } from '../lib/bookmark.js'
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

  let loading = $state(true)
  let error = $state('')
  let data = $state(null)
  let tab = $state('tv')
  let tint = $state(null)
  // The top of the page shows once the chart (or its error) and the show queue are in, so the
  // hero, Up next and KPIs land together instead of pushing each other down as they arrive.
  const ready = $derived((!!data || !!error) && queued)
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
    const items = breakouts?.items ?? []
    // Feature the strongest breakout charting here; fall back to today's No. 1 show.
    const b = items.find((x) => x.countries?.some((c) => c.country === country)) ?? null
    const top = [...(charts.tv?.entries ?? []), ...(charts.movies?.entries ?? [])].find((e) => e.item.tmdb_id) ?? null
    const pick = b ? { kind: tmdbKind(b.kind), id: b.tmdb_id, name: b.name, breakout: b } : top?.item.tmdb_id ? { kind: tmdbKind(top.item.kind), id: top.item.tmdb_id, name: top.item.name, entry: top } : null
    let hero = null
    if (pick?.id) {
      const ov = await api.overview(pick.kind, pick.id, signal).catch(() => null)
      const m = ov?.metadata ?? {}
      hero = { ...pick, poster: m.poster_path ?? null, genres: m.genres ?? [], year: (m.release_date ?? '').slice(0, 4), seasons: m.number_of_seasons ?? 0 }
    }
    return { country, provider, charts, movers, breakouts: items, events: changes?.events ?? [], hero }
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

  $effect(() => {
    tint = null
    const want = data?.hero?.poster
    if (want) sampleColor(`https://image.tmdb.org/t/p/w154${want}`).then((c) => { if (data?.hero?.poster === want) tint = c })
  })

  // KPI: new entries per day, both charts, from the 14-day histories.
  const debuts = $derived.by(() => {
    if (!data?.charts.date) return []
    const n = Math.max(data.charts.tv?.histDates.length ?? 0, data.charts.movies?.histDates.length ?? 0)
    if (n < 2) return []
    const tv = debutsPerDay(tvRows.map((e) => e.hist), n)
    const mv = debutsPerDay(movieRows.map((e) => e.hist), n)
    return tv.map((v, i) => v + (mv[i] ?? 0))
  })
  const spark = $derived(debuts.length > 1 ? seriesPath(debuts, 132, 36, 3) : null)
  const today = $derived(debuts.at(-1) ?? 0)
  const avg = $derived(debuts.length > 1 ? (debuts.slice(0, -1).reduce((a, b) => a + b, 0) / (debuts.length - 1)).toFixed(1) : '–')

  // Your list: watchlist and watching titles, joined with today's charts and the changes feed.
  const myList = $derived.by(() => {
    if (!data) return []
    const pos = new Map()
    for (const e of [...tvRows, ...movieRows]) if (e.item.tmdb_id) pos.set(libKey(tmdbKind(e.item.kind), e.item.tmdb_id), e)
    const ORDER = { left: 0, charting: 1, arrived: 2, quiet: 3 }
    return library.active.map((t) => {
      const k = libKey(t.tmdb_kind, t.tmdb_id)
      const offers = error ? [] : offersFor(data.events, t.tmdb_kind, t.tmdb_id) // events may be the last country's
      const left = offers.find((o) => o.event === 'removed')
      const arrived = offers.find((o) => o.event === 'added')
      const e = pos.get(k)
      const note = left ? { type: 'left', text: `Left ${left.provider_name} ${shortDate(left.observed_at)}` }
        : e ? { type: 'charting', text: `No. ${e.item.rank} today · ${e.category === 'tv_shows' ? 'shows' : 'films'}` }
        : arrived ? { type: 'arrived', text: `New on ${arrived.provider_name} ${shortDate(arrived.observed_at)}` }
        : { type: 'quiet', text: error ? 'Top 10 didn’t load' : 'Not in today’s Top 10' }
      return { ...t, note }
    }).sort((a, b) => ORDER[a.note.type] - ORDER[b.note.type]).slice(0, 8)
  })
  const charting = $derived(myList.filter((m) => m.note.type === 'charting').length)
  const leftCount = $derived(myList.filter((m) => m.note.type === 'left').length)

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
  const localBreakouts = $derived((data?.breakouts ?? []).filter((b) => b.countries?.some((c) => c.country === data.country)))
  const heroBreak = $derived(data?.hero?.breakout ?? null)
  const heroEntry = $derived(data?.hero ? [...tvRows, ...movieRows].find((e) => e.item.tmdb_id === data.hero.id) : null)
  const heroState = $derived(data?.hero ? library.get(data.hero.kind, data.hero.id) : null)
  const heroPending = $derived(data?.hero ? library.pending.has(libKey(data.hero.kind, data.hero.id)) : false)
  // A failed reload keeps the last scope's data; don't show it as this scope's chart.
  const hasChart = $derived(!error && !!data?.charts.date)
  // Copy says "today" only for the latest chart; a past day is named.
  const past = $derived(!!date && !!data?.charts.date)
  const when = $derived(past ? `on ${dayMonth(data.charts.date)}` : 'today')
  const titleHref = (kind, id) => (id ? `#/title/${tmdbKind(kind)}/${id}` : undefined)

  const heroOn = $derived(heroState?.status === 'watchlist')
  const toggleHero = () => bookmark(data.hero.kind, data.hero.id, { title: data.hero.name, poster_path: data.hero.poster })

  // Another scope or day: the last one stays, dimmed once the next takes more than 250 ms.
  let dim = $state(false)
  $effect(() => {
    if (!loading) return void (dim = false)
    return after(SKELETON_DELAY, () => (dim = true))
  })
</script>

<div class="home" aria-busy={loading || !ready}>
  {#if !ready}
    <!-- One placeholder for the whole top, replaced in a single frame (nothing it covers has
         been painted yet, so the swap moves nothing). No temporary h1 here so route-focus
         waits for the real heading instead of losing focus when this swaps out. -->
    <div class="loading" aria-label="Loading">
      <div class="skeleton" style="height:240px"></div>
      <div class="sk-kpis">{#each [0, 1, 2, 3] as i (i)}<div class="skeleton" style="height:122px"></div>{/each}</div>
      <div class="skeleton" style="height:267px"></div>
    </div>
  {:else}
  {#if hasChart && data.hero}
    <section class="hero held" class:dim style:--tint={tint ? `rgb(${tint.join(' ')} / 0.42)` : 'transparent'}>
      <a class="hero-art" href={titleHref(data.hero.kind, data.hero.id)} aria-hidden="true" tabindex="-1"><Poster path={data.hero.poster} seed={data.hero.id} title={data.hero.name} kind={data.hero.kind} tmdbId={data.hero.id} width={128} radius={10} /></a>
      <div class="hero-copy">
        <p class="eyebrow">{heroBreak ? 'Breaking out' : `No. ${heroEntry?.item.rank ?? 1} in ${inCountry(data.country)} ${when}`}</p>
        <h1><a href={titleHref(data.hero.kind, data.hero.id)}>{data.hero.name}</a></h1>
        <p class="hero-meta">
          {data.hero.kind === 'tv' ? (data.hero.seasons ? `Series · ${data.hero.seasons} season${data.hero.seasons === 1 ? '' : 's'}` : 'Series') : 'Film'}{#if data.hero.genres.length}{' · '}{data.hero.genres.slice(0, 2).join(', ')}{/if}{#if data.hero.year}{' · '}{data.hero.year}{/if}
        </p>
        <div class="hero-actions">
          {#if canList(data.hero.kind, heroState)}
            <button class="btn-primary" class:pending-write={heroPending} type="button" aria-pressed={heroOn} aria-busy={heroPending} title={heroPending ? 'Saving…' : undefined} onclick={toggleHero}>
              <Mark name="bookmark" on={heroOn} live={heroPending} size={17} /><Roll text={heroOn ? 'On watchlist' : 'Add to watchlist'} back={!heroOn} />
            </button>
          {/if}
          <button class={canList(data.hero.kind, heroState) ? 'btn-secondary' : 'btn-primary'} type="button" onclick={() => onlog({ kind: data.hero.kind, id: data.hero.id, name: data.hero.name, poster: data.hero.poster, season: heroEntry?.item.season_number })}>
            <Icon name="plus" size={17} />Log a watch
          </button>
        </div>
      </div>
      <dl class="hero-stats">
        {#if heroBreak}
          {#each heroBreak.countries.slice(0, 2) as c}
            <div><dt>{countryName(c.country)}</dt><dd class="num">#{c.rank}</dd><span>{c.movement === 'entered' ? 'entered in last 3 days' : `up ${c.gain} in 3 days`}</span></div>
          {/each}
          <div><dt>Breakout score</dt><dd class="num">{heroBreak.score}</dd><span>{heroBreak.rising_countries} countries</span></div>
        {/if}
        {#if heroEntry}<div><dt>In this Top 10</dt><dd class="num">{heroEntry.item.days_in_top10}</dd><span>{heroEntry.item.days_in_top10 === 1 ? 'day' : 'days'}</span></div>{/if}
      </dl>
    </section>
  {:else}
    <h1 class="sr">Home</h1>
  {/if}

  {#if upNext.length}
    <section class="upnext" aria-labelledby="un-h" in:unfold={nextMotion.play} out:fold={nextMotion.play}>
      <div class="block-head"><h2 id="un-h">Up next</h2><a class="more" href="#/tv">All your shows</a></div>
      <ul use:easeHeight={nextMotion.size}>
        {#each upNext as s (s.tmdb_id)}
          {@const ep = s.next_episode}
          {@const mark = shows.mark(s)}
          {@const ticked = shows.ticked(s)}
          {@const done = mark?.state === 'finished'}
          <li in:arrive={nextMotion.play} out:leave={nextMotion.play} animate:settle={nextMotion.play}>
            <a class="un-art" href="#/episode/{s.tmdb_id}/{ep.season_number}/{ep.episode_number}" tabindex="-1" aria-hidden="true"><Poster path={s.poster_path} seed={s.tmdb_id} title={s.title} kind="tv" tmdbId={s.tmdb_id} width={52} radius={6} size="w185" /></a>
            <div class="un-text"><a class="un-body" href="#/episode/{s.tmdb_id}/{ep.season_number}/{ep.episode_number}">
              <b>{s.title}</b>
              <Roll line text={done ? 'All caught up' : epCode(ep.season_number, ep.episode_number)}>{#if done}All caught up{:else}<span class="code num">{epCode(ep.season_number, ep.episode_number)}</span>{' '}{ep.name || 'Untitled episode'}{/if}</Roll>
            </a>{#if mark?.state === 'failed'}<SaveError why={mark.error} onretry={() => shows.tick(s)} />{/if}</div>
            <button class="tick" class:on={ticked} class:pending-write={shows.saving(s)} data-act="watched" aria-busy={shows.saving(s)} aria-disabled={ticked || shows.stale} aria-label="Mark {s.title} {epCode(ep.season_number, ep.episode_number)} watched" title="Watched, just now" onclick={() => shows.tick(s)}><Mark name="check" on={ticked} live={ticked} /></button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if hasChart}
  <section class="kpis held" class:dim aria-label="{past ? dayMonth(data.charts.date) : 'Today'} at a glance">
    <div class="kpi">
      <span class="k-label">New entries {when}</span>
      <span class="k-row"><b class="num">{today}</b>
        {#if spark}
          <svg width="132" height="36" viewBox="0 0 132 36" role="img" aria-label="New entries per day over {debuts.length} days">
            <path d={spark.area} fill="var(--text-primary)" opacity="0.08" />
            <path d={spark.line} fill="none" stroke="var(--text-primary)" stroke-width="1.5" stroke-linejoin="round" />
            <circle cx={spark.x(debuts.length - 1)} cy={spark.y(today)} r="3" fill="var(--delta-debut)" />
          </svg>
        {/if}
      </span>
      <span class="k-sub">Shows and films · {avg} a day on average</span>
    </div>
    <div class="kpi">
      <span class="k-label">Breaking out here</span>
      <span class="k-row"><b class="num">{localBreakouts.length}</b></span>
      <span class="k-sub">Rising in 2+ countries, including this one</span>
    </div>
    <div class="kpi">
      <span class="k-label">Your list on a chart</span>
      <span class="k-row"><b class="num"><Roll text={charting} /><span class="of">{' '}of {library.active.length}</span></b></span>
      <span class="k-sub">Watchlist and watching</span>
    </div>
    <div class="kpi">
      <span class="k-label">Left a service</span>
      <span class="k-row"><b class="num" class:bad={leftCount > 0}>{leftCount}</b></span>
      <span class="k-sub">From your list, recently</span>
    </div>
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
  {:else if !hasChart}
    <section class="block empty" aria-labelledby="nochart-h">
      <div class="block-head">
        <h2 id="nochart-h">Top 10 in {inCountry(data.country)}</h2>
        <ScopePicker label="Top 10" />
        <ChartDatePicker country={scope.country} provider={scope.provider} value={date} onchange={(d) => setQuery({ date: d })} />
      </div>
      <EmptyPage heading={date ? 'No chart that day' : 'No Top 10 yet'} text={date ? `There is no ${providerName(data.provider)} Top 10 in ${inCountry(data.country)} for ${dayMonth(date)}.` : `metareel is still collecting the ${providerName(data.provider)} Top 10 in ${inCountry(data.country)}.`} action={date ? { label: 'Show the latest chart', onclick: () => setQuery({ date: '' }) } : null} />
    </section>
  {:else}
  <section class="block">
    <div class="block-head">
      <h2>Top 10 in {inCountry(data.country)} {when}</h2>
      <ScopePicker label="Top 10" />
      <ChartDatePicker country={scope.country} provider={scope.provider} value={date} shown={data.charts.date} onchange={(d) => setQuery({ date: d })} />
      <div class="seg" role="tablist" aria-label="Chart">
        <button role="tab" aria-selected={tab === 'tv'} onclick={() => (tab = 'tv')} disabled={!tvRows.length}>Shows</button>
        <button role="tab" aria-selected={tab === 'movies'} onclick={() => (tab = 'movies')} disabled={!movieRows.length}>Movies</button>
      </div>
      <span class="hint">{providerName(data.provider)} · {dayMonth(data.charts.date)}</span>
      <a class="more" href="#/charts?cat={tab}{date ? `&date=${date}` : ''}">Full chart and trends</a>
    </div>
    <ol class="top-rail held" class:dim>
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

  {#if data}
  <div class="two held" class:dim class:solo={!hasChart}>
    {#if hasChart}
    <section class="panel">
      <div class="panel-h"><h2>Movement</h2><span class="hint">Shows and films{prevDate ? ` · vs ${dayMonth(prevDate)}` : ''}</span></div>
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

    <section class="panel">
      <div class="panel-h"><h2>Your list today</h2><span class="hint">Joined with today’s charts and availability</span><a class="see-all" href="#/watchlist">Watchlist</a></div>
      {#if !library.loaded}
        <div class="skeleton" style="height:220px" aria-busy="true" aria-label="Loading your list"></div>
      {:else if myList.length}
        <table class="tbl">
          <thead><tr><th scope="col">Title</th><th scope="col" class="opt">Status</th><th scope="col">Today</th></tr></thead>
          <tbody>
            {#each myList as t}
              <tr>
                <td><a class="cell" href={titleHref(t.tmdb_kind, t.tmdb_id)}><Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind={t.tmdb_kind} tmdbId={t.tmdb_id} width={26} radius={4} size="w92" /><span class="ell">{t.title}</span></a></td>
                <td class="opt"><span class="pill">{t.status === 'watchlist' ? 'Watchlist' : 'Watching'}</span></td>
                <td class:bad={t.note.type === 'left'} class:muted={t.note.type === 'quiet'}>{t.note.text}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p class="empty-note">Nothing on your list yet. Use the bookmark on any title to add it; it will show here when it charts or changes service.</p>
      {/if}
    </section>
  </div>
  {/if}

  {#if hasChart && data.breakouts.length}
    <section class="panel wide held" class:dim>
      <div class="panel-h"><h2>Rising in several countries</h2><span class="hint">Entered or climbed 3+ places in 2+ countries over 3 days</span></div>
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
  .sk-kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
  .rail-sk { height: 267px; }

  .hero {
    display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 28px; margin: 6px var(--gutter) 0; padding: 24px 28px;
    border-radius: var(--radius-hero); background: linear-gradient(100deg, var(--tint) 0%, transparent 70%), var(--bg-surface);
    /* The tint is sampled from the poster after it loads; it fades in rather than snapping. */
    transition: --tint var(--dur-slow) var(--ease-out);
  }
  .hero-art { display: block; box-shadow: var(--shadow-art); border-radius: 10px; transition: transform var(--dur-fast) var(--ease-out); }
  .hero-art:hover { transform: translateY(-3px) scale(1.015); }
  .hero-art:active { transform: translateY(-1px) scale(0.98); }
  .eyebrow { margin: 0 0 8px; color: var(--delta-up); font: 700 12px/1 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; }
  h1 { margin: 0; font: 700 40px/1.05 var(--font-display); letter-spacing: -0.015em; }
  h1 a { text-decoration: none; }
  h1 a:hover { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 5px; }
  .hero-meta { margin: 8px 0 0; color: var(--text-muted); font-size: 14.5px; }
  .hero-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
  .hero-stats { display: grid; grid-template-columns: repeat(2, minmax(118px, auto)); gap: 10px; margin: 0; }
  .hero-stats div { display: grid; padding: 10px 14px; border-radius: 14px; background: color-mix(in srgb, var(--bg-canvas) 45%, transparent); }
  .hero-stats dt { color: var(--text-muted); font-size: 12.5px; }
  .hero-stats dd { margin: 2px 0 0; font: 700 24px/1.1 var(--font-sans); letter-spacing: -0.02em; }
  .hero-stats span { color: var(--text-muted); font-size: 12.5px; }

  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px var(--gutter) 0; }
  .kpi { display: grid; gap: 6px; padding: 16px 18px; border-radius: 16px; background: var(--bg-surface); }
  .k-label { color: var(--text-muted); font-size: 13px; font-weight: 600; }
  .k-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px; height: 38px; }
  .k-row b { font: 700 32px/1 var(--font-sans); letter-spacing: -0.03em; }
  .of { color: var(--text-muted); font-size: 15px; font-weight: 600; letter-spacing: 0; }
  .k-sub { color: var(--text-muted); font-size: 12.5px; }

  .block { margin: 32px var(--gutter) 0; }
  .block-head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; margin-bottom: 12px; }
  h2 { margin: 0; font: 700 21px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .more { margin-left: auto; color: var(--text-muted); font-size: 13.5px; text-decoration: none; }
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

  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 32px var(--gutter) 0; }
  .two.solo { grid-template-columns: minmax(0, 1fr); }
  .panel.wide { margin: 16px var(--gutter) 0; }
  .cell { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 300px; color: inherit; text-decoration: none; }
  .cell:hover .ell { text-decoration: underline; text-underline-offset: 3px; }
  .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 15px/1.2 var(--font-display); }
  .tbl td { white-space: nowrap; }
  .codes { display: flex; flex-wrap: wrap; gap: 2px 14px; color: var(--text-muted); }
  .tbl td:has(.codes) { white-space: normal; }
  .code b { color: var(--text-primary); font-weight: 700; }
  .new { color: var(--delta-debut); font-weight: 700; font-size: 12px; }
  .empty-note { margin: 4px 12px 10px; color: var(--text-muted); }
  .see-all { margin-left: auto; color: var(--text-muted); font-size: 13.5px; text-decoration: none; }
  .see-all:hover { color: var(--text-primary); text-decoration: underline; }

  @media (max-width: 1100px) {
    .hero { grid-template-columns: auto 1fr; }
    .hero-stats { grid-column: 1 / -1; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
    .kpis, .sk-kpis { grid-template-columns: repeat(2, 1fr); }
    .two { grid-template-columns: minmax(0, 1fr); }
    .panel, .panel.wide { overflow-x: auto; }
  }
  @media (max-width: 640px) {
    .hero { grid-template-columns: 1fr; padding: 20px; }
    .hero-art { display: none; }
    h1 { font-size: 32px; }
    .kpis { grid-template-columns: 1fr 1fr; gap: 8px; }
    .k-row b { font-size: 26px; }
    .k-row svg { display: none; }
    :global(.numeral.big) { font-size: 124px; }
    .panel, .panel.wide { overflow-x: auto; }
    /* Phones: the columns that matter most stay; the title gets what's left. */
    .tbl .opt { display: none; }
    .cell { max-width: 52vw; }
    .tbl td:has(.cell) { white-space: normal; }
  }
</style>
