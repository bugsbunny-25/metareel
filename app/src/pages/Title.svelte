<!-- A film's or show's page (#/title/:kind/:id): its artwork with the name, where you stand and the
     buttons; then what you decide with (ratings, what it's about, where to watch), a show's seasons,
     your watches and the cast; the charts, timeline and attention come last. A title that never
     charted loses every chart panel. Sections that failed to load say so in place.
     The hero shows as soon as the overview and your state are in (two requests in parallel); the
     rest fills in after, in space kept for it. undefined = still loading, null = none. -->
<script>
  import TitleHero from '../components/TitleHero.svelte'
  import RatingsRow from '../components/RatingsRow.svelte'
  import WhereToWatch from '../components/WhereToWatch.svelte'
  import Icon from '../components/Icon.svelte'
  import Top10Badge from '../components/Top10Badge.svelte'
  import Top10Graph, { graphOrder } from '../components/Top10Graph.svelte'
  import { top10Of } from '../lib/top10now.svelte.js'
  import { api } from '../lib/api.js'
  import { takeOverview, titleKey } from '../lib/prefetch.js'
  import { cached } from '../lib/cache.js'
  import { caseOf, isBoxSet, label } from '../lib/discs.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { scope, countryName, providerName } from '../lib/scope.svelte.js'
  import { seriesPath, compact } from '../lib/viz.js'
  import { offersWatchlist, titleState } from '../lib/title-state.js'
  import TitleMenu from '../components/TitleMenu.svelte'
  import { addDays, clock, dayLabel, hm, localDay } from '../lib/dates.js'
  import { ShowQueue } from '../lib/show-queue.svelte.js'
  import { epCode } from '../lib/shows.js'
  import { plural } from '../lib/duration.js'
  import { bookmark } from '../lib/bookmark.js'
  import { stars, starsLabel } from '../lib/rows.js'
  import Mark from '../components/Mark.svelte'
  import Roll from '../components/Roll.svelte'
  import SaveError from '../components/SaveError.svelte'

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

  // Your latest watches of it (a show lists its episodes' on its own page).
  let watches = $state([])
  let nonce = $state(0)
  $effect(() => {
    const k = kind, tid = id
    nonce
    library.logged
    return cached(`me:title-watches:${k}:${tid}`, (signal) => api.diary({ kind: k, id: tid, limit: 5 }, signal), {
      show: (r) => (watches = r.watches ?? []),
      fail: (_, { cached }) => { if (!cached) watches = [] },
    })
  })

  let loading = $state(true)
  let error = $state('')
  let d = $state(null)

  $effect(() => {
    const k = kind, tid = id, country = scope.country
    loading = true
    error = ''
    d = null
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
  // A show's next episode is its main button, ticked as on Home and TV.
  const shows = new ShowQueue({ onfresh: () => nonce++ })
  $effect(() => (kind === 'tv' ? shows.load() : undefined))
  const progress = $derived(kind === 'tv' ? shows.shows.find((x) => String(x.tmdb_id) === String(id)) ?? null : null)
  const next = $derived(progress?.next_episode ?? null)
  const mark = $derived(progress ? shows.mark(progress) : null)
  // Its seasons, with how far you are in each. undefined: still loading.
  let seasons = $state(undefined)
  $effect(() => {
    if (kind !== 'tv') return void (seasons = [])
    const tid = id
    nonce
    return cached(`me:show:${tid}:false`, (signal) => api.show(tid, false, signal), {
      show: (r) => (seasons = (r.seasons ?? []).filter((x) => x.season_number > 0)),
      fail: (_, { cached }) => { if (!cached) seasons = [] },
    })
  })
  const yours = $derived(titleState(kind, state, progress))
  const lib = $derived(library.get(kind, id))
  const watchlistPending = $derived(library.pending.has(libKey(kind, id)))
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

  const facts = $derived([
    m.release_date?.slice(0, 4),
    kind === 'tv' ? (m.number_of_seasons ? plural(m.number_of_seasons, 'season') : '') : m.runtime ? hm(m.runtime) : '',
    m.genres?.slice(0, 2).join(', '),
  ].filter(Boolean).join(' · '))
  const watchedText = (w) => [w.time_precision === 'year' ? w.watched_on.slice(0, 4) : dayLabel(w.watched_on), w.time_precision === 'minute' ? clock(w.ended_at) : '', w.venue_name_at_watch || w.provider_name || ''].filter(Boolean).join(' · ')

  const toggleWatchlist = () => bookmark(kind, id, { title: m.title, poster_path: m.poster_path })
  // A film's watch on its way: it says "Watched" with your stars at once. (One episode of a show
  // doesn't make the show watched, so a show waits for the reply.)
  let sent = $state(null) // { rating }
  let refused = $state(false)
  const watched = $derived(yours.watched || !!sent)
  const stateText = $derived(sent ? ['Watched', stars(sent.rating)].filter(Boolean).join(' · ') : yours.text)
  const log = () => onlog({
    kind, id, name: m.title, poster: m.poster_path, season: next?.season_number ?? (m.number_of_seasons || 1), episode: next?.episode_number,
    onsent: (w) => { refused = false; if (kind === 'movie') sent = { rating: w.rating } },
    onsaved: () => { sent = null; shows.reload() },
    onfailed: () => { refused = true; sent = null },
  })
</script>

{#if error}
  <p class="alert" role="alert">{error}</p>
{:else if loading || !d}
  <div aria-busy="true" aria-label="Loading"><div class="skeleton" style="height:clamp(380px, 40vw, 600px); border-radius:0"></div></div>
{:else}
  <article>
    <TitleHero backdrop={m.backdrop_path ?? null} poster={m.poster_path} color={d.mine?.title?.poster_color} {id} title={m.title ?? ''}>
      {#if top}
        <p class="top10"><Top10Badge size={24} /><b>No. {top.rank} in {top.category === 'tv_shows' ? 'shows' : 'films'} today</b><span>on {providerName(top.provider)} in {countryName(scope.country)}</span></p>
      {/if}
      <h1>{m.title}</h1>
      <p class="meta">{facts || (kind === 'tv' ? 'Show' : 'Film')}</p>
      {#if stateText}<p class={['state', { 'pending-write': !!sent }]}>{#if watched}<Mark name="check" size={15} on live={!!sent} />{/if}<Roll text={stateText} back={refused} /></p>{/if}
      <div class="actions">
        {#if next}
          <button class={['btn-primary', { 'pending-write': shows.saving(progress) }]} type="button" aria-busy={shows.saving(progress)} aria-disabled={shows.ticked(progress) || shows.stale} title="Mark it watched, just now" onclick={() => shows.tick(progress)}><Mark name="check" on={shows.ticked(progress)} live={shows.ticked(progress)} />Watched <Roll text={epCode(next.season_number, next.episode_number)} /></button>
        {:else}
          <button class="btn-primary" type="button" onclick={log}><Icon name="plus" size={17} /><Roll text={watched ? 'Log again' : 'Log a watch'} back={refused} /></button>
        {/if}
        {#if offersWatchlist(yours) && !watched}
          <button class={['btn-secondary', { 'pending-write': watchlistPending }]} type="button" aria-pressed={yours.onWatchlist} aria-busy={watchlistPending} title={watchlistPending ? 'Saving…' : undefined} onclick={toggleWatchlist}>
            <Mark name="bookmark" on={yours.onWatchlist} live={watchlistPending} /><Roll text={yours.onWatchlist ? 'On watchlist' : 'Add to watchlist'} back={!yours.onWatchlist} />
          </button>
        {/if}
        {#if kind === 'tv'}<a class="btn-secondary" href="#/show/{id}"><Icon name="list" size={16} />Episodes</a>{/if}
        <TitleMenu t={lib ?? { tmdb_kind: kind, tmdb_id: id, title: m.title, poster_path: m.poster_path }} {onlog} {progress} align="left" />
        {#if mark?.state === 'failed'}<SaveError why={mark.error} onretry={() => shows.tick(progress)} />{/if}
      </div>
    </TitleHero>

    <div class="page">
    <div class="grid">
      <div class="where"><WhereToWatch availability={d.ov.availability} history={d.offerHistory} known={d.catalogued} failed={!!errs.availability} /></div>
      <div class="col main">
        <RatingsRow {r} tmdb={tmdbScore} failed={!!errs.ratings} />
        {#if kind === 'tv' && (seasons === undefined || seasons.length)}
          <nav class="seasons" aria-label="Seasons" aria-busy={seasons === undefined}>
            {#if seasons === undefined}<div class="skeleton" style="height:60px; flex:1"></div>
            {:else}{#each seasons as x (x.season_number)}
              <a href="#/show/{id}?season={x.season_number}"><b>Season {x.season_number}</b><span class="hint num">{x.watched_episodes ? `${x.watched_episodes} of ${x.total_episodes}` : plural(x.total_episodes, 'episode')}</span>
                <i class="sbar" aria-hidden="true"><i style:width="{x.total_episodes ? (x.watched_episodes / x.total_episodes) * 100 : 0}%"></i></i></a>
            {/each}{/if}
          </nav>
        {/if}
        {#if m.overview}<p class="overview">{m.overview}</p>{/if}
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
      </div>
      <div class="col mine">
        {#if watches.length || shelf.length}
          <section class="panel pad" aria-labelledby="yw-h">
            <h2 id="yw-h">Your watches</h2>
            {#if watches.length}
              <ul class="watches">
                {#each watches as w (w.id)}<li><a href="#/watch/{w.id}">{#if w.season_number != null}{epCode(w.season_number, w.episode_number)}{' · '}{/if}{watchedText(w)}</a>{#if w.rating}<span class="stars" aria-label={starsLabel(w.rating)}>{stars(w.rating)}</span>{/if}</li>{/each}
              </ul>
            {/if}
            {#each shelf as c (c.id)}
              <a class="shelf" href="#/collection/{c.id}" title="On your shelf"><span class="fmt" style:background={caseOf(c.release.media_format).band} style:color={caseOf(c.release.media_format).text}>{label('format', c.release.media_format)}</span>{c.release.edition || (isBoxSet(c.release) ? c.release.title : 'On your shelf')}</a>
            {/each}
          </section>
        {/if}
      </div>
    </div>

    {#if d.charted}<h2 class="part">On the charts</h2>{/if}
    {#if d.rankings === undefined}
      {#if graphDue}<div class="t10"><div class="skeleton" style="height:{GRAPH_H}px" aria-busy="true" aria-label="Loading the Top 10 run"></div></div>{/if}
    {:else}
      <div class="t10"><Top10Graph rankings={d.rankings} /></div>
    {/if}

    <div class="grid charts">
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
                  <text x={Math.max(...marks.map((x) => s.x(x.i))) - 6} y={H + 14} text-anchor="end" class="ann">{marks.slice().sort((a, b) => a.i - b.i).map((x) => `${LABEL[x.type]} ${dayLabel(x.date)}`).join(' · ')}</text>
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
                    <tr><td class="num muted w-date"><time datetime={e.date}>{dayLabel(e.date)}</time></td><td class="w-type"><span class="pill">{TYPE[e.type] ?? 'Event'}</span></td><td class="wrap">{e.summary}</td></tr>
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
        {#if d.charted || nfViews}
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
          </dl>
        </section>
        {/if}

        {#if d.charted && positions.length}
          <section class="panel">
            <div class="panel-h"><h2>Current positions</h2></div>
            <table class="tbl">
              <thead><tr><th scope="col">Country</th><th scope="col">Service</th><th scope="col" class="right">Rank</th></tr></thead>
              <tbody>{#each positions as p}<tr><td>{countryName(p.country)}</td><td class="muted">{providerName(p.provider)}</td><td class="right"><span class={['rk num', { one: p.rank === 1 }]}>{p.rank}</span></td></tr>{/each}</tbody>
            </table>
          </section>
        {/if}
      </div>
    </div>

    </div>
  </article>
{/if}

<style>
  .page { display: grid; gap: 16px; padding: 24px var(--gutter) 40px; }
  .part { margin: 16px 0 0; font: 700 24px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .t10:empty { display: none; }
  .top10 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 15px; }
  .meta { font-size: 15px; font-weight: 500; }
  .overview { margin: 0; max-width: 66ch; font: 400 18px/27px var(--font-display); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 10px; }
  .shelf { display: flex; align-items: center; gap: 8px; color: var(--text-muted); font-size: 14px; text-decoration: none; }
  .shelf:hover { color: var(--text-primary); }
  .fmt { padding: 3px 6px; border-radius: 4px; font: 800 10.5px/1 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; box-shadow: inset 0 0 0 1px var(--poster-hairline); }
  .state { display: flex; align-items: center; gap: 6px; justify-self: start; border-radius: 6px; color: var(--accent-yours); font-weight: 600; font-size: 15px; }

  /* Where to watch is first in the page's order, so a narrow window has it right after the buttons. */
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; grid-template-rows: auto 1fr; gap: 16px 24px; align-items: start; }
  .where { grid-area: 1 / 2; }
  .main { grid-area: 1 / 1 / 3 / 2; gap: 20px; }
  .mine { grid-area: 2 / 2; }
  .charts { grid-template-columns: 1.45fr 1fr; grid-template-rows: none; gap: 16px; }
  .seasons { display: flex; flex-wrap: wrap; gap: 8px; }
  .seasons a { position: relative; display: grid; gap: 3px; min-width: 128px; padding: 10px 14px 12px; border-radius: 12px; background: var(--bg-surface); color: inherit; text-decoration: none; overflow: hidden; }
  .seasons a:hover { background: var(--bg-elevated); }
  .sbar { position: absolute; inset: auto 0 0; height: 3px; background: var(--border-subtle); }
  .sbar i { display: block; height: 100%; background: var(--accent-yours); transition: width var(--dur-slow) var(--ease-out); }
  .watches { display: grid; margin: 0; padding: 0; list-style: none; }
  .watches li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
  .watches a { text-decoration: none; }
  .watches a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .stars { flex: none; color: var(--accent-yours); }
  .col { display: grid; gap: 16px; align-content: start; min-width: 0; }
  .chart { display: block; width: 100%; height: auto; padding: 0 12px 2px; }
  /* Placeholders the size of what replaces them: the chart plus its source line, six events. */
  .chart-sk { margin: 0 12px; aspect-ratio: 640 / 186; }
  .tl-sk { height: 252px; margin: 0 12px 6px; }
  .ann { fill: var(--text-primary); font: italic 400 12px var(--font-display); }
  .source { margin: 0; padding: 0 12px; color: var(--text-muted); font-size: 12px; }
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
  dd { margin: 0; font-weight: 700; text-align: right; }
  .credits { gap: 14px; }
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
    .grid, .charts { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
    .where, .main, .mine { grid-area: auto; }
  }
  @media (max-width: 640px) {
    .overview { font-size: 16px; line-height: 24px; }
    .cast { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 14px 10px; }
  }
</style>
