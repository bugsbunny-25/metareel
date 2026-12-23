<!-- Title page. A hero tinted from the poster, then the attention chart, timeline, In numbers and
     current positions. A title that never charted keeps the hero, details, In numbers and where to
     watch, and loses every chart panel. Sections that failed to load say so in place.
     The hero shows as soon as the overview and your state are in (two requests in parallel); the
     timeline, pageviews, Top 10 run, availability history and credits fill in after, in space kept
     for them. undefined = still loading, null = none. -->
<script>
  import Poster from '../components/Poster.svelte'
  import Icon from '../components/Icon.svelte'
  import RatingLogo from '../components/RatingLogo.svelte'
  import ProviderLogo from '../components/ProviderLogo.svelte'
  import Top10Badge from '../components/Top10Badge.svelte'
  import Top10Graph, { graphOrder } from '../components/Top10Graph.svelte'
  import { top10Of } from '../lib/top10now.svelte.js'
  import { api } from '../lib/api.js'
  import { takeOverview, titleKey } from '../lib/prefetch.js'
  import { cached } from '../lib/cache.js'
  import { caseOf, isBoxSet, label } from '../lib/discs.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { scope, countryName, providerName } from '../lib/scope.svelte.js'
  import { prefs } from '../lib/prefs.svelte.js'
  import { sampleColor, seriesPath, compact, dayMonth } from '../lib/viz.js'
  import { offersWatchlist, progressById, titleState } from '../lib/title-state.js'
  import TitleMenu from '../components/TitleMenu.svelte'
  import { addDays, localDay } from '../lib/dates.js'
  import { statusLabel } from '../lib/status.js'
  import { bookmark } from '../lib/bookmark.js'
  import { stars } from '../lib/rows.js'
  import Mark from '../components/Mark.svelte'
  import Roll from '../components/Roll.svelte'
  import { fade } from 'svelte/transition'
  import { duration } from '../lib/motion.js'

  let { kind, id, onlog } = $props()
  // Netflix-style: the best place this title holds in a Top 10 in your country today.
  const top = $derived(top10Of(kind, id))

  // Your copies holding this title (a box set's parts included), for "On your shelf".
  let shelf = $state([])
  $effect(() => {
    const k = kind, tid = id
    return cached(`me:discs:${k}:${tid}`, (signal) => api.discs({ tmdb_kind: k, tmdb_id: tid }, signal), {
      show: (r) => (shelf = r.items),
      fail: (_, { cached }) => { if (!cached) shelf = [] },
    })
  })

  let loading = $state(true)
  let error = $state('')
  let d = $state(null)
  let tint = $state(null)

  $effect(() => {
    const k = kind, tid = id, country = scope.country
    loading = true
    error = ''
    d = null
    tint = null
    // A title seen before paints whole from the read cache (lib/cache.js, a me: key since it
    // holds your state) and the refresh replaces it in one go; otherwise the hero shows after
    // the first step. Each step checks the abort first: a newer title or country owns the page by then.
    let painted = false
    return cached(titleKey(k, tid, country), async (signal) => {
      let head = null
      const rest = await load(k, tid, country, signal, (x) => {
        head = x
        if (!signal.aborted && !painted) { d = x; loading = false }
      })
      return { ...head, ...rest }
    }, {
      show: (x) => { d = x; painted = true; loading = false },
      // Only the first step can fail the page; the second's requests each fail in place.
      fail: (err, { cached }) => {
        if (cached) return
        error = err.status === 404 ? 'metareel doesn’t know this title.' : err.message
        loading = false
      },
    })
  })

  async function load(k, tid, country, signal, show) {
    // A title outside metareel's catalogue (an obscure film you logged) has no overview;
    // /me/titles still returns its TMDB basics, which is enough for the collapsed page.
    const [ov, mine] = await Promise.all([
      // A hover may have started it already (lib/prefetch.js).
      (takeOverview(k, tid) ?? api.overview(k, tid, signal)).catch((e) => { if (e.status === 404) return null; throw e }),
      api.myTitle(k, tid, signal).catch(() => null),
    ])
    if (!ov && !mine?.title) throw Object.assign(new Error('not found'), { status: 404 })
    const charted = !!ov && (mine?.title?.charted ?? (ov.stats?.appearances ?? 0) > 0)
    // The hero and everything known from these two shows now; the rest is undefined until it lands.
    show({ ov: ov ?? {}, catalogued: !!ov, mine, charted, timeline: undefined, history: undefined, offerHistory: undefined, credits: undefined, rankings: undefined })
    const [timeline, history, offerHistory, credits, rankings] = await Promise.all([
      charted ? api.timeline(k, tid, country, signal).catch((e) => ({ failed: e.message })) : null,
      charted ? api.history(k, tid, signal).catch((e) => ({ failed: e.message })) : null,
      ov ? api.availabilityHistory(k, tid, signal).catch(() => null) : null,
      // Stored for catalogued titles; fetched live from TMDB for the rest.
      api.credits(k, tid, signal).catch(() => null),
      // The Top 10 graph covers the last 30 days at most.
      charted ? api.rankings(k, tid, signal, addDays(localDay(), -29)).catch(() => null) : null,
    ])
    return { timeline, history, offerHistory, credits, rankings: rankings?.rankings ?? [] }
  }

  const m = $derived(d?.ov.metadata ?? d?.mine?.title ?? {})
  const errs = $derived(d?.ov.errors ?? {})
  // Once the library has loaded, its map is authoritative (so removing an unwatched title
  // from the watchlist doesn't fall back to the stale d.mine.state snapshot).
  const state = $derived(d ? (library.loaded ? library.get(kind, id) : (library.get(kind, id) ?? d.mine?.state ?? null)) : null)
  let queue = $state.raw(null)
  $effect(() => {
    if (kind !== 'tv') return
    return cached('me:show-queue', (signal) => api.showQueue(undefined, signal), { show: (r) => (queue = r) })
  })
  const progress = $derived(kind === 'tv' ? progressById(queue).get(String(id)) ?? null : null)
  const yours = $derived(titleState(kind, state, progress))
  const lib = $derived(library.get(kind, id))
  const watchlistPending = $derived(library.pending.has(libKey(kind, id)))
  // The tint: the server's poster colour (with your state, so it's there on the first frame);
  // sampled from the poster only when the server has none.
  const serverTint = $derived(d?.mine?.title?.poster_color ?? null)
  $effect(() => {
    if (serverTint || !m.poster_path) return
    const want = m.poster_path
    sampleColor(`https://image.tmdb.org/t/p/w154${want}`).then((c) => { if (m.poster_path === want) tint = c })
  })
  const tintCss = $derived(serverTint ? `color-mix(in srgb, ${serverTint} 40%, transparent)` : tint ? `rgb(${tint.join(' ')} / 0.4)` : 'transparent')
  // Keep room for the Top 10 run while it loads, when the overview says there will be one: a
  // chart day in the graph's 30 days in one of its countries.
  const since = addDays(localDay(), -29)
  const graphDue = $derived(d?.charted && (d.ov.stats?.charts ?? []).some((c) => c.last_date >= since && graphOrder().includes(c.country)))

  const LABEL = { season_premiere: 'Season premiere', chart_debut: 'Debut', chart_peak: 'Peak', release: 'Release', netflix_premiere: 'Premiere' }
  const TYPE = { chart_debut: 'Chart', chart_peak: 'Chart', chart_number_one: 'Chart', chart_reentry: 'Chart', season_premiere: 'Release', release: 'Release',
    netflix_premiere: 'Release', rating_changed: 'Rating', pageview_spike: 'Attention', netflix_top10_week: 'Netflix', netflix_engagement: 'Netflix',
    availability_added: 'Streaming', availability_removed: 'Streaming' }

  const W = 640, H = 150
  const GRAPH_H = 212 // the Top 10 run panel's height (measured)
  const wiki = $derived(d?.history?.wikipedia?.points ?? [])
  const s = $derived(wiki.length > 1 ? seriesPath(wiki.map((p) => p.views), W, H, 4) : null)
  const events = $derived(d?.timeline?.events ?? [])
  const marks = $derived(s ? events.filter((e) => LABEL[e.type]).map((e) => ({ ...e, i: wiki.findIndex((p) => p.date === e.date) })).filter((x) => x.i >= 0).slice(0, 3) : [])
  const story = $derived(events.filter((e) => e.type !== 'rating_changed').slice(0, 6))
  const positions = $derived(d?.ov.current_positions ?? [])
  const best = $derived(positions.length ? positions.reduce((a, b) => (b.rank < a.rank ? b : a)) : null)
  const r = $derived(d?.ov.ratings ?? null)
  const tmdbScore = $derived(r?.sources?.find((x) => x.source === 'tmdb')?.value ?? m.vote_average ?? null)
  // Where to watch: the chart country, or any country in your order (Settings), picked here.
  const whereOptions = $derived([...new Set([scope.country, ...(prefs.values.countries ?? [])])])
  let wherePicked = $state(null)
  const where = $derived(wherePicked && whereOptions.includes(wherePicked) ? wherePicked : scope.country)
  const here = $derived(d?.ov.availability?.countries?.[where] ?? null)
  // One logo per service: plan tiers ("Netflix Standard with Ads", "… Amazon Channel") collapse
  // into the base service when it's there.
  const streaming = $derived.by(() => {
    const seen = new Map()
    for (const p of here?.flatrate ?? []) if (!seen.has(p.provider_name)) seen.set(p.provider_name, p)
    const all = [...seen.values()]
    return all.filter((p) => !all.some((o) => o !== p && p.provider_name.startsWith(o.provider_name + ' ')))
  })
  // Warm the logos of the other countries in your order, so a switch doesn't wait on images.
  $effect(() => {
    const all = d?.ov.availability?.countries
    if (!all) return
    for (const c of whereOptions) {
      for (const p of all[c]?.flatrate ?? []) if (p.logo_path) new Image().src = `https://image.tmdb.org/t/p/w92${p.logo_path}`
    }
  })
  const lastRemoved = $derived((d?.offerHistory?.events ?? []).filter((e) => e.country === where && e.event === 'removed' && e.monetization === 'flatrate').at(-1) ?? null)
  const nfViews = $derived(d?.ov.netflix?.total_views || 0)

  // Cast & crew (stored once the credits job has run, else live from TMDB). Crew are grouped
  // into the lines a credits block reads as.
  const cast = $derived(d?.credits?.cast ?? [])
  const CREW = { Director: 'Directed by', Creator: 'Created by', Screenplay: 'Written by', Writer: 'Written by', Teleplay: 'Written by', Story: 'Story by',
    Novel: 'Based on the novel by', Characters: 'Characters by', 'Original Music Composer': 'Music by', 'Director of Photography': 'Cinematography by' }
  const crew = $derived.by(() => {
    const g = new Map()
    for (const c of d?.credits?.crew ?? []) {
      const label = CREW[c.job]
      if (!label) continue
      const list = g.get(label) ?? []
      if (!list.some((x) => x.person_id === c.person_id)) list.push(c)
      g.set(label, list)
    }
    const order = [...new Set(Object.values(CREW))]
    return [...g].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
  })
  let castAll = $state(false)

  const toggleWatchlist = () => bookmark(kind, id, { title: m.title, poster_path: m.poster_path })
  // A film's watch on its way: it says "Watched" with your stars at once. (One episode of a show
  // doesn't make the show watched, so a show waits for the reply.)
  let sent = $state(null) // { rating }
  let refused = $state(false)
  const watched = $derived(yours.watched || !!sent)
  const stateText = $derived(sent ? ['Watched', stars(sent.rating)].filter(Boolean).join(' · ') : yours.text)
  const log = () => onlog({
    kind, id, name: m.title, poster: m.poster_path, season: m.number_of_seasons || 1,
    onsent: (w) => { refused = false; if (kind === 'movie') sent = { rating: w.rating } },
    onsaved: () => (sent = null),
    onfailed: () => { refused = true; sent = null },
  })
