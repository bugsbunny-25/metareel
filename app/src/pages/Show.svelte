<!-- A show's episodes and your progress through them (#/show/:id?season=&specials=1), from
     /me/shows/:id. Tick an episode to mark it watched today: it shows as watched at once and
     the rest of the page stays usable while the write is out. Untick to delete its watches
     (asks first, they're gone for good). Each row's menu marks everything up to it or opens
     the log dialog for a dated, rated watch; those wait for the reply, busy on their own
     control only.
     Ticking past unticked episodes offers to tick those too (lib/ahead.js). An episode you haven't
     seen shows the show's artwork and no description (lib/spoilers.js). -->
<script>
  import { untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import TitleHero from '../components/TitleHero.svelte'
  import RatingsRow from '../components/RatingsRow.svelte'
  import Icon from '../components/Icon.svelte'
  import TitleMenu from '../components/TitleMenu.svelte'
  import Top10Badge from '../components/Top10Badge.svelte'
  import { top10Of } from '../lib/top10now.svelte.js'
  import { scope, providerName, countryName } from '../lib/scope.svelte.js'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { library } from '../lib/library.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { dismissToast, toast, toasts } from '../lib/toast.svelte.js'
  import { gapBefore, gapText, offersGap, passedGap } from '../lib/ahead.js'
  import { detailsHidden, episodeName } from '../lib/spoilers.js'
  import { session } from '../lib/session.svelte.js'
  import { overviewKey } from '../lib/prefetch.js'
  import { duration } from '../lib/motion.js'
  import { UNDO_MS, acted, deletedLine, watchedLine } from '../lib/undo.js'
  import { statusLabel } from '../lib/status.js'
  import { titleState } from '../lib/title-state.js'
  import { sinceDay, dayLabel, hm } from '../lib/dates.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { markWatched, unmarkWatched, epCode, EPISODE_TYPE } from '../lib/shows.js'
  import { SvelteMap } from 'svelte/reactivity'
  import Mark from '../components/Mark.svelte'
  import Roll from '../components/Roll.svelte'
  import SaveError from '../components/SaveError.svelte'
  import { EpisodeWrites, withTicks, epKey } from '../lib/episode-writes.svelte.js'

  let { id, onlog, onconfirm } = $props()
  // The title's best place in a Top 10 in your country today (said once, beside the title).
  const top = $derived(top10Of('tv', id))

  const specials = $derived(route.query.specials === '1')
  let shown = $state(null) // the server's latest payload
  let error = $state('')
  let nonce = $state(0)

  $effect(() => {
    nonce
    const sp = specials, sid = id
    // Paints the last payload first (lib/cache.js); every episode write empties me: entries,
    // so after a tick this always fetches.
    return cached(`me:show:${sid}:${sp}`, (signal) => api.show(sid, sp, signal), {
      show: (d) => { shown = d; error = ''; settleLogs() },
      fail: (err, { cached }) => { settleLogs(); if (!cached) error = err.status === 404 ? 'TMDB doesn’t know this show.' : err.message },
    })
  })
  const reload = () => nonce++
  // Ratings and artwork, from the title page's overview.
  let overview = $state(null)
  $effect(() => {
    const sid = id
    return cached(overviewKey('tv', sid, scope.country), (signal) => api.overview('tv', sid, signal), {
      show: (r) => (overview = r),
      fail: () => {},
    })
  })
  const writes = new EpisodeWrites((res) => (shown = res), reload)
  // What the page shows: the server's payload with ticks on their way laid over it.
  const data = $derived(withTicks(shown, writes.ticking))
  // Ticks that were refused, by episode, and where they were pressed: that place offers Retry.
  const failed = new SvelteMap()
  // Watches logged from a row show their tick at once too; saved ones stay ticked until the page is read again.
  let logged = []
  function settleLogs() {
    for (const k of logged) writes.ticking.delete(k)
    logged = []
  }
  // A bulk mark's ticks draw together when its reply lands.
  let drawing = $state(false)
  const ticking = (e) => writes.ticking.has(epKey(e.season_number, e.episode_number))
  const busy = (control) => writes.busy.has(control)

  const today = $derived(currentDay())
  const aired = (e) => !!e.air_date && e.air_date <= today
  const title = $derived(data?.title ?? {})
  const seasons = $derived(data?.seasons ?? [])
  const regular = $derived(seasons.filter((s) => s.season_number > 0))
  const next = $derived.by(() => {
    for (const s of regular) for (const e of s.episodes) if (aired(e) && !e.watch_count) return e
    return null
  })
  const upcoming = $derived.by(() => {
    for (const s of regular) for (const e of s.episodes) if (!aired(e) && e.air_date) return e
    return null
  })
  const minutesLeft = $derived(regular.reduce((n, s) => n + s.episodes.reduce((m, e) => m + (aired(e) && !e.watch_count ? e.runtime ?? 0 : 0), 0), 0))
  const minutesWatched = $derived(regular.reduce((n, s) => n + s.episodes.reduce((m, e) => m + (e.watch_count ? (e.runtime ?? 0) * e.watch_count : 0), 0), 0))
  const p = $derived(data?.progress ?? { watched_episodes: 0, aired_episodes: 0, percent: 0 })

  const seasonNo = $derived.by(() => {
    const want = Number(route.query.season)
    if (route.query.season !== undefined && seasons.some((s) => s.season_number === want)) return want
    // Where you are: the next episode to watch, else the next one to air, else the last
    // season you watched something in, else the first.
    const lastSeen = regular.findLast((s) => s.watched_episodes > 0)
    return next?.season_number ?? upcoming?.season_number ?? lastSeen?.season_number ?? regular[0]?.season_number ?? seasons[0]?.season_number ?? 1
  })
  const season = $derived(seasons.find((s) => s.season_number === seasonNo) ?? null)
  const seasonAired = $derived(season?.episodes.filter(aired) ?? [])
  const seasonLeft = $derived(seasonAired.filter((e) => !e.watch_count).length)
  const seasonName = (n) => (n === 0 ? 'Specials' : `Season ${n}`)
  const range = (s) => {
    const dates = s.episodes.map((e) => e.air_date).filter(Boolean).sort()
    if (!dates.length) return 'No air dates yet'
    const a = dates[0], b = dates.at(-1)
    return a === b ? dayLabel(a) : `${dayLabel(a)} – ${dayLabel(b)}`
  }

  // Keep the season in view: without this, marking the last unwatched episode would move
  // the default season and the list would jump.
  const pinSeason = () => { if (route.query.season === undefined) setQuery({ season: seasonNo }, { replace: true }) }
  async function run(control, action, done, draw = false) {
    pinSeason()
    drawing = draw
    const sp = specials
    try {
      const res = await writes.run(control, async () => {
        const r = await action(sp)
        // If the user toggled specials while this write was in flight, drop .title so
        // EpisodeWrites reloads the current view instead of overwriting it with the old one.
        return sp === specials ? r : r ? { ...r, title: undefined } : r
      })
      if (!res) return
      const text = done?.(res)
      if (text) {
        acted('tv', id)
        toast(text)
      }
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      if (draw) setTimeout(() => (drawing = false), 500)
    }
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  async function markOne(e, from = 'row') {
    pinSeason()
    passOffer()
    failed.delete(epKey(e.season_number, e.episode_number))
    const sp = specials
    const code = epCode(e.season_number, e.episode_number)
    try {
      const res = await writes.tick(e.season_number, e.episode_number, async () => {
        const r = await markWatched(id, { season: e.season_number, episode: e.episode_number, includeSpecials: sp })
        return sp === specials ? r : r ? { ...r, title: undefined } : r
      })
      if (res && !offerGap(e, res)) watchedLine(`${code} watched.`, 'tv', id, res.watch_ids, res.previous_state)
    } catch (err) {
      failed.set(epKey(e.season_number, e.episode_number), { from, why: `${err.message.replace(/\.$/, '')}. ${code} is still unwatched.` })
    }
  }

  // Ticking ahead: the offer to tick the ones before it stands where the Undo line would. Your own
  // tick counts whatever you do with it.
  const me = () => session.user?.id ?? session.user?.username
  // The offer outlives the page (its line stays when you go elsewhere), and the id prop doesn't.
  const own = untrack(() => id)
  let offer = null // its toast's id
  /** Ticking something else lets an open offer pass. */
  function passOffer() {
    if (offer !== null && toasts.items.some((t) => t.id === offer)) {
      dismissToast(offer)
      passedGap(me(), own)
    }
    offer = null
  }
  function offerGap(e, res) {
    const gap = gapBefore(data?.seasons ?? [], e.season_number, e.episode_number, today)
    if (!gap.length || !offersGap(me(), own)) return false
    acted('tv', own, res.previous_state ?? null)
    offer = toast(`${gapText(gap, e.season_number)}.`, 'ok', { ms: UNDO_MS, actions: [{ label: 'Tick them too', run: () => fillGap(e, gap, res) }], onpass: () => { offer = null; passedGap(me(), own) } })
    return true
  }
  async function fillGap(e, gap, first) {
    offer = null
    const keys = gap.map((x) => epKey(x.season_number, x.episode_number))
    for (const k of keys) writes.ticking.add(k)
    const sp = specials
    try {
      const res = await writes.run('gap', async () => {
        const r = await markWatched(own, { scope: 'up_to', season: e.season_number, episode: e.episode_number, includeSpecials: sp })
        return sp === specials ? r : r ? { ...r, title: undefined } : r
      })
      if (res) watchedLine(`${plural(gap.length + 1, 'episode')} watched.`, 'tv', own, [...(first.watch_ids ?? []), ...(res.watch_ids ?? [])], first.previous_state)
    } catch (err) {
      toast(`Those weren’t ticked. ${err.message}`, 'error', { actions: [{ label: 'Retry', run: () => fillGap(e, gap, first) }] })
    } finally {
      for (const k of keys) writes.ticking.delete(k)
    }
  }
  const markUpTo = (e) => run(`upto:${epKey(e.season_number, e.episode_number)}`, (sp) => markWatched(id, { scope: 'up_to', season: e.season_number, episode: e.episode_number, includeSpecials: sp }),
    (r) => (r.marked ? `Marked ${plural(r.marked, 'episode')} watched, up to ${epCode(e.season_number, e.episode_number)}.` : 'Those were already watched.'), true)
  const markSeason = (n) => run(`season:${n}`, (sp) => markWatched(id, { scope: 'season', season: n, includeSpecials: sp }),
    (r) => `${seasonName(n)}: marked ${plural(r.marked, 'episode')} watched.`, true)
  const markAll = () => run('all', (sp) => markWatched(id, { scope: 'all', includeSpecials: sp }),
    (r) => `Marked ${plural(r.marked, 'episode')} watched. Caught up.`, true)

  // One watch, with Undo: what it says is read first, because the delete is for good.
  async function unmarkOne(e) {
    const code = epCode(e.season_number, e.episode_number)
    const before = library.get('tv', id)
    let watch = null
    await run(`unmark:${epKey(e.season_number, e.episode_number)}`, async (sp) => {
      const { watches } = await api.episode(id, e.season_number, e.episode_number)
      const res = await unmarkWatched(id, { season: e.season_number, episode: e.episode_number, includeSpecials: sp })
      if (res.removed === 1 && watches.length === 1) watch = watches[0]
      return res
    }, () => { if (!watch) return `${code} marked unwatched.`; deletedLine(`${code} marked unwatched.`, watch, before) })
  }
  function unmark(e) {
    const one = e.watch_count === 1
    onconfirm({
      title: `Remove ${epCode(e.season_number, e.episode_number)} from your diary?`,
      body: `This deletes ${one ? 'its watch' : `all ${e.watch_count} watches`} of “${episodeName(e)}”, ratings and notes included.${one ? '' : ' It can’t be undone.'}`,
      confirm: one ? 'Delete watch' : 'Delete watches',
      danger: true,
      run: () => one ? unmarkOne(e) : run(`unmark:${epKey(e.season_number, e.episode_number)}`, (sp) => unmarkWatched(id, { season: e.season_number, episode: e.episode_number, includeSpecials: sp }),
        () => `${epCode(e.season_number, e.episode_number)} marked unwatched.`),
    })
  }
  function unmarkSeason(s) {
    const n = s.episodes.reduce((m, e) => m + e.watch_count, 0)
    onconfirm({
      title: `Mark ${seasonName(s.season_number).toLowerCase()} unwatched?`,
      body: `This deletes ${plural(n, 'watch')} across ${plural(s.watched_episodes, 'episode')}, ratings and notes included. It can’t be undone.`,
      confirm: 'Delete watches',
      danger: true,
      run: () => run(`unmark-season:${s.season_number}`, (sp) => unmarkWatched(id, { scope: 'season', season: s.season_number, includeSpecials: sp }),
        (r) => `${seasonName(s.season_number)}: removed ${plural(r.removed, 'watch')}.`),
    })
  }
  const refusedAt = (e, from) => { const f = failed.get(epKey(e.season_number, e.episode_number)); return f?.from === from ? f : null }
  const logEp = (e) => onlog({
    onsent: () => writes.ticking.add(epKey(e.season_number, e.episode_number)),
    onfailed: () => writes.ticking.delete(epKey(e.season_number, e.episode_number)),
    onsaved: () => { logged.push(epKey(e.season_number, e.episode_number)); reload() },
    kind: 'tv', id, name: title.title, poster: title.poster_path, season: e.season_number, episode: e.episode_number,
  })
  const shut = (ev) => ev.currentTarget.closest('details')?.removeAttribute('open')

  // Its picture: its own once you've seen it (or don't hide them), else the show's artwork.
  const art = $derived(title.backdrop_path ?? overview?.metadata?.backdrop_path ?? null)
  const picture = (e) => (!detailsHidden(e) && e.still_path) || art || title.poster_path || null

  const lib = $derived(library.get('tv', id))
  const yours = $derived(titleState('tv', lib, p))
</script>

{#if error}
  <p class="alert" role="alert">Couldn’t load this show: {error}</p>
{:else if !data}
  <div aria-busy="true" aria-label="Loading"><div class="skeleton" style="height:clamp(380px, 40vw, 600px); border-radius:0"></div></div>
{:else}
  <TitleHero backdrop={art} poster={title.poster_path} color={title.poster_color} {id} title={title.title}>
    {#if top}<p class="top10"><Top10Badge size={22} /><b>No. {top.rank} in shows today</b><span>on {providerName(top.provider)} in {countryName(scope.country)}</span></p>{/if}
    <h1>{title.title}</h1>
    <p class="sub">{[title.release_date?.slice(0, 4), plural(regular.length, 'season'), plural(regular.reduce((n, s) => n + s.total_episodes, 0), 'episode')].filter(Boolean).join(' · ')}</p>
    {#if lib}<p class="mine">{#if yours.watched}<Icon name="check" size={14} />{/if}<Roll text={yours.text || statusLabel(lib)} /></p>{/if}
    <div class="hactions">
      {#if next}
        <button class="btn-primary" onclick={() => markOne(next, 'hero')}><Icon name="check" size={16} />Watched <Roll text={epCode(next.season_number, next.episode_number)} /></button>
        {#if refusedAt(next, 'hero')}<SaveError why={refusedAt(next, 'hero').why} onretry={() => markOne(next, 'hero')} />{/if}
      {/if}
      <a class="btn-secondary" href="#/title/tv/{id}">Title page</a>
      <TitleMenu t={lib ?? { tmdb_kind: 'tv', tmdb_id: id, title: title.title, poster_path: title.poster_path }} {onlog} progress={p} align="left" />
    </div>
  </TitleHero>

  <div class="page">
    {#if overview}<RatingsRow r={overview.ratings} tmdb={overview.ratings?.sources?.find((x) => x.source === 'tmdb')?.value ?? overview.metadata?.vote_average} failed={!!overview.errors?.ratings} />{/if}

    <section class="seasons">
      <div class="tabs" role="group" aria-label="Season">
        {#each seasons as s (s.season_number)}
          <button aria-pressed={s.season_number === seasonNo} onclick={() => setQuery({ season: s.season_number }, { replace: true })}>
            {seasonName(s.season_number)}
            <span class="tc num">{#if s.watched_episodes === s.total_episodes && s.total_episodes}<Icon name="check" size={12} />{:else}<Roll text={s.watched_episodes} />/{s.total_episodes}{/if}</span>
          </button>
        {/each}
        <label class="sp"><input type="checkbox" checked={specials} onchange={(e) => setQuery({ specials: e.currentTarget.checked ? '1' : '', season: '' }, { replace: true })} /> Include specials</label>
      </div>

      {#if season}
        <div class="panel season">
          <div class="seh">
            <div>
              <h2>{seasonName(season.season_number)}</h2>
              <span class="hint">{range(season)} · {#key seasonNo}<Roll text={season.watched_episodes} />{/key} of {season.total_episodes} watched</span>
            </div>
            <div class="seh-actions">
              {#if seasonLeft}<button class="btn-secondary sm" disabled={busy(`season:${season.season_number}`)} aria-busy={busy(`season:${season.season_number}`)} onclick={() => markSeason(season.season_number)}><Icon name="check" size={14} />Mark season watched</button>{/if}
              {#if season.watched_episodes}<button class="quiet sm" disabled={busy(`unmark-season:${season.season_number}`)} aria-busy={busy(`unmark-season:${season.season_number}`)} onclick={() => unmarkSeason(season)}>Mark unwatched</button>{/if}
            </div>
          </div>
          <ol class="eps">
            {#each season.episodes as e (e.episode_number)}
              {const isAired = $derived(aired(e))}
              {const saving = $derived(ticking(e))}
              {const removing = $derived(busy(`unmark:${epKey(e.season_number, e.episode_number)}`))}
              {const src = $derived(picture(e))}
              {const hidden = $derived(detailsHidden(e))}
              <li class={{ watched: e.watch_count > 0, future: !isAired, next: e === next }}>
                <a class="thumb" href="#/episode/{id}/{e.season_number}/{e.episode_number}" tabindex="-1" aria-hidden="true">
                  {#key src}{#if src}<img src="https://image.tmdb.org/t/p/w300{src}" alt="" loading="lazy" in:fade={{ duration: duration('base') }} />{/if}{/key}
                </a>
                <div class="ebody">
                  <a class="ename" href="#/episode/{id}/{e.season_number}/{e.episode_number}"><span class="num">E{e.episode_number}</span>{' · '}{episodeName(e)}
                    {#if e === next}{' '}<span class="tag">Up next</span>{/if}
                    {#if EPISODE_TYPE[e.episode_type]}{' '}<span class="badge">{EPISODE_TYPE[e.episode_type]}</span>{/if}
                  </a>
                  <span class="hint">
                    {#if !e.air_date}No air date yet{:else if isAired}{dayLabel(e.air_date)}{:else}<span class="new">Airs {dayLabel(e.air_date)}</span>{/if}
                    {#if e.runtime}{' · '}{e.runtime} min{/if}
                    {#if hidden && e.overview}{' · '}description hidden{/if}
                    {#if e.watch_count && e.last_watched_at}{' · '}<span class="seen">watched {sinceDay(e.last_watched_at)}{#if e.watch_count > 1}, {e.watch_count}×{/if}</span>{/if}
                  </span>
                  {#if !hidden && e.overview}<p class="about" in:fade={{ duration: duration('base') }}>{e.overview}</p>{/if}
                  {#if refusedAt(e, 'row')}<SaveError why={refusedAt(e, 'row').why} onretry={() => markOne(e)} />{/if}
                </div>
                <!-- While a tick is on its way the check shows at once, with a dashed ring (not
                     colour alone) and aria-busy; that one button waits, nothing else does. -->
                <button class={['tick', { saving }]} aria-pressed={e.watch_count > 0} aria-busy={saving || removing} disabled={saving || removing || (!isAired && !e.watch_count)}
                  aria-label="{epCode(e.season_number, e.episode_number)} {saving ? 'saving as watched' : e.watch_count ? 'watched; mark unwatched' : isAired ? 'mark watched' : 'not aired yet'}"
                  title={saving ? 'Saving…' : e.watch_count ? 'Watched. Click to remove.' : isAired ? 'Mark watched today' : 'Not aired yet'}
                  onclick={() => (e.watch_count ? unmark(e) : markOne(e))}>
                  <Mark name="check" size={16} on={e.watch_count > 0} live={saving || drawing} />
                </button>
                <details class="emenu">
                  <summary aria-label="More for {epCode(e.season_number, e.episode_number)}" title="More"><Icon name="more" size={15} /></summary>
                  <div class="pop">
                    {#if isAired}<button type="button" disabled={busy(`upto:${epKey(e.season_number, e.episode_number)}`)} onclick={(ev) => { shut(ev); markUpTo(e) }}><Icon name="check" size={14} />Mark up to here</button>{/if}
                    <button type="button" onclick={(ev) => { shut(ev); logEp(e) }}><Icon name="plus" size={14} />Log with date and rating…</button>
                    {#if e.watch_count && !saving}<button type="button" class="danger" disabled={removing} onclick={(ev) => { shut(ev); unmark(e) }}><Icon name="trash" size={14} />Mark unwatched</button>{/if}
                  </div>
                </details>
              </li>
            {/each}
          </ol>
        </div>
      {:else}
        <p class="hint">TMDB lists no episodes for this show yet.</p>
      {/if}
    </section>

    <dl class="numbers" aria-label="In numbers">
      <div><dt>Watched</dt><dd class="num"><Roll text={p.watched_episodes} /><small>/{p.aired_episodes}</small></dd></div>
      <div><dt>Time left</dt><dd class="num"><Roll text={minutesLeft ? hm(minutesLeft) : '–'} by={9} /></dd></div>
      <div><dt>Time watched</dt><dd class="num"><Roll text={minutesWatched ? hm(minutesWatched) : '–'} by={9} /></dd></div>
      <div>
        <dt>{next ? 'Up next' : upcoming ? 'Next episode airs' : 'Status'}</dt>
        <dd class="words">
          {#if next}<Roll line text="{epCode(next.season_number, next.episode_number)} · {episodeName(next)}" />
          {:else if upcoming}<span class="new">{dayLabel(upcoming.air_date)} · {epCode(upcoming.season_number, upcoming.episode_number)}</span>
          {:else if p.aired_episodes}Caught up{:else}Nothing aired yet{/if}
        </dd>
      </div>
    </dl>

    <section class="panel pad map" aria-label="Every episode">
      <div class="mh">
        <h2>Progress</h2>
        <span class="legend"><i class="cell watched"></i>Watched <i class="cell aired"></i>Not watched <i class="cell future"></i>Not aired</span>
        {#if p.watched_episodes < p.aired_episodes}
          <button class="btn-secondary sm" disabled={busy('all')} aria-busy={busy('all')} onclick={markAll}>Mark all aired watched</button>
        {/if}
      </div>
      {#each seasons as s (s.season_number)}
        <div class="mrow">
          <button class={['mlabel', { on: s.season_number === seasonNo }]} onclick={() => setQuery({ season: s.season_number }, { replace: true })}>{s.season_number === 0 ? 'Sp' : `S${s.season_number}`}</button>
          <span class="cells" role="img" aria-label="{seasonName(s.season_number)}: {s.watched_episodes} of {s.total_episodes} watched">
            {#each s.episodes as e (e.episode_number)}
              <i class={['cell', { watched: e.watch_count > 0, aired: aired(e) && !e.watch_count, future: !aired(e), next: e === next }]} title="{epCode(e.season_number, e.episode_number)} · {episodeName(e)}{e.watch_count ? ' · watched' : aired(e) ? '' : e.air_date ? ` · airs ${dayLabel(e.air_date)}` : ' · no air date'}"></i>
            {/each}
          </span>
          <span class="mcount num"><Roll text={s.watched_episodes} />/{s.total_episodes}</span>
        </div>
      {/each}
    </section>
  </div>
{/if}

<style>
  .page { padding: 24px var(--gutter) 48px; display: grid; gap: 20px; }
  .top10 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 14.5px; }
  .sub { font-size: 15px; font-weight: 500; }
  .mine { display: flex; align-items: center; gap: 6px; color: var(--accent-yours); font-size: 15px; font-weight: 600; }
  .hactions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 10px; }
  .numbers { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1px; margin: 0; border-radius: 16px; overflow: hidden; background: var(--border-subtle); }
  .numbers div { display: grid; align-content: start; gap: 3px; min-width: 0; padding: 12px 14px; background: var(--bg-surface); }
  dt { color: var(--text-muted); font-size: 12.5px; font-weight: 600; }
  dd { margin: 0; font: 700 22px/1.1 var(--font-sans); }
  dd small { color: var(--text-muted); font-size: 15px; }
  dd.words { font: 600 15px/1.4 var(--font-display); }
  .new { color: var(--delta-debut); font-weight: 600; }

  .map { gap: 6px; }
  .mh { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 4px; }
  .legend { display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: 12.5px; }
  .legend .cell { margin-left: 8px; }
  .legend .cell:first-child { margin-left: 0; }
  .mh .btn-secondary { margin-left: auto; }
  .mrow { display: grid; grid-template-columns: 36px 1fr 52px; align-items: center; gap: 10px; }
  .mlabel { height: 24px; border: 0; border-radius: 6px; background: none; color: var(--text-muted); font: 700 13px/1 var(--font-sans); cursor: pointer; }
  .mlabel:hover, .mlabel.on { background: var(--bg-elevated); color: var(--text-primary); }
  .cells { display: flex; flex-wrap: wrap; gap: 3px; }
  .cell { display: inline-block; width: 14px; height: 14px; border-radius: 3px; transition: background-color var(--dur-slow) var(--ease-out); }
  .cell.watched { background-color: var(--accent-yours); }
  .cell.aired { background-color: var(--bg-elevated); box-shadow: inset 0 0 0 1px var(--border-strong); }
  .cell.future { background: transparent; box-shadow: inset 0 0 0 1px var(--border-subtle); background-image: repeating-linear-gradient(135deg, var(--border-subtle) 0 1.5px, transparent 1.5px 4px); }
  .cell.next { box-shadow: inset 0 0 0 2px var(--accent-yours); }
  .mcount { color: var(--text-muted); font-size: 12.5px; text-align: right; }

  .seasons { display: grid; gap: 12px; }
  .tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .tabs button { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px; border: 0; border-radius: 17px; background: var(--bg-surface); color: var(--text-muted); font: 600 14px/1 var(--font-sans); cursor: pointer; }
  .tabs button[aria-pressed='true'] { background: var(--accent-primary); color: var(--accent-on); }
  .tc { font-size: 12px; opacity: 0.8; display: inline-flex; }
  .sp { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; color: var(--text-muted); font-size: 13.5px; cursor: pointer; }

  .season { padding: 16px 10px 8px; }
  .seh { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 0 10px 10px; }
  .seh h2 { margin: 0 0 2px; font: 700 20px/1.2 var(--font-display); }
  .seh-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .sm { height: 32px; padding: 0 14px; font-size: 13.5px; gap: 6px; white-space: nowrap; }
  .quiet { border: 0; border-radius: 16px; background: none; color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .quiet:hover { color: var(--delta-down); background: var(--bg-elevated); }

  .eps { display: grid; margin: 0; padding: 0; list-style: none; }
  .eps li { display: grid; grid-template-columns: 128px minmax(0, 1fr) 36px 32px; align-items: center; gap: 16px; padding: 10px; border-radius: 10px; }
  .eps li:hover { background: var(--bg-elevated); }
  .eps li.next { background: color-mix(in srgb, var(--accent-yours) 9%, transparent); }
  .eps li.future .ename { color: var(--text-muted); }
  .ename:hover { text-decoration: underline; text-underline-offset: 3px; }
  .thumb { display: block; aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; background: var(--bg-elevated); }
  .thumb img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 50% 25%; }
  .eps li.future .thumb img { opacity: 0.6; }
  .tick { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; background: none; box-shadow: inset 0 0 0 1.5px var(--border-strong); color: var(--text-muted); cursor: pointer; }
  .tick:hover:not(:disabled) { box-shadow: inset 0 0 0 2px var(--accent-yours); }
  .tick[aria-pressed='true'] { background: var(--accent-yours); box-shadow: none; color: #1a0d05; }
  .tick:disabled { cursor: default; opacity: 0.4; }
  /* Saving: the check is shown, with a dashed ring that says it isn't confirmed yet. */
  .tick.saving, .tick.saving:disabled { opacity: 0.75; outline: 1.5px dashed var(--accent-yours); outline-offset: 2px; cursor: progress; }
  .ebody { display: grid; gap: 2px; min-width: 0; }
  .ename { color: inherit; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 15px/1.3 var(--font-display); }
  .tag { color: var(--accent-yours); font: 700 11.5px/1 var(--font-sans); text-transform: uppercase; letter-spacing: 0.05em; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 9px; background: var(--bg-elevated); font: 700 11.5px/1.5 var(--font-sans); }
  .seen { color: var(--accent-yours); }
  .about { display: -webkit-box; margin: 2px 0 0; max-width: 90ch; overflow: hidden; color: var(--text-muted); font-size: 14px; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }

  .emenu { position: relative; }
  .emenu summary { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; color: var(--text-muted); cursor: pointer; list-style: none; }
  .emenu summary::-webkit-details-marker { display: none; }
  .emenu summary:hover, .emenu[open] summary { background: var(--bg-surface); color: var(--text-primary); }
  .emenu summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .pop { position: absolute; right: 0; top: 34px; z-index: 20; display: grid; gap: 1px; min-width: 230px; padding: 6px; border-radius: 12px; background: var(--bg-surface); box-shadow: 0 18px 50px -12px rgb(0 0 0 / 0.55), 0 0 0 1px var(--border-subtle); }
  .pop button { display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); text-align: left; font: 500 14px/1.2 var(--font-sans); cursor: pointer; }
  .pop button:hover, .pop button:focus-visible { background: var(--bg-elevated); outline: none; }
  .pop .danger { color: var(--delta-down); }
  .emenu[open] .pop { animation: menu-in var(--dur-fast) var(--ease-out); transform-origin: top right; }

  @media (max-width: 720px) {
    .numbers { grid-template-columns: 1fr 1fr; }
    .eps li { grid-template-columns: 96px minmax(0, 1fr) 36px 30px; gap: 10px; }
    .about { display: none; }
    .ename { white-space: normal; }
    .sp { margin-left: 0; }
  }
</style>
