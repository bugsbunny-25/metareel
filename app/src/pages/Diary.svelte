<!-- Diary. Every watch, newest local day first, grouped by month and day (watched_on, never
     ended_at). Above it (as on mobile): your last 4 films and 4 shows, your ratings, this year's
     totals and a year heatmap; clicking a day filters to it. A watch opens its page (#/watch/:id).
     Filters live in the URL: ?kind=movie|tv&rated=1&day=YYYY-MM-DD. -->
<script>
  import YouTabs from '../components/YouTabs.svelte'
  import EmptyPage from '../components/EmptyPage.svelte'
  import { search } from '../lib/search.svelte.js'
  import Poster from '../components/Poster.svelte'
  import Icon from '../components/Icon.svelte'
  import FormatBadge from '../components/FormatBadge.svelte'
  import YearHeatmap from '../components/YearHeatmap.svelte'
  import Roll from '../components/Roll.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import Columns from '../components/Columns.svelte'
  import { epCode } from '../lib/shows.js'
  import { api } from '../lib/api.js'
  import { cached, keep, generations } from '../lib/cache.js'
  import { library } from '../lib/library.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { stars, starsLabel } from '../lib/rows.js'
  import { addDays, monthLabel, weekdayLabel, dayLabel, clock } from '../lib/dates.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { arrive, leave, settle, fold, unfold, easeHeight, after, SKELETON_DELAY } from '../lib/motion.js'
  import { untrack } from 'svelte'
  import { fromAction } from 'svelte/attachments'
  import { deletedLine } from '../lib/undo.js'
  import { toast } from '../lib/toast.svelte.js'

  let { onlog, onconfirm } = $props()

  const VENUE = { streaming: 'Streaming', theater: 'Cinema', physical: 'Physical media', broadcast: 'TV broadcast', other: 'Elsewhere' }
  const kind = $derived(route.query.kind === 'movie' || route.query.kind === 'tv' ? route.query.kind : '')
  const rated = $derived(route.query.rated === '1')
  const day = $derived(/^\d{4}-\d{2}-\d{2}$/.test(route.query.day ?? '') ? route.query.day : '')

  // Year overview: independent of the filters.
  const today = $derived(currentDay())
  const yearStart = $derived(`${today.slice(0, 4)}-01-01`)
  // Goes up when a watch here changed, so the overview is read again.
  let changed = $state(0)
  let summary = $state(null)
  let calendar = $state(null)
  $effect(() => {
    void library.logged
    void changed
    const from = yearStart, to = today
    // The diary still works without the overview, so a failure just leaves it out.
    return cached(`me:diary-overview:${from}:${to}`, (signal) => Promise.all([api.statsSummary(from, to, signal), api.statsCalendar(addDays(to, -370), to, signal)]), {
      show: ([s, c]) => { summary = s; calendar = c },
      last: true,
    })
  })

  // Recent: the latest watch of 4 films and 4 shows (a rewatch doesn't repeat a poster), and
  // your ratings, all time. Also independent of the filters.
  let recent = $state(null)
  let ratings = $state(null)
  $effect(() => {
    void library.logged
    void changed
    const distinct = (ws) => ws.filter((w, i) => ws.findIndex((x) => x.tmdb_id === w.tmdb_id) === i).slice(0, 4)
    const recentDone = cached('me:diary-recent', (signal) =>
      Promise.all([api.diary({ kind: 'movie', limit: 20 }, signal), api.diary({ kind: 'tv', limit: 40 }, signal)])
        .then(([f, s]) => ({ films: distinct(f.watches ?? []), shows: distinct(s.watches ?? []) })), { show: (r) => (recent = r), last: true })
    const ratingsDone = cached('me:stats-ratings:all', (signal) => api.statsRatings(undefined, undefined, signal), { show: (r) => (ratings = r), last: true })
    return () => { recentDone(); ratingsDone() }
  })
  const dist = $derived((ratings?.distribution ?? []).map((b) => ({ label: `${Math.floor(b.stars) || ''}${b.rating % 2 ? '½' : ''}★`, value: b.watches, title: `${b.stars} ★: ${b.watches}` })))
  const recentHref = (w) => (w.subject_kind === 'episode' ? `#/episode/${w.tmdb_id}/${w.season_number}/${w.episode_number}` : `#/title/movie/${w.tmdb_id}`)

  // Entries, cursor-paged.
  let entries = $state([])
  let cursor = $state(null)
  // What the entries on screen were loaded with: they stay, dimmed, while another filter loads.
  let at = $state(null)
  let loading = $state(true)
  let dim = $state(false)
  // They are from before a watch was logged or changed; the fresh ones are on their way.
  let old = $state(false)
  let more = $state(false)
  let error = $state('')

  // The cache keeps every page you loaded (loadMore adds to it), and the refresh asks for as many
  // again, so Back to the diary paints all of it and can return to where you were.
  const entriesKey = $derived(`me:diary:${kind}:${rated}:${day}`)
  let moreCtrl = null
  $effect(() => {
    void library.logged
    const params = { kind, rated, from: day || undefined, to: day || undefined }
    const key = entriesKey
    let want = untrack(() => (at?.key === key ? entries.length : 0))
    moreCtrl?.abort()
    moreCtrl = null
    more = false
    loading = true
    error = ''
    const undim = after(SKELETON_DELAY, () => (dim = loading && at?.key !== key))
    const done = () => { undim(); loading = dim = false }
    const stop = cached(key, (signal) => diaryPages(params, want, signal), {
      show: (r, { stale = false }) => {
        want = Math.max(want, r.watches.length)
        entries = r.watches
        cursor = r.next_cursor
        at = { key, filtered: !!(params.kind || params.rated || params.from) }
        old = stale
        error = ''
        if (!stale) done()
      },
      fail: (err, { cached }) => { if (!cached) error = err.message; done() },
      last: true,
    })
    return () => {
      stop()
      undim()
      moreCtrl?.abort()
      moreCtrl = null
    }
  })

  // At least want watches (up to 10 pages), as one page: { watches, next_cursor }.
  async function diaryPages(params, want, signal) {
    const watches = []
    let next = undefined
    for (let page = 0; page < 10; page++) {
      const r = await api.diary({ ...params, cursor: next }, signal)
      watches.push(...(r.watches ?? []))
      next = r.next_cursor ?? null
      if (!next || watches.length >= want) break
    }
    return { watches, next_cursor: next }
  }

  async function loadMore() {
    if (more || old || at?.key !== entriesKey) return
    more = true
    const key = entriesKey
    const gens = generations()
    const ctrl = new AbortController()
    moreCtrl?.abort()
    moreCtrl = ctrl
    try {
      const r = await api.diary({ kind, rated, from: day || undefined, to: day || undefined, cursor }, ctrl.signal)
      if (ctrl.signal.aborted || entriesKey !== key) return
      entries = [...entries, ...(r.watches ?? [])]
      cursor = r.next_cursor ?? null
      keep(key, { watches: entries, next_cursor: cursor }, gens)
    } catch (err) {
      if (err.name !== 'AbortError') toast(err.message, 'error')
    } finally {
      if (moreCtrl === ctrl) {
        moreCtrl = null
        more = false
      }
    }
  }

  // Month → day → watches, preserving the server's newest-first order.
  const groups = $derived.by(() => {
    const months = []
    for (const w of entries) {
      const mk = w.watched_on.slice(0, 7)
      let m = months.at(-1)
      if (!m || m.key !== mk) months.push((m = { key: mk, label: monthLabel(w.watched_on), days: [] }))
      let d = m.days.at(-1)
      if (!d || d.day !== w.watched_on) m.days.push((d = { day: w.watched_on, watches: [] }))
      d.watches.push(w)
    }
    return months
  })

  const motion = listMotion(() => entries.map((w) => w.id), () => at?.key ?? '')

  const totals = $derived(summary?.totals ?? null)
  const streaks = $derived(calendar?.streaks ?? null)
  const titleHref = (w) => `#/title/${w.tmdb_kind}/${w.tmdb_id}`

  function edit(w) {
    onlog({
      kind: w.tmdb_kind, id: w.tmdb_id, name: w.title, poster: w.poster_path, watch: w,
      onsaved: (saved) => {
        // A changed time can move the watch to another day: re-sort locally by (day, time).
        entries = entries.map((x) => (x.id === saved.id ? { ...x, ...saved } : x))
          .sort((a, b) => b.watched_on.localeCompare(a.watched_on) || b.ended_at.localeCompare(a.ended_at) || b.id - a.id)
        changed++
      },
    })
  }

  function remove(w) {
    onconfirm({
      title: 'Delete this watch?',
      body: `${w.title}${w.subject_kind === 'episode' ? ` S${w.season_number} E${w.episode_number}` : ''} on ${dayLabel(w.watched_on)}. The title’s rating and watch count are recalculated.`,
      confirm: 'Delete watch',
      danger: true,
      run: async () => {
        const gone = $state.snapshot(w)
        const before = library.get(w.tmdb_kind, w.tmdb_id)
        await api.deleteWatch(w.id)
        entries = entries.filter((x) => x.id !== w.id)
        changed++
        await library.refresh(w.tmdb_kind, w.tmdb_id).catch(() => {})
        deletedLine('Watch deleted.', gone, before)
      },
    })
  }
</script>

<YouTabs current="diary" />
<div class="page">
  <header class="head">
    <h1>Diary</h1>
    <div class="seg" role="group" aria-label="What to show">
      <button aria-pressed={kind === ''} onclick={() => setQuery({ kind: '' })}>Everything</button>
      <button aria-pressed={kind === 'movie'} onclick={() => setQuery({ kind: 'movie' })}>Films</button>
      <button aria-pressed={kind === 'tv'} onclick={() => setQuery({ kind: 'tv' })}>Shows</button>
    </div>
    <button class="toggle" aria-pressed={rated} onclick={() => setQuery({ rated: rated ? '' : '1' })}>Rated only</button>
    {#if day}<span class="chip">{dayLabel(day)} <button aria-label="Show every day" onclick={() => setQuery({ day: '' })}>×</button></span>{/if}
  </header>

  {#if recent?.films.length || recent?.shows.length || ratings?.rated}
    <div class="top">
      {#if recent?.films.length || recent?.shows.length}
        <section class="panel pad recent" aria-label="Recently watched">
          {#each [['Films', recent.films], ['Shows', recent.shows]] as [label, list]}
            {#if list.length}
              <div class="rrow">
                <h2>{label}</h2>
                <ul>
                  {#each list as w (w.id)}
                    <li>
                      <a href={recentHref(w)} title={w.title}>
                        <Poster path={w.poster_path} seed={w.tmdb_id} title={w.title ?? ''} kind={w.tmdb_kind} tmdbId={w.tmdb_id} width={96} radius={8} size="w185" />
                        <span class="cap">{w.subject_kind === 'episode' ? epCode(w.season_number, w.episode_number) : w.rating ? stars(w.rating) : dayLabel(w.watched_on)}</span>
                      </a>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          {/each}
        </section>
      {/if}
      {#if ratings?.rated}
        <section class="panel pad">
          <div class="rh"><h2>Ratings</h2><span class="hint">{ratings.rated} rated · average <span class="stars">{stars(Math.round(ratings.average ?? 0))}</span></span></div>
          <Columns items={dist} height={120} label="Your ratings, all time" />
        </section>
      {/if}
    </div>
  {/if}

  {#if totals}
    <section class="kpis" aria-label="This year">
      <div class="kpi"><span class="k-label">Watches in {today.slice(0, 4)}</span><b class="num"><Roll text={totals.watches} /></b><span class="k-sub"><RollCounts text="{totals.movie_watches} films · {totals.episode_watches} episodes" /></span></div>
      <div class="kpi"><span class="k-label">Hours</span><b class="num"><Roll text={Math.round(totals.hours ?? 0)} /></b><span class="k-sub">over {totals.days} day{totals.days === 1 ? '' : 's'} with a watch</span></div>
      <div class="kpi"><span class="k-label">Titles</span><b class="num"><Roll text={totals.distinct_titles} /></b><span class="k-sub">{totals.rewatches} rewatch{totals.rewatches === 1 ? '' : 'es'} · {totals.liked} liked</span></div>
      <div class="kpi"><span class="k-label">Current streak</span><b class="num"><Roll text={streaks?.current ?? 0} /><span class="of">{' '}day{streaks?.current === 1 ? '' : 's'}</span></b><span class="k-sub">Longest {streaks?.longest ?? 0} day{streaks?.longest === 1 ? '' : 's'}</span></div>
    </section>
  {/if}

  {#if calendar}
    <section class="panel pad heat">
      <h2>The last year</h2>
      <!-- Picking a day shows everything from it, so the other filters are cleared. -->
      <YearHeatmap days={calendar.days ?? []} to={today} onpick={(d) => setQuery({ day: d, kind: '', rated: '' })} />
    </section>
  {/if}

  {#if error}
    <p class="alert" role="alert">Couldn’t load your diary: {error}</p>
  {:else if !at}
    <div class="skeleton" style="height:320px;margin-top:24px" aria-busy="true" aria-label="Loading"></div>
  {:else if !entries.length}
    {#if at.filtered}
      <EmptyPage heading="Nothing matches" text="No watch in your diary fits these filters." action={{ label: 'Show everything', onclick: () => setQuery({ kind: '', rated: '', day: '' }) }} />
    {:else}
      <EmptyPage heading="Your diary starts here" text="Every film and episode you log shows under the day you watched it." art="" action={{ label: 'Find something you watched', onclick: () => (search.open = true) }} />
    {/if}
  {:else}
    <div class={['held', { dim }]} aria-busy={loading}>
    {#each groups as m (m.key)}
      <section class="month" aria-labelledby="m-{m.key}" in:unfold={motion.play} out:fold={motion.play}>
        <h2 id="m-{m.key}" class="month-h">{m.label}</h2>
        {#each m.days as d (d.day)}
          <div class="day" in:unfold={motion.play} out:fold={motion.play}>
            <div class="date" aria-hidden="true"><b class="num">{+d.day.slice(8)}</b><span>{weekdayLabel(d.day)}</span></div>
            <ul class="watches" aria-label={dayLabel(d.day)} {@attach fromAction(easeHeight, () => ({ ...motion.size, n: d.watches.length }))}>
              {#each d.watches as w (w.id)}
                <li class="watch" in:arrive={motion.play} out:leave={motion.play} animate:settle={motion.play}>
                  <a class="art" href={titleHref(w)} tabindex="-1" aria-hidden="true"><Poster path={w.poster_path} seed={w.tmdb_id} title={w.title ?? ''} kind={w.tmdb_kind} tmdbId={w.tmdb_id} width={44} radius={5} size="w185" /></a>
                  <div class="body">
                    <a class="name" href={titleHref(w)}>{w.title}</a>
                    <a class="meta" href="#/watch/{w.id}" title="Everything about this watch">
                      {#if w.subject_kind === 'episode'}Season {w.season_number} · Episode {w.episode_number}{:else}Film{#if w.release_date}{' · '}{w.release_date.slice(0, 4)}{/if}{/if}
                      {#if w.time_precision === 'minute'}{' · '}<time datetime={w.ended_at}>{clock(w.ended_at)}</time>{/if}
                      <span class="details">Details ›</span>
                    </a>
                    {#if w.is_rewatch || w.venue_kind || w.tags?.length || w.formats?.length}
                      <p class="pills">
                        {#if w.is_rewatch}<span class="pill rewatch"><Icon name="repeat" size={12} />Watch {w.watch_number}</span>{/if}
                        {#if w.venue_kind}<span class="pill">{VENUE[w.venue_kind] ?? w.venue_kind}</span>{/if}
                        {#each w.formats ?? [] as f (f.slug)}<FormatBadge format={f} />{/each}
                        {#each w.tags ?? [] as t}<span class="pill tag">#{t}</span>{/each}
                      </p>
                    {/if}
                    {#if w.notes}<p class="notes">{w.notes}</p>{/if}
                  </div>
                  <div class="right">
                    {#if w.rating}<span class="stars" aria-label={starsLabel(w.rating)}>{stars(w.rating)}</span>{/if}
                    {#if w.liked}<span class="liked" aria-label="Liked"><Icon name="heart-fill" size={15} /></span>{/if}
                    <button class="icon" data-act="edit" aria-label="Edit this watch of {w.title}" title="Edit" onclick={() => edit(w)}><Icon name="pencil" size={15} /></button>
                    <button class="icon" data-act="delete" aria-label="Delete this watch of {w.title}" title="Delete" onclick={() => remove(w)}><Icon name="trash" size={15} /></button>
                  </div>
                </li>
              {/each}
            </ul>
          </div>
        {/each}
      </section>
    {/each}
    </div>
    {#if cursor}
      <p class="more"><button class="btn-secondary" disabled={more} onclick={loadMore}>{more ? 'Loading…' : 'Show older watches'}</button></p>
    {/if}
  {/if}
</div>

<style>
  .page { padding: 20px var(--gutter) 48px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 14px; margin-bottom: 16px; }
  h1 { margin: 0 8px 0 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 30px; padding: 0 14px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .toggle { height: 32px; padding: 0 14px; border: 0; border-radius: 16px; background: var(--bg-elevated); color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .toggle[aria-pressed='true'] { background: var(--accent-yours); color: var(--bg-canvas); }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 6px 0 14px; border-radius: 16px; background: var(--bg-surface); font-weight: 600; }
  .chip button { width: 22px; height: 22px; border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; }

  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
  .kpi { display: grid; gap: 4px; padding: 16px 18px; border-radius: 16px; background: var(--bg-surface); }
  .k-label { color: var(--text-muted); font-size: 13px; font-weight: 600; }
  .kpi b { font: 700 32px/1.05 var(--font-sans); letter-spacing: -0.03em; }
  .of { color: var(--text-muted); font-size: 15px; font-weight: 600; letter-spacing: 0; }
  .k-sub { color: var(--text-muted); font-size: 12.5px; }
  .heat { margin-top: 12px; }

  .month { margin-top: 32px; }
  .month-h { margin: 0 0 6px; padding-bottom: 8px; border-bottom: 2px solid var(--text-primary); font: 700 24px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .day { display: grid; grid-template-columns: 64px 1fr; gap: 12px; padding: 14px 0; box-shadow: inset 0 -1px 0 var(--border-subtle); }
  .date { display: grid; align-content: start; justify-items: center; padding-top: 2px; }
  .date b { font: 700 30px/1 var(--font-display); }
  .date span { color: var(--text-muted); font-size: 12.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
  .watches { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
  .watch { display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: start; padding: 8px 10px; border-radius: 14px; }
  .watch:hover { background: var(--bg-surface); }
  .art { display: block; }
  .body { min-width: 0; display: grid; gap: 4px; }
  .name { font: 600 17px/1.2 var(--font-display); text-decoration: none; }
  .name:hover { text-decoration: underline; text-underline-offset: 3px; }
  .meta { margin: 0; color: var(--text-muted); font-size: 13px; text-decoration: none; }
  .meta .details { margin-left: 6px; color: var(--accent-yours); font-weight: 600; opacity: 0; transition: opacity 0.12s ease; }
  .watch:hover .details, .meta:focus-visible .details { opacity: 1; }
  .top { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 12px; margin-bottom: 12px; }
  .recent { gap: 14px; }
  .rrow { display: grid; grid-template-columns: 64px 1fr; align-items: center; gap: 12px; }
  .rrow h2 { font-size: 15px !important; color: var(--text-muted); }
  .rrow ul { display: grid; grid-template-columns: repeat(4, minmax(0, 96px)); gap: 12px; margin: 0; padding: 0; list-style: none; }
  .rrow a { display: grid; gap: 4px; justify-items: center; color: inherit; text-decoration: none; }
  .rrow a :global(.poster) { width: 100% !important; }
  .rrow a:hover :global(.poster) { outline: 2px solid var(--accent-yours); outline-offset: 2px; }
  .cap { color: var(--accent-yours); font-size: 12.5px; font-weight: 600; white-space: nowrap; }
  /* Wide screens: films and shows side by side, labels above, posters sized to their column. */
  @media (min-width: 1100px) {
    .recent { grid-template-columns: 1fr 1fr; column-gap: 28px; align-content: start; }
    .rrow { grid-template-columns: 1fr; align-items: start; gap: 8px; }
    .rrow ul { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }
  .rh { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; margin: 2px 0 0; }
  .pill { display: inline-flex; align-items: center; gap: 4px; }
  .pill.tag { color: var(--text-primary); }
  .pill.rewatch { color: var(--accent-yours); }
  .notes { margin: 2px 0 0; max-width: 70ch; color: var(--text-muted); font: italic 400 15px/22px var(--font-display); display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .right { display: flex; align-items: center; gap: 8px; }
  .stars { color: var(--accent-yours); font-size: 15px; letter-spacing: 0.04em; }
  .liked { color: var(--delta-down); display: grid; }
  .icon { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: none; color: var(--text-muted); cursor: pointer; opacity: 0.0; transition: opacity 0.12s ease; }
  .watch:hover .icon, .icon:focus-visible { opacity: 1; }
  .icon:hover { background: var(--bg-elevated); color: var(--text-primary); }
  .more { margin: 24px 0 0; text-align: center; }

  @media (hover: none) { .icon { opacity: 1; } }
  @media (max-width: 900px) { .kpis { grid-template-columns: 1fr 1fr; } .top { grid-template-columns: 1fr; } }
  @media (hover: none) { .meta .details { opacity: 1; } }
  @media (max-width: 560px) {
    .rrow { grid-template-columns: 1fr; gap: 8px; }
    .rrow ul { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .day { grid-template-columns: 44px 1fr; }
    .watch { grid-template-columns: auto 1fr; }
    .right { grid-column: 2; flex-wrap: wrap; }
    .icon { opacity: 1; }
  }
</style>
