<!-- Patterns (#/discover?tab=patterns&range=30|90&svc=1): how titles behave on the charts, from
     metareel's analytics: whether critics and charts agree (/analytics/ratings-vs-popularity), weekly
     versus all-at-once seasons (/analytics/release-patterns) and theaters to home
     (/analytics/release-windows), both over the last year, how debuts spread between countries (/analytics/spread-lag)
     and which countries watch alike (/analytics/country-similarity, every country). svc=1 narrows
     the chart-based panels to the service in the pickers at the top of Discover. Each panel loads on
     its own and says so when it fails. These used to live in the admin console's Insights page. -->
<script>
  import BarList from '../../components/BarList.svelte'
  import { api } from '../../lib/api.js'
  import { Held } from '../../lib/held.svelte.js'
  import { route, setQuery } from '../../lib/router.svelte.js'
  import { inCountry, countryName, providerName } from '../../lib/scope.svelte.js'
  import { addDays } from '../../lib/dates.js'
  import { tmdbKind } from '../../lib/charts.js'
  import { currentDay } from '../../lib/today.svelte.js'

  let { country, provider } = $props()

  const range = $derived(+route.query.range === 90 ? 90 : 30)
  const svc = $derived(route.query.svc === '1')

  // Each panel keeps its last result, and what that was loaded for, until its own next one is in.
  const panels = { rvp: new Held(), patterns: new Held(), windows: new Held(), spread: new Held(), similar: new Held() }
  $effect(() => {
    const at = { country, provider, svc }
    const cc = country, today = currentDay(), from = addDays(today, -(range - 1)), p = svc ? provider : undefined
    const load = (panel, name, params) => panels[panel].load(`pub:analytics:${name}:${JSON.stringify(params)}`, (signal) => api.analytics(name, params, signal), (data) => ({ data, at }))
    // Premieres need a finished window and films take weeks to reach digital, so a year of both.
    const year = addDays(today, -364)
    const stops = [
      load('rvp', 'ratings-vs-popularity', { country: cc, provider: p, from, to: today }),
      load('patterns', 'release-patterns', { country: cc, provider: p, from: year, to: today }),
      load('windows', 'release-windows', { country: cc, from: year, to: today }),
      load('spread', 'spread-lag', { provider: p, from, to: today }),
      load('similar', 'country-similarity', { provider: p, from, to: today }),
    ]
    return () => stops.forEach((stop) => stop())
  })
  const result = (h) => (h.error ? { failed: h.error } : h.value?.data ?? null)
  const atOf = (h) => h.value?.at ?? { country, provider, svc }
  const onService = (h) => { const at = atOf(h); return at.svc ? ` on ${providerName(at.provider)}` : '' }
  const rvp = $derived(result(panels.rvp)), patterns = $derived(result(panels.patterns)), windows = $derived(result(panels.windows))
  const spread = $derived(result(panels.spread)), similar = $derived(result(panels.similar))

  const PATTERN = { binge: 'All at once', batch: 'In batches', weekly: 'Weekly', daily: 'Daily', irregular: 'Irregular' }
  const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`)
  const days = (v) => (v == null ? '–' : `${Math.round(v)} d`)
  const pick = (patch) => setQuery(patch, { replace: true })
  const failed = (d) => d?.failed
  const href = (it) => (it.tmdb_id ? `#/title/${tmdbKind(it.kind)}/${it.tmdb_id}` : null)

  const weekly = $derived(patterns?.patterns?.find((r) => r.pattern === 'weekly'))
  const binge = $derived(patterns?.patterns?.find((r) => r.pattern === 'binge'))
  const pairs = $derived((similar?.pairs ?? []).slice(0, 10).map((x) => ({ label: `${countryName(x.a)} · ${countryName(x.b)}`, value: Math.round(x.jaccard * 100), note: `${x.shared} shared` })))
  const here = $derived((spread?.countries ?? []).find((c) => c.country === country))
  const WINDOWS = $derived(windows?.movies ? [['Theaters → digital', windows.theatrical_to_digital], ['Theaters → streaming', windows.theatrical_to_streaming], ['Digital → streaming', windows.digital_to_streaming]] : [])
  // One service can appear twice: seen as an offer and seen on its chart. Say which.
  const BASIS = { offer_added: 'offer seen', first_chart: 'first charted' }
  const firstService = $derived.by(() => {
    const rows = (windows?.streaming_by_provider ?? []).slice(0, 6)
    const count = {}
    for (const s of rows) count[providerName(s.provider)] = (count[providerName(s.provider)] ?? 0) + 1
    return rows.map((s) => {
      const name = providerName(s.provider)
      return { label: count[name] > 1 ? `${name} (${BASIS[s.basis] ?? s.basis})` : name, value: Math.round(s.lag.median_days), note: `${s.lag.titles} films` }
    })
  })
  // A KPI's footnote: didn't load, still loading, or what the panel found.
  const sub = (d, text) => (failed(d) ? 'didn’t load' : !d ? 'loading…' : text())
</script>

<div class="d-filters">
  <div class="d-seg" role="group" aria-label="Range">
    <button aria-pressed={range === 30} onclick={() => pick({ range: '' })}>Last 30 days</button>
    <button aria-pressed={range === 90} onclick={() => pick({ range: 90 })}>Last 90 days</button>
  </div>
  <div class="d-seg" role="group" aria-label="Services">
    <button aria-pressed={!svc} onclick={() => pick({ svc: '' })}>Every service</button>
    <button aria-pressed={svc} onclick={() => pick({ svc: '1' })}>{providerName(provider)}</button>
  </div>
</div>

<section class="d-kpis" aria-label="Patterns at a glance">
  <div class={['d-kpi held', { dim: panels.rvp.dim }]}><span class="k-label">Critics and charts</span><b class="num">{rvp?.correlation_points_imdb != null ? `r = ${rvp.correlation_points_imdb.toFixed(2)}` : '–'}</b><span class="k-sub">{sub(rvp, () => (rvp.with_imdb ? `IMDb rating vs points, ${rvp.with_imdb} titles` : 'too few rated titles'))}</span></div>
  <div class={['d-kpi held', { dim: panels.patterns.dim }]}><span class="k-label">Weekly seasons last</span><b class="num">{weekly ? `${weekly.median_days_in_top10} d` : '–'}</b><span class="k-sub">{sub(patterns, () => (weekly && binge ? `in a Top 10; all at once ${binge.median_days_in_top10} d` : weekly ? 'in a Top 10; no all-at-once seasons to compare' : 'no finished weekly seasons'))}</span></div>
  <div class={['d-kpi held', { dim: panels.windows.dim }]}><span class="k-label">Theaters to digital</span><b class="num">{days(windows?.theatrical_to_digital?.median_days)}</b><span class="k-sub">{sub(windows, () => (windows.movies ? `median, ${windows.movies} films in ${inCountry(windows.country)}` : 'no theatrical releases'))}</span></div>
  <div class={['d-kpi yours held', { dim: panels.spread.dim }]}><span class="k-label">Reaching {countryName(country)}</span><b class="num">{days(here?.arrival_lag?.median_days)}</b><span class="k-sub">{sub(spread, () => (here ? `after the first country, ${here.arrived} titles` : 'no arrivals here'))}</span></div>
</section>

<div class="grid">
  <section class={['panel pad held', { dim: panels.rvp.dim }]} aria-busy={panels.rvp.busy}>
    <h2>Do critics and charts agree?</h2>
    <p class="hint">Titles in a Top 10 in {inCountry(atOf(panels.rvp).country)}{onService(panels.rvp)}: well rated on IMDb but little watched, and the reverse.</p>
    {#if failed(rvp)}<p class="hint bad">Didn’t load: {rvp.failed}</p>
    {:else if !rvp}<div class="skeleton" style="height:220px"></div>
    {:else}
      <div class="pair">
        <div>
          <h3>Acclaimed, underwatched</h3>
          <ol class="rated">
            {#each rvp.acclaimed_underwatched.slice(0, 6) as it (it.title_id)}
              {const h = $derived(href(it))}
              <li><svelte:element this={h ? 'a' : 'span'} href={h} class="nm">{it.name}</svelte:element><span class="d-chip yours num">IMDb {it.imdb_rating}</span><span class="hint num">{it.points} pts</span></li>
            {:else}<li class="hint">None in this range.</li>{/each}
          </ol>
        </div>
        <div>
          <h3>Popular, poorly rated</h3>
          <ol class="rated">
            {#each rvp.popular_poorly_rated.slice(0, 6) as it (it.title_id)}
              {const h = $derived(href(it))}
              <li><svelte:element this={h ? 'a' : 'span'} href={h} class="nm">{it.name}</svelte:element><span class="d-chip num">IMDb {it.imdb_rating}</span><span class="hint num">{it.points} pts</span></li>
            {:else}<li class="hint">None in this range.</li>{/each}
          </ol>
        </div>
      </div>
    {/if}
  </section>

  <section class={['panel pad held', { dim: panels.patterns.dim }]} aria-busy={panels.patterns.busy}>
    <h2>Weekly or all at once</h2>
    <p class="hint">TV seasons that premiered in the last year{onService(panels.patterns)}, by how their episodes came out, and how they did in the {patterns?.window_days ?? 28} days after.</p>
    {#if failed(patterns)}<p class="hint bad">Didn’t load: {patterns.failed}</p>
    {:else if !patterns}<div class="skeleton" style="height:200px"></div>
    {:else if patterns.patterns.length}
      <div class="wrap">
        <table class="tbl">
          <thead><tr><th scope="col">Release</th><th scope="col" class="right">Seasons</th><th scope="col" class="right">Days in Top 10</th><th scope="col" class="right">Last day</th><th scope="col" class="right">On day 28</th></tr></thead>
          <tbody>
            {#each patterns.patterns as r (r.pattern)}
              <tr><td>{PATTERN[r.pattern] ?? r.pattern}</td><td class="right num">{r.seasons}</td><td class="right num">{r.median_days_in_top10}</td><td class="right num">{r.median_last_day}</td><td class="right num">{pct(r.share_still_charting_day_28)}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="hint">Medians per season and chart. {patterns.excluded?.in_progress ?? 0} seasons are still inside their window.</p>
    {:else}<p class="hint">No season has a finished window yet.</p>{/if}
  </section>

  <section class={['panel pad held', { dim: panels.windows.dim }]} aria-busy={panels.windows.busy}>
    <h2>Theaters to home</h2>
    <p class="hint">Films released in theaters in {inCountry(windows?.country ?? atOf(panels.windows).country)} in the last year: days until their digital release, and until they were seen streaming.</p>
    {#if failed(windows)}<p class="hint bad">Didn’t load: {windows.failed}</p>
    {:else if !windows}<div class="skeleton" style="height:200px"></div>
    {:else if WINDOWS.length}
      <div class="wrap">
        <table class="tbl">
          <thead><tr><th scope="col">Window</th><th scope="col" class="right">Films</th><th scope="col" class="right">Median</th><th scope="col" class="right">≤ 17 d</th><th scope="col" class="right">≤ 45 d</th></tr></thead>
          <tbody>
            {#each WINDOWS as [label, s] (label)}
              <tr><td>{label}</td><td class="right num">{s.titles}</td><td class="right num">{days(s.median_days)}</td><td class="right num">{s.within_days['17']}</td><td class="right num">{s.within_days['45']}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if firstService.length}
        <h3>Theaters to streaming, by the first service</h3>
        <BarList items={firstService} unit=" d" />
      {/if}
    {:else}<p class="hint">No theatrical releases with dates here in the last year.</p>{/if}
  </section>

  <section class={['panel pad held', { dim: panels.spread.dim }]} aria-busy={panels.spread.busy}>
    <h2>How titles spread</h2>
    <p class="hint">Days after a title first charts in one country until it charts in another{onService(panels.spread).replace(' on', ', on')}.</p>
    {#if failed(spread)}<p class="hint bad">Didn’t load: {spread.failed}</p>
    {:else if !spread}<div class="skeleton" style="height:200px"></div>
    {:else if spread.countries.length}
      <p class="d-note">{spread.titles} debuts · {spread.multi_country} reached two or more countries · {spread.simultaneous} the same day · median arrival {days(spread.summary.median_days)}</p>
      <div class="wrap scroll">
        <table class="tbl">
          <thead><tr><th scope="col">Country</th><th scope="col" class="right">Debuted here</th><th scope="col" class="right">Arrived later</th><th scope="col" class="right">Median lag</th></tr></thead>
          <tbody>
            {#each spread.countries as c (c.country)}
              <tr class={{ cur: c.country === country }}><td>{countryName(c.country)}</td><td class="right num">{c.origin}</td><td class="right num">{c.arrived}</td><td class="right num">{days(c.arrival_lag.median_days)}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}<p class="hint">Needs charts from two or more countries with 30 days of history.</p>{/if}
  </section>

  <section class={['panel pad held', { dim: panels.similar.dim }]} aria-busy={panels.similar.busy}>
    <h2>Countries that watch alike</h2>
    <p class="hint">Share of Top 10 titles two countries have in common{onService(panels.similar)}, of the titles in either.</p>
    {#if failed(similar)}<p class="hint bad">Didn’t load: {similar.failed}</p>
    {:else if !similar}<div class="skeleton" style="height:200px"></div>
    {:else if pairs.length}<BarList items={pairs} unit="%" />
    {:else}<p class="hint">Needs charts from two or more countries.</p>{/if}
  </section>
</div>
<p class="d-source">Computed by metareel from the FlixPatrol Top 10 charts it stores, TMDB episodes and release dates, and IMDb ratings.</p>

<style>
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
  h3 { margin: 6px 0 2px; font: 600 14px/1.3 var(--font-sans); color: var(--text-muted); }
  .bad { color: var(--delta-down); }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .rated { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .rated li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 8px; font-size: 14px; }
  .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; text-decoration: none; }
  a.nm:hover { text-decoration: underline; text-underline-offset: 3px; }
  .wrap { overflow-x: auto; margin: 0 -12px; }
  .wrap.scroll { max-height: 360px; overflow-y: auto; }
  .tbl td { height: 38px; white-space: nowrap; }
  tr.cur td { color: var(--accent-yours); font-weight: 700; }
  @media (max-width: 960px) {
    .grid { grid-template-columns: 1fr; }
  }
  @media (max-width: 560px) {
    .pair { grid-template-columns: 1fr; }
  }
</style>
