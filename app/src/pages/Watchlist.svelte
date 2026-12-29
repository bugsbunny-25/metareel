<!-- Watchlist. Your titles in the order you added them, joined with what metareel knows about
     each in your country: streaming on a subscription now (the services you pay for first),
     charting lately, or recently gone from a service (observed, never forecast). Rows come from
     the library, so a change anywhere in the app shows here at once.
     Filters live in the URL (lib/watchlist-filter.js has the rules, the same as on the phone):
     ?kind=movie|tv&length=90|120|long&genre=A,B&where=mine|streaming|cinema&imdb=6|7|8&chart=1&left=1
     &sort=added|short|rated|release|title|chart&days=30|90|365 (how far back "on a chart" looks).
     The charts column only shows while you filter or sort by charts. In a narrow window the row of
     filters is one button that opens a sheet. -->
<script>
  import { fromAction } from 'svelte/attachments'
  import EmptyPage from '../components/EmptyPage.svelte'
  import FilterMenu from '../components/FilterMenu.svelte'
  import Poster from '../components/Poster.svelte'
  import ProviderLogo from '../components/ProviderLogo.svelte'
  import Icon from '../components/Icon.svelte'
  import Roll from '../components/Roll.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import TitleMenu from '../components/TitleMenu.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { scope, providerName, countryName } from '../lib/scope.svelte.js'
  import { hm, nearDay } from '../lib/dates.js'
  import { bookmark } from '../lib/bookmark.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { SKELETON_DELAY, after, arrive, leave, settle, easeHeight } from '../lib/motion.js'
  import { IMDB, LENGTHS, NO_FILTERS, PLACES, SORTS, activeKeys, filterLabel, filterRows, filtersFrom, genresOf, isOn, mostLimiting, queryFor, sortRows, without } from '../lib/watchlist-filter.js'
  import { joinInsights, watchlistRows } from '../lib/watchlist-rows.js'

  let { onlog } = $props()

  const f = $derived(filtersFrom(route.query))
  const sort = $derived(SORTS.some(([v]) => v === route.query.sort) ? route.query.sort : 'added')
  const WINDOWS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']]
  const days = $derived(WINDOWS.some(([d]) => d === route.query.days) ? route.query.days : '30')
  const byCharts = $derived(f.chart || sort === 'chart')
  const set = (patch) => setQuery(queryFor({ ...f, ...patch }), { replace: false })
  const setSort = (v) => setQuery({ sort: v === 'added' ? '' : v })
  const clear = () => setQuery(queryFor(NO_FILTERS))

  let insights = $state(null)
  let insightsError = $state('')
  $effect(() => {
    const country = scope.country
    const win = Number(days)
    insightsError = ''
    return cached(`me:watchlist-insights:${country}:${win}:all`, (signal) => api.watchlistInsights(country, { days: win, services: 'all', signal }), {
      show: (r) => { insights = r; insightsError = '' },
      fail: (err, { cached }) => { if (!cached) { insights = null; insightsError = err.message } },
    })
  })
  // Films playing here now, for "In cinemas".
  let cinemas = $state(null)
  $effect(() => {
    const country = scope.country
    return cached(`pub:in-cinemas:${country}`, (signal) => api.inCinemas(country, signal), {
      show: (r) => (cinemas = new Set((r.items ?? []).map((x) => String(x.tmdb_id)))),
      fail: (_, { cached }) => { if (!cached) cinemas = new Set() },
    })
  })

  const myServices = $derived(insights?.my_services ?? [])
  const all = $derived(watchlistRows([...library.byKey.values()].filter((t) => t.status === 'watchlist'), joinInsights(insights), cinemas ?? new Set()))
  const found = $derived(filterRows(all, f))
  const rows = $derived(sortRows(found.rows, sort))
  const active = $derived(activeKeys(f))
  const genres = $derived([...new Set([...genresOf(all), ...f.genres])].map((g) => [g, g]))
  // Filters that need the insights wait for them instead of showing an empty list.
  const waiting = $derived((!insights && !insightsError && (f.chart || f.left || f.where === 'mine' || f.where === 'streaming')) || (f.where === 'cinema' && !cinemas))
  const minutes = $derived(rows.reduce((n, r) => n + (r.kind === 'movie' ? r.runtime ?? 0 : 0), 0))
  const noun = (n) => (f.kind === 'movie' ? (n === 1 ? 'film' : 'films') : f.kind === 'tv' ? (n === 1 ? 'show' : 'shows') : n === 1 ? 'title' : 'titles')
  const summary = $derived([
    active.length ? `${rows.length} of ${all.length} ${noun(all.length)}` : `${all.length} ${noun(all.length)}`,
    minutes && f.kind !== 'tv' ? hm(minutes) : '',
  ].filter(Boolean).join(' · '))
  const unknown = $derived([
    found.unknown.length ? `${found.unknown.length} with no known length` : '',
    found.unknown.imdb ? `${found.unknown.imdb} with no IMDb rating` : '',
  ].filter(Boolean).join(' and '))
  const limiting = $derived(!rows.length && active.length ? mostLimiting(all, f) : null)

  // A window's worth of charts still on its way: the rows stay, dimmed after 250 ms.
  let dim = $state(false)
  $effect(() => {
    if (!waiting) return void (dim = false)
    return after(SKELETON_DELAY, () => (dim = true))
  })
  let sheet = $state(null)

  const year = (d) => (d ? d.slice(0, 4) : '')
  const facts = (t) => [t.tmdb_kind === 'tv' ? 'Show' : 'Film', year(t.release_date), t.runtime ? (t.tmdb_kind === 'tv' ? `${t.runtime} min episodes` : hm(t.runtime)) : '', t.watch_count ? `watched ${t.watch_count}×` : ''].filter(Boolean).join(' · ')
  const remove = (t) => bookmark(t.tmdb_kind, t.tmdb_id, t)
  const motion = listMotion(() => rows.map((r) => libKey(r.kind, r.t.tmdb_id)), () => `${JSON.stringify(f)}:${sort}:${days}:${scope.country}:${!!insights}:${!!cinemas}`)
  const log = (t) => onlog({ kind: t.tmdb_kind, id: t.tmdb_id, name: t.title, poster: t.poster_path, season: 1 })
  const KINDS = [['', 'Films and shows'], ['movie', 'Films'], ['tv', 'Shows']]
  const say = (k, off) => (isOn(f, k) ? filterLabel(f, k) : off)
  const ways = (s) => `${s.name}${s.ways.length > 1 ? ` · ${s.ways.length} ways` : ''}${s.mine ? ' · one of your services' : ''}`