</script>

{#if error}
  <p class="alert" role="alert">{error}</p>
{:else if loading || !d}
  <div class="page" aria-busy="true" aria-label="Loading"><div class="skeleton" style="height:260px"></div></div>
{:else}
  <article class="page">
    <header class="head" style:--tint={tintCss}>
      <div class="art"><Poster path={m.poster_path} seed={id} title={m.title ?? ''} width={d.charted ? 150 : 124} radius={10} /></div>
      <div class="copy">
        <p class="kicker">{kind === 'tv' ? 'Series' : 'Film'}{#if m.genres?.length}{' · '}{m.genres.slice(0, 2).join(', ')}{/if}</p>
        {#if top}
          <p class="top10"><Top10Badge size={24} /><b>No. {top.rank} in {top.category === 'tv_shows' ? 'shows' : 'films'} today</b><span class="muted">on {providerName(top.provider)} in {countryName(scope.country)}</span></p>
        {/if}
        <h1>{m.title}</h1>
        <p class="meta">
          {#if kind === 'tv'}{m.number_of_seasons || '?'} season{m.number_of_seasons === 1 ? '' : 's'}{#if m.number_of_episodes}{' · '}{m.number_of_episodes} episodes{/if}{:else if m.runtime}{Math.floor(m.runtime / 60)} h {m.runtime % 60} min{/if}{#if m.release_date}{' · '}{m.release_date.slice(0, 4)}{/if}
        </p>
        {#if m.overview}<p class="overview">{m.overview}</p>{/if}
        <div class="actions">
          <button class="btn-primary" type="button" onclick={log}><Icon name="plus" size={17} /><Roll text={watched ? 'Log again' : 'Log a watch'} back={refused} /></button>
          {#if offersWatchlist(yours) && !watched}
            <button class="btn-secondary" class:pending-write={watchlistPending} type="button" aria-pressed={yours.onWatchlist} aria-busy={watchlistPending} title={watchlistPending ? 'Saving…' : undefined} onclick={toggleWatchlist}>
              <Mark name="bookmark" on={yours.onWatchlist} live={watchlistPending} /><Roll text={yours.onWatchlist ? 'On watchlist' : 'Add to watchlist'} back={!yours.onWatchlist} />
            </button>
          {/if}
          {#if kind === 'tv'}<a class="btn-secondary" href="#/show/{id}"><Icon name="list" size={16} />Episodes</a>{/if}
          {#each shelf as c (c.id)}
            <a class="yours shelf" href="#/collection/{c.id}" title="On your shelf"><span class="fmt" style:background={caseOf(c.release.media_format).band} style:color={caseOf(c.release.media_format).text}>{label('format', c.release.media_format)}</span>{c.release.edition || (isBoxSet(c.release) ? c.release.title : 'On your shelf')}</a>
          {/each}
          {#if yours.watched && lib}<TitleMenu t={lib} {onlog} {progress} align="left" />{/if}
          <span class="yours state" class:none={!stateText} class:pending-write={!!sent}>{#if watched}<Mark name="check" size={15} on live={!!sent} />{/if}<Roll text={stateText} back={refused} /></span>
        </div>
      </div>
    </header>

    {#if d.rankings === undefined}
      {#if graphDue}<div class="t10"><div class="skeleton" style="height:{GRAPH_H}px" aria-busy="true" aria-label="Loading the Top 10 run"></div></div>{/if}
    {:else}
      <div class="t10"><Top10Graph rankings={d.rankings} /></div>
    {/if}

    <div class="grid">
      <div class="col">
        {#if d.charted}
          <section class="panel">
            <div class="panel-h"><h2>Attention</h2><span class="hint">Daily Wikipedia pageviews{#if s}{' · '}peak {compact(s.max)} a day{/if}</span></div>
            {#if d.history === undefined}
              <div class="skeleton chart-sk" aria-busy="true" aria-label="Loading pageviews"></div>
            {:else if d.history?.failed}
              <p class="note">Pageviews didn’t load: {d.history.failed}</p>
            {:else if s}
              <svg class="chart" viewBox="0 0 {W} {H + 18}" role="img" aria-label="Daily Wikipedia pageviews over {wiki.length} days, with key events marked">
                <path d={s.area} fill="var(--accent-yours)" opacity="0.14" />
                <path d={s.line} fill="none" stroke="var(--accent-yours)" stroke-width="1.75" stroke-linejoin="round" />
                {#each marks as x}<line x1={s.x(x.i)} x2={s.x(x.i)} y1="4" y2={H - 4} stroke="var(--text-muted)" stroke-dasharray="2 3" />{/each}
                {#if marks.length}
                  <text x={Math.max(...marks.map((x) => s.x(x.i))) - 6} y={H + 14} text-anchor="end" class="ann">{marks.slice().sort((a, b) => a.i - b.i).map((x) => `${LABEL[x.type]} ${dayMonth(x.date)}`).join(' · ')}</text>
                {/if}
              </svg>
              <p class="source">Source: Wikimedia pageviews, via metareel.</p>
            {:else}
              <p class="note">No Wikipedia article is linked to this title yet.</p>
            {/if}
          </section>
          <section class="panel">
            <div class="panel-h"><h2>Timeline</h2><span class="hint">Key events{#if d.timeline?.total}{' · '}{d.timeline.total} in all{/if}</span></div>
            {#if d.timeline === undefined}
              <div class="skeleton tl-sk" aria-busy="true" aria-label="Loading the timeline"></div>
            {:else if d.timeline?.failed}
              <p class="note">The timeline didn’t load: {d.timeline.failed}</p>
            {:else if story.length}
              <table class="tbl">
                <tbody>
                  {#each story as e}
                    <tr><td class="num muted w-date"><time datetime={e.date}>{dayMonth(e.date)}</time></td><td class="w-type"><span class="pill">{TYPE[e.type] ?? 'Event'}</span></td><td class="wrap">{e.summary}</td></tr>
                  {/each}
                </tbody>
              </table>
            {:else}
              <p class="note">Nothing on the timeline yet.</p>
            {/if}
          </section>
        {:else}
          <section class="panel pad">
            <h2>No chart history</h2>
            <p class="note">This title hasn’t charted in any country metareel tracks, so there is no run, timeline or attention data to show.{#if !d.catalogued}{' '}Its details come from TMDB.{/if}</p>
          </section>
        {/if}
      </div>

      <div class="col">
        <section class="panel pad numbers">
          <h2>In numbers</h2>
          <dl>
            {#if d.charted && best}
              <dt>Best rank now</dt><dd class="num">No.&nbsp;{best.rank} · {best.country}</dd>
            {/if}
            {#if d.charted && d.ov.stats}
              <dt>Peak rank</dt><dd class="num">No.&nbsp;{d.ov.stats.peak_rank ?? '–'}</dd>
              <dt>Days at No. 1</dt><dd class="num">{d.ov.stats.days_at_number_1 ?? 0}</dd>
              <dt>Charted in</dt><dd class="num">{d.ov.stats.countries?.length ?? 0} {d.ov.stats.countries?.length === 1 ? 'country' : 'countries'}</dd>
            {/if}
            {#if nfViews}<dt>Netflix views</dt><dd class="num">{compact(nfViews)}</dd>{/if}
            {#if !d.charted}
              {#if m.release_date}<dt>Released</dt><dd class="num">{m.release_date.slice(0, 4)}</dd>{/if}
              {#if m.runtime}<dt>Runtime</dt><dd class="num">{m.runtime} min</dd>{/if}
              {#if m.genres?.length}<dt>Genres</dt><dd>{m.genres.join(', ')}</dd>{/if}
            {/if}
            {#if errs.ratings}
              <dt>Ratings</dt><dd class="muted">didn’t load</dd>
            {:else}
              {#if r?.imdb?.rating != null}<dt><RatingLogo source="imdb" height={17} /></dt><dd class="num" class:stale={r.stale}>{r.imdb.rating.toFixed(1)}{#if r.imdb.votes}{' '}<span class="muted">· {compact(r.imdb.votes)} votes</span>{/if}</dd>{/if}
              {#if r?.rotten_tomatoes?.critics_score != null}<dt><RatingLogo source="rt" rotten={r.rotten_tomatoes.critics_score < 60} certified={!!r.rotten_tomatoes.certified_fresh} height={20} title="Tomatometer{r.rotten_tomatoes.certified_fresh ? ', Certified Fresh' : ''}" /></dt><dd class="num" class:stale={r.stale}>{r.rotten_tomatoes.critics_score}%</dd>{/if}
              {#if r?.rotten_tomatoes?.audience_score != null}<dt><RatingLogo source="rt-audience" rotten={r.rotten_tomatoes.audience_score < 60} height={20} title="Popcornmeter (audience score)" /></dt><dd class="num" class:stale={r.stale}>{r.rotten_tomatoes.audience_score}%</dd>{/if}
              {#if tmdbScore}<dt><RatingLogo source="tmdb" height={18} /></dt><dd class="num">{Number(tmdbScore).toFixed(1)}</dd>{/if}
              {#if r?.stale}<dt>Ratings</dt><dd class="stale">not refreshed, last known</dd>{/if}
            {/if}
            <dt>Your status</dt>
            <dd class="you">{yours.text || (state ? statusLabel(state) : 'Not tracked')}</dd>
          </dl>
        </section>

        {#if d.charted && positions.length}
          <section class="panel">
            <div class="panel-h"><h2>Current positions</h2></div>
            <table class="tbl">
              <thead><tr><th scope="col">Country</th><th scope="col">Service</th><th scope="col" class="right">Rank</th></tr></thead>
              <tbody>{#each positions as p}<tr><td>{countryName(p.country)}</td><td class="muted">{providerName(p.provider)}</td><td class="right"><span class="rk num" class:one={p.rank === 1}>{p.rank}</span></td></tr>{/each}</tbody>
            </table>
          </section>
        {/if}

        <section class="panel pad">
          {#if whereOptions.length > 1}
            <div class="wh">
              <h2>Where to watch</h2>
              <div class="seg" role="group" aria-label="Country">
                {#each whereOptions as c (c)}<button aria-pressed={c === where} title={countryName(c)} onclick={() => (wherePicked = c)}>{c}</button>{/each}
              </div>
            </div>
          {:else}
            <h2>Where to watch · {where}</h2>
          {/if}
          <!-- A country's services fade in on a switch rather than jumping in. -->
          {#key where}
          <div class="where-body" in:fade={{ duration: duration('base') }}>
          {#if !d.catalogued}
            <p class="note">metareel hasn’t looked up where this streams yet.</p>
          {:else if errs.availability}
            <p class="note">Availability didn’t load.</p>
          {:else if streaming.length}
            <ul class="watch">
              {#each streaming as w (w.provider_name)}
                <li><ProviderLogo name={w.provider_name} logo={w.logo_path} link={w.url ?? w.link} size={44} /><span class="svc">{w.provider_name}</span></li>
              {/each}
            </ul>
          {:else if lastRemoved}
            <p class="left">Left {lastRemoved.provider_name} on {dayMonth(lastRemoved.observed_at.slice(0, 10))}. Not on a subscription service here now.</p>
          {:else}
            <p class="note">Not on a subscription service in {countryName(where)} right now.</p>
          {/if}
          </div>
          {/key}
          <p class="source">{d.ov.availability?.attribution ?? 'Watch provider data by JustWatch, via TMDB'}</p>
        </section>
      </div>
    </div>

    {#if cast.length || crew.length}
      <section class="panel pad credits" aria-labelledby="credits-h">
        <div class="credits-h"><h2 id="credits-h">Cast &amp; crew</h2>{#if cast.length > 12}<button class="more" onclick={() => (castAll = !castAll)} aria-expanded={castAll}>{castAll ? 'Show fewer' : `All ${cast.length} cast`}</button>{/if}</div>
        {#if cast.length}
          <ul class="cast">
            {#each castAll ? cast : cast.slice(0, 12) as c (c.person_id)}
              <li>
                <a href="#/person/{c.person_id}">
                  {#if c.profile_path}<img src="https://image.tmdb.org/t/p/w185{c.profile_path}" alt="" loading="lazy" />{:else}<span class="face-ph" aria-hidden="true">{c.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('')}</span>{/if}
                  <b>{c.name}</b>
                  {#if c.character}<span class="as">{c.character}</span>{/if}
                  {#if c.episodes}<span class="as num">{c.episodes} ep{c.episodes === 1 ? '' : 's'}</span>{/if}
                </a>
              </li>
            {/each}
          </ul>
        {/if}
        {#if crew.length}
          <dl class="crew">
            {#each crew as [label, people] (label)}
              <dt>{label}</dt>
              <dd>{#each people.slice(0, 4) as c, i (c.person_id)}{i ? ', ' : ''}<a href="#/person/{c.person_id}">{c.name}</a>{/each}</dd>
            {/each}
          </dl>
        {/if}
      </section>
    {/if}
  </article>
{/if}

<style>
  .page { padding: 20px var(--gutter) 40px; }
  .head { display: flex; gap: 32px; align-items: flex-end; padding: 28px; border-radius: var(--radius-hero); background: linear-gradient(100deg, var(--tint) 0%, transparent 75%), var(--bg-surface);
    /* A sampled tint arrives after the poster; it fades in rather than snapping. */
    transition: --tint var(--dur-slow) var(--ease-out); }
  .art { flex: none; box-shadow: var(--shadow-art); border-radius: 10px; }
  .copy { min-width: 0; }
  .t10 { margin-top: 16px; }
  .t10:empty { display: none; }
  .top10 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0 0 8px; font-size: 15px; }
  .top10 b { font-weight: 700; }
  .top10 .muted { color: var(--text-muted); }
  .kicker { margin: 0 0 6px; color: var(--accent-yours); font-size: 13px; font-weight: 700; letter-spacing: 0.02em; }
  h1 { margin: 0; font: 700 44px/1.05 var(--font-display); letter-spacing: -0.02em; }
  .meta { margin: 8px 0 0; color: var(--text-muted); font-size: 14.5px; }
  .overview { margin: 10px 0 0; max-width: 62ch; font: 400 17px/25px var(--font-display); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-top: 18px; }
  .yours { display: inline-flex; align-items: center; gap: 7px; color: var(--text-muted); }
  .shelf { text-decoration: none; font-size: 14px; }
  .shelf:hover { color: var(--text-primary); }
  .fmt { padding: 3px 6px; border-radius: 4px; font: 800 10.5px/1 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; box-shadow: inset 0 0 0 1px var(--poster-hairline); }
  .state { color: var(--accent-yours); font-weight: 600; border-radius: 6px; }
  .state.none { margin-left: -14px; }

  .grid { display: grid; grid-template-columns: 1.45fr 1fr; gap: 16px; margin-top: 16px; }
  .col { display: grid; gap: 16px; align-content: start; min-width: 0; }
  .chart { display: block; width: 100%; height: auto; padding: 0 12px 2px; }
  /* Placeholders the size of what replaces them: the chart plus its source line, six events. */
  .chart-sk { margin: 0 12px; aspect-ratio: 640 / 186; }
  .tl-sk { height: 252px; margin: 0 12px 6px; }
  .ann { fill: var(--text-primary); font: italic 400 12px var(--font-display); }
  .source { margin: 0; padding: 0 12px; color: var(--text-muted); font-size: 12px; }
  .wh { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
  .seg { display: inline-flex; flex-wrap: wrap; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 28px; padding: 0 11px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13px/1 var(--font-sans); cursor: pointer; transition: background-color 0.15s ease, color 0.15s ease; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .panel.pad .source { padding: 0; }
  .note { margin: 0; padding: 0 12px 6px; color: var(--text-muted); font: italic 400 15px/22px var(--font-display); }
  .panel.pad .note { padding: 0; }
  .tbl td { height: 42px; padding: 6px 12px; }
  .w-date { width: 52px; white-space: nowrap; font-weight: 600; }
  .w-type { width: 92px; }
  .wrap { line-height: 19px; }
  .rk { font: 700 17px/1 var(--font-display); }
  .rk.one { color: var(--delta-up); }

  /* In numbers: label left, value right, 2px rule above. */
  .numbers { box-shadow: inset 0 2px 0 var(--text-primary); border-radius: 4px 4px var(--radius-panel) var(--radius-panel); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 9px 16px; margin: 6px 0 0; font-size: 15px; }
  dt { color: var(--text-muted); }
  dt :global(.rating-logo) { vertical-align: -4px; }
  dd { margin: 0; font-weight: 700; text-align: right; }
  dd .muted { font-weight: 400; }
  dd.you { color: var(--accent-yours); }
  .stale { color: var(--status-stale); }
  /* Each service: its logo, and its full name under it (wrapping, never cut off). */
  .watch { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 14px 10px; margin: 0; padding: 0; list-style: none; }
  .watch li { display: grid; justify-items: center; align-content: start; gap: 6px; min-width: 0; text-align: center; }
  .svc { color: var(--text-muted); font-size: 12.5px; line-height: 1.25; overflow-wrap: anywhere; }
  .where-body { display: grid; gap: 12px; }
  .left { margin: 0; color: var(--delta-down); font-weight: 600; }

  .credits { margin-top: 16px; gap: 14px; }
  .credits-h { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  .more { padding: 0; border: 0; background: none; color: var(--accent-yours); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .cast { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 18px 14px; margin: 0; padding: 0; list-style: none; }
  .cast a { display: grid; gap: 3px; color: inherit; text-decoration: none; }
  .cast img, .face-ph { width: 100%; aspect-ratio: 1; border-radius: 50%; object-fit: cover; object-position: top; background: var(--bg-elevated); margin-bottom: 5px; }
  .face-ph { display: grid; place-items: center; color: var(--text-muted); font: 700 22px/1 var(--font-display); }
  .cast b { font-size: 14px; line-height: 1.25; }
  .cast a:hover b { text-decoration: underline; text-underline-offset: 3px; }
  .as { color: var(--text-muted); font-size: 12.5px; line-height: 1.3; }
  .crew { grid-template-columns: max-content 1fr; gap: 6px 18px; margin: 4px 0 0; padding-top: 12px; border-top: 1px solid var(--border-subtle); font-size: 14.5px; }
  .crew dd { text-align: left; font-weight: 600; }
  .crew a { color: inherit; text-underline-offset: 3px; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); }
  .crew a:hover { text-decoration-color: currentColor; }

  @media (max-width: 960px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 640px) {
    .head { flex-direction: column; align-items: flex-start; padding: 20px; gap: 16px; }
    /* Phones: a smaller poster, so the title and actions show without scrolling. */
    .art :global(.poster) { width: 104px !important; }
    h1 { font-size: 32px; }
    .overview { font-size: 16px; line-height: 24px; }
    .cast { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 14px 10px; }
  }
</style>
