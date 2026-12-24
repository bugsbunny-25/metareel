<!-- Charts (#/charts?cat=tv|movies&date=YYYY-MM-DD): the Top 10 for the country and service
     picked here, for shows or films, on the latest day or a past one, with 14-day trends, scores
     and origin. -->
<script>
  import EmptyPage from '../components/EmptyPage.svelte'
  import Top10Row from '../components/Top10Row.svelte'
  import ScopePicker from '../components/ScopePicker.svelte'
  import RatingLogo from '../components/RatingLogo.svelte'
  import ChartDatePicker from '../components/ChartDatePicker.svelte'
  import { loadCharts, offersFor, tmdbKind, chartDateParam } from '../lib/charts.js'
  import { api } from '../lib/api.js'
  import { Held } from '../lib/held.svelte.js'
  import { library } from '../lib/library.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { scope, providerName, inCountry } from '../lib/scope.svelte.js'
  import { dayMonth } from '../lib/viz.js'
  import { bookmark } from '../lib/bookmark.js'

  let { onlog } = $props()

  const cat = $derived(route.query.cat === 'movies' ? 'movies' : 'tv')
  const date = $derived(chartDateParam(route.query.date))
  // The chart on screen, with the country and service it is for: it stays, dimmed, until the next is in.
  const charts = new Held()
  const data = $derived(charts.value?.data ?? null)
  const events = $derived(charts.value?.events ?? [])

  $effect(() => {
    const { country, provider } = scope
    const day = date
    const fetch = (signal) =>
      Promise.all([loadCharts(country, provider, signal, day), api.availabilityChanges(country, signal).catch(() => ({ events: [] }))])
        .then(([d, ch]) => ({ data: { ...d, country, provider }, events: ch.events ?? [] }))
    return charts.load(`pub:charts:${country}:${provider}:${day}`, fetch)
  })

  const chart = $derived(data ? (cat === 'tv' ? data.tv : data.movies) : null)
  const rows = $derived(chart?.entries.map((e) => {
    const kind = tmdbKind(e.item.kind)
    const state = library.get(kind, e.item.tmdb_id)
    return { ...e, state, offers: state?.status === 'watchlist' ? offersFor(events, kind, e.item.tmdb_id) : [] }
  }) ?? [])

  const onwatchlist = (e) => bookmark(tmdbKind(e.item.kind), e.item.tmdb_id, { title: e.item.name, poster_path: e.poster_path })
  const log = (entry) => onlog({ kind: tmdbKind(entry.item.kind), id: entry.item.tmdb_id, name: entry.item.name, poster: entry.poster_path, season: entry.item.season_number })
</script>

<div class="page">
  <header class="head">
    <h1>Top 10</h1>
    <div class="seg" role="tablist" aria-label="Chart">
      <button role="tab" aria-selected={cat === 'tv'} onclick={() => setQuery({ cat: 'tv' })}>Shows</button>
      <button role="tab" aria-selected={cat === 'movies'} onclick={() => setQuery({ cat: 'movies' })}>Movies</button>
    </div>
    <ScopePicker label="Top 10" />
    <ChartDatePicker country={scope.country} provider={scope.provider} value={date} shown={data?.date} onchange={(d) => setQuery({ date: d })} />
    {#if chart}<span class="scope held" class:dim={charts.dim}>{providerName(data.provider)} · {inCountry(data.country)} · {dayMonth(chart.date)}</span>{/if}
  </header>

  {#if charts.error}
    <p class="alert" role="alert">Couldn’t load this chart: {charts.error}</p>
  {:else if !data}
    <div class="skeleton" style="height:640px" aria-busy="true" aria-label="Loading"></div>
  {:else if !chart}
    <EmptyPage heading={date && !charts.busy ? `No chart on ${dayMonth(date)}` : 'No chart yet'} text={date && !charts.busy ? `There is no ${providerName(data.provider)} ${cat === 'tv' ? 'shows' : 'films'} chart in ${inCountry(data.country)} for it.` : `metareel is still collecting the ${providerName(data.provider)} ${cat === 'tv' ? 'shows' : 'films'} chart in ${inCountry(data.country)}.`} action={date && !charts.busy ? { label: 'Show the latest chart', onclick: () => setQuery({ date: '' }) } : null} />
  {:else}
    <div class="t10-wrap held" class:dim={charts.dim} aria-busy={charts.busy}>
      <table class="t10">
        <caption class="sr">{cat === 'tv' ? 'Shows' : 'Films'}: {providerName(data.provider)} Top 10 in {inCountry(data.country)} on {chart.date}</caption>
        <thead>
          <tr>
            <th scope="col"><span class="sr">Change</span></th>
            <th scope="col"><span class="sr">Rank</span></th>
            <th scope="col">Title</th>
            <th scope="col" class="hn">14 days</th>
            <th scope="col" class="hn right">Days</th>
            <th scope="col" class="hn right"><RatingLogo source="imdb" /></th>
            <th scope="col" class="hn right"><RatingLogo source="rt" /></th>
            <th scope="col" class="hn">Origin</th>
            <th scope="col"><span class="sr">Your list</span></th>
          </tr>
        </thead>
        <tbody>{#each rows as entry (entry.item.rank)}<Top10Row {entry} onlog={log} {onwatchlist} />{/each}</tbody>
      </table>
    </div>
    <p class="foot">Days counts dates on this chart. The 14-day line puts No. 1 at the top; gaps are days off the chart. Ratings come from IMDb and Rotten Tomatoes.</p>
  {/if}
</div>

<style>
  .page { padding: 20px var(--gutter) 40px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; margin-bottom: 14px; }
  h1 { margin: 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 30px; padding: 0 14px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-selected='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .scope { margin-left: auto; color: var(--text-muted); font-size: 14px; }
  .t10-wrap { container: top10 / inline-size; overflow-x: auto; }
  .t10 { width: 100%; border-collapse: separate; border-spacing: 0; }
  .t10 th { height: 34px; padding: 0 10px; color: var(--text-muted); font: 600 12.5px/1 var(--font-sans); text-align: left; white-space: nowrap; }
  .t10 th :global(.rating-logo) { vertical-align: middle; }
  .foot { margin: 14px 4px 0; color: var(--text-muted); font-size: 13px; }
  .alert { margin: 0; }
</style>