</script>

<div class="page">
  <header class="head">
    <h1>Watchlist</h1>
    <span class="count num" role="status">{#if library.loaded}<RollCounts text={summary} />{/if}</span>
  </header>

  {#if library.loaded && all.length}
    <div class="filters" role="group" aria-label="Filters">
      <FilterMenu label={say('kind', 'Films and shows')} on={isOn(f, 'kind')} options={KINDS} value={f.kind} onpick={(kind) => set({ kind })} />
      <FilterMenu label={say('length', 'Any length')} on={isOn(f, 'length')} options={LENGTHS} value={f.length} onpick={(length) => set({ length })} />
      <FilterMenu label={say('genres', 'Genre')} on={isOn(f, 'genres')} options={genres} value={f.genres} multi onpick={(g) => set({ genres: g })} />
      <FilterMenu label={say('where', 'Where to watch')} on={isOn(f, 'where')} options={PLACES} value={f.where} onpick={(where) => set({ where })} />
      <FilterMenu label={say('imdb', 'Rating')} on={isOn(f, 'imdb')} options={IMDB} value={f.imdb} onpick={(imdb) => set({ imdb })} />
      <button type="button" class="toggle" aria-pressed={f.chart} onclick={() => set({ chart: !f.chart })}>On a chart</button>
      <button type="button" class="toggle" aria-pressed={f.left} onclick={() => set({ left: !f.left })}>Left a service</button>
      {#if active.length}<button type="button" class="clear" onclick={clear}>Clear all</button>{/if}
      <span class="push"></span>
      {#if byCharts}<FilterMenu label={WINDOWS.find(([d]) => d === days)[1]} options={WINDOWS} value={days} align="right" onpick={(d) => setQuery({ days: d === '30' ? '' : d })} />{/if}
      <FilterMenu label="Sort: {SORTS.find(([v]) => v === sort)[1].toLowerCase()}" options={SORTS} value={sort} align="right" onpick={setSort} />
    </div>
    <div class="narrow">
      <button type="button" class="btn-secondary" onclick={() => sheet.showModal()}>Filter{#if active.length}<span class="n num">{active.length}</span>{/if}</button>
      {#each active as k (k)}<button type="button" class="chip" aria-label="Remove filter: {filterLabel(f, k)}" onclick={() => setQuery(queryFor(without(f, k)))}>{filterLabel(f, k)}<span aria-hidden="true">×</span></button>{/each}
    </div>
  {/if}
  {#if unknown}<p class="note">{unknown} left out.</p>{/if}
  {#if insightsError}<p class="note">Chart and streaming details didn’t load ({insightsError}); your list is still here.</p>{/if}

  {#if !library.loaded}
    <div class="skeleton" style="height:320px" aria-busy="true" aria-label="Loading"></div>
  {:else if !all.length}
    <EmptyPage heading="Nothing on your watchlist" text="Titles you save wait here, with where they stream and whether they’re charting." art="" action={{ label: 'Find something', href: '#/discover' }} arrives />
  {:else if f.where === 'mine' && insights && !myServices.length}
    <EmptyPage heading="Which services do you pay for?" text="Pick them once, and this shows what on your watchlist you can watch without paying for anything else." action={{ label: 'Pick your services', href: '#/discover?tab=services' }} />
  {:else if waiting && !rows.length}
    <div class="skeleton" style="height:320px" aria-busy="true" aria-label="Loading where your watchlist is streaming"></div>
  {:else if !rows.length}
    <EmptyPage heading="Nothing matches all of that" text={limiting ? `Without “${filterLabel(f, limiting.key)}” there ${limiting.n === 1 ? 'is' : 'are'} ${limiting.n}.` : 'No title on your watchlist fits these filters.'}
      action={limiting ? { label: `Take off ${filterLabel(f, limiting.key)}`, onclick: () => setQuery(queryFor(without(f, limiting.key))) } : { label: 'Clear all', onclick: clear }} />
  {:else}
    <div class={['table-wrap held', { dim }]} {@attach fromAction(easeHeight, () => motion.size)}>
      <table class="list">
        <caption class="sr">Your watchlist, {rows.length} titles</caption>
        <thead>
          <tr><th scope="col">Title</th>{#if byCharts}<th scope="col">Charts</th>{/if}<th scope="col">Rating</th><th scope="col">Where to watch · {scope.country}</th><th scope="col"><span class="sr">Actions</span></th></tr>
        </thead>
        <tbody>
          {#each rows as r (r.kind + r.t.tmdb_id)}
            {const t = $derived(r.t)}
            <tr in:arrive={motion.play} out:leave={motion.play} animate:settle={motion.play}>
              <td class="title">
                <a class="cell" href="#/title/{t.tmdb_kind}/{t.tmdb_id}">
                  <Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} kind={t.tmdb_kind} tmdbId={t.tmdb_id} width={44} radius={5} size="w185" />
                  <span class="text">
                    <span class="name">{t.title}</span>
                    <span class="meta">{facts(t)}</span>
                    {#if t.watchlist_note}<span class="wnote">{t.watchlist_note}</span>{/if}
                  </span>
                </a>
              </td>
              {#if byCharts}
                <td class={['charts', { none: !r.charting }]}>
                  {#if r.charting}
                    <span class="rank num">No.&nbsp;{r.charting.best_rank}</span>
                    <span class="sub">{providerName(r.charting.provider)} {r.charting.category === 'tv_shows' ? 'shows' : 'films'} · {nearDay(r.charting.ranked_on)}</span>
                  {:else}<span class="muted">–</span>{/if}
                </td>
              {/if}
              <td class={['imdb num', { none: r.imdb == null }]}>{#if r.imdb != null}IMDb {r.imdb.toFixed(1)}{:else}<span class="muted">–</span>{/if}</td>
              <td class="where">
                {#if r.services.length}
                  <span class="providers">
                    {#each r.services.slice(0, 4) as s (s.name)}
                      <span class={['logo', { mine: s.mine }]} title={ways(s)}>
                        <ProviderLogo name={s.name} logo={s.logo} link={s.link} size={30} />
                        {#if s.mine}<span class="sr">(one of your services)</span>{/if}
                      </span>
                    {/each}
                    {#if r.services.length > 4}<span class="pill">+{r.services.length - 4}</span>{/if}
                  </span>
                {:else if r.cinema}
                  <span class="muted">In cinemas</span>
                {:else if r.left}
                  <span class="left">Left {r.left.provider_name} · {nearDay(r.left.observed_at)}</span>
                {:else}
                  <span class="muted">{insights ? 'Not on a subscription here' : '–'}</span>
                {/if}
              </td>
              <td class="me">
                <span class="actions">
                  <button class="round" title="Log a watch" aria-label="Log a watch of {t.title}" onclick={() => log(t)}><Icon name="plus" size={15} /></button>
                  <button class="round on" data-act="remove" title="Remove from watchlist" aria-label="Remove {t.title} from watchlist" onclick={() => remove(t)}><Icon name="bookmark-fill" size={15} /></button>
                  <TitleMenu {t} {onlog} />
                </span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="foot">Streaming and departures are what metareel has observed in {countryName(scope.country)}; services don’t publish when a title will leave. Watch provider data by JustWatch, via TMDB.</p>
  {/if}
</div>

<dialog bind:this={sheet} class="sheet" aria-labelledby="wf-h" onclick={(e) => { if (e.target === sheet) sheet.close() }}>
  <div class="sbox">
    <header><h2 id="wf-h">Filter</h2>{#if active.length}<button type="button" class="clear" onclick={clear}>Clear all</button>{/if}</header>
    {#snippet group(title, options, value, onpick, multi = false)}
      <fieldset><legend>{title}</legend><div class="opts">{#each options as [v, l] (v)}{const on = $derived(multi ? value.includes(v) : value === v)}<button type="button" aria-pressed={on} onclick={() => onpick(multi ? (on ? value.filter((x) => x !== v) : [...value, v]) : v)}>{l}</button>{/each}</div></fieldset>
    {/snippet}
    {@render group('Show', KINDS, f.kind, (kind) => set({ kind }))}
    {@render group('Length', LENGTHS, f.length, (length) => set({ length }))}
    {#if genres.length}{@render group('Genre', genres, f.genres, (g) => set({ genres: g }), true)}{/if}
    {@render group('Where to watch', PLACES, f.where, (where) => set({ where }))}
    {@render group('Rating', IMDB, f.imdb, (imdb) => set({ imdb }))}
    <fieldset><legend>Charts and services</legend><div class="opts"><button type="button" aria-pressed={f.chart} onclick={() => set({ chart: !f.chart })}>On a chart</button><button type="button" aria-pressed={f.left} onclick={() => set({ left: !f.left })}>Left a service</button></div></fieldset>
    {@render group('Sort by', SORTS, sort, setSort)}
    <button type="button" class="btn-primary show" onclick={() => sheet.close()}><RollCounts text="Show {rows.length} {noun(rows.length)}" /></button>
  </div>
</dialog>

<style>
  .page { padding: 20px var(--gutter) 48px; }
  .head { display: flex; align-items: baseline; gap: 14px; margin-bottom: 16px; }
  h1 { margin: 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .count { color: var(--text-muted); font-size: 15px; }

  .note { margin: 10px 0 0; color: var(--text-muted); }

  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 14px; }
  .push { flex: 1; }
  .toggle { height: 36px; padding: 0 14px; border: 0; border-radius: 18px; background: none; box-shadow: inset 0 0 0 1px var(--border-strong); color: var(--text-primary); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .toggle:hover { background: var(--bg-elevated); }
  .toggle[aria-pressed='true'] { background: var(--accent-primary); color: var(--accent-on); box-shadow: none; }
  .clear { height: 36px; padding: 0 10px; border: 0; background: none; color: var(--accent-yours); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .clear:hover { text-decoration: underline; text-underline-offset: 3px; }
  .narrow { display: none; }
  .chip { display: inline-flex; align-items: center; gap: 8px; flex: none; height: 40px; padding: 0 14px; border: 0; border-radius: 20px; background: var(--accent-primary); color: var(--accent-on); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .n { min-width: 20px; padding: 3px 5px; border-radius: 10px; background: var(--accent-yours); color: #1a0d05; font-size: 12px; text-align: center; }
  .sheet { width: min(520px, 100vw); max-width: none; max-height: 88dvh; margin: auto auto 0; padding: 0; border: 0; border-radius: 22px 22px 0 0; background: var(--bg-surface); color: var(--text-primary); }
  .sheet::backdrop { background: rgb(0 0 0 / 0.55); }
  .sbox { display: grid; gap: 16px; padding: 20px 16px max(16px, env(safe-area-inset-bottom)); }
  .sbox header { display: flex; align-items: center; justify-content: space-between; }
  .sbox h2 { margin: 0; font: 700 22px/1.2 var(--font-display); }
  fieldset { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; }
  legend { margin-bottom: 8px; padding: 0; color: var(--text-muted); font-size: 13px; font-weight: 600; }
  .opts { display: flex; flex-wrap: wrap; gap: 8px; }
  .opts button { min-height: 44px; padding: 0 16px; border: 0; border-radius: 22px; background: var(--bg-elevated); color: var(--text-primary); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .opts button[aria-pressed='true'] { background: var(--accent-primary); color: var(--accent-on); }
  .show { position: sticky; bottom: 0; justify-content: center; min-height: 48px; border-radius: 24px; }

  .table-wrap { overflow: auto hidden; }
  .list { width: 100%; border-collapse: separate; border-spacing: 0; }
  .list th { height: 34px; padding: 0 12px; color: var(--text-muted); font: 600 12.5px/1 var(--font-sans); text-align: left; white-space: nowrap; }
  .list td { height: 76px; padding: 8px 12px; vertical-align: middle; }
  .list tbody tr:not(:first-child) td { box-shadow: inset 0 1px 0 var(--border-subtle); }
  .list tbody tr:hover td { background: var(--bg-elevated); }
  .list tbody tr:hover td:first-child { border-radius: 12px 0 0 12px; }
  .list tbody tr:hover td:last-child { border-radius: 0 12px 12px 0; }
  .title { width: 44%; }
  .cell { display: flex; align-items: center; gap: 14px; min-width: 0; color: inherit; text-decoration: none; }
  .text { display: grid; gap: 2px; min-width: 0; }
  .name { font: 600 17px/1.2 var(--font-display); }
  .cell:hover .name { text-decoration: underline; text-underline-offset: 3px; }
  .meta { color: var(--text-muted); font-size: 13px; }
  .wnote { color: var(--text-muted); font: italic 400 14px/20px var(--font-display); }
  .charts, .imdb { white-space: nowrap; }
  .imdb { font-weight: 600; }
  .rank { display: block; color: var(--accent-yours); font: 700 18px/1.1 var(--font-display); }
  .sub { color: var(--text-muted); font-size: 12.5px; }
  .providers { display: flex; flex-wrap: wrap; gap: 6px; }
  .logo { display: inline-flex; border-radius: 7px; }
  .logo.mine { box-shadow: 0 0 0 2px var(--delta-up); }
  .left { color: var(--delta-down); font-weight: 600; white-space: nowrap; }
  .me { width: 1%; }
  .actions { display: flex; gap: 6px; }
  .round { display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }
  tr:hover .round { background: var(--bg-surface); }
  .round.on { background: var(--accent-yours); color: var(--bg-canvas); }
  .foot { margin: 14px 4px 0; color: var(--text-muted); font-size: 13px; }

  @media (max-width: 760px) {
    .filters { display: none; }
    .narrow { display: flex; align-items: center; gap: 8px; margin: 0 calc(var(--gutter) * -1) 12px; padding: 0 var(--gutter); overflow-x: auto; scrollbar-width: none; }
    .narrow .btn-secondary { flex: none; }
  }
  @media (max-width: 640px) {
    .list thead { display: none; }
    .list, .list tbody, .list tr, .list td { display: block; width: 100%; }
    .list tr { display: grid; grid-template-columns: 1fr auto; padding: 10px 0; box-shadow: inset 0 -1px 0 var(--border-subtle); }
    .list td { height: auto; padding: 4px 0; box-shadow: none !important; }
    .list .title { grid-column: 1 / -1; }
    .list .charts, .list .where, .list .imdb { grid-column: 1; padding-left: 58px; }
    .list .me { grid-row: 2; grid-column: 2; }
    .list .charts.none, .list .imdb.none { display: none; }
  }
</style>
