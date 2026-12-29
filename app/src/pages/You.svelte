<!-- You (#/you): your year in one sentence, then only cards that lead somewhere (your year as a
     story, a cinema plan still to pay off, shows you left behind) and what you watched lately.
     Diary, Lists, Collection, Library and Statistics are the tabs above. -->
<script>
  import Icon from '../components/Icon.svelte'
  import Poster from '../components/Poster.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import YouTabs from '../components/YouTabs.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { daysUntil, nearDay } from '../lib/dates.js'
  import { plural, splitDuration } from '../lib/duration.js'
  import { library } from '../lib/library.svelte.js'
  import { session } from '../lib/session.svelte.js'
  import { stars } from '../lib/rows.js'
  import { epCode } from '../lib/shows.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { inTurn } from '../lib/year-story.js'

  let stats = $state(null)
  let year = $state(null)
  let savings = $state(null)
  let queue = $state(null)
  let lately = $state(null)
  let error = $state('')
  const today = $derived(currentDay())
  const thisYear = $derived(Number(today.slice(0, 4)))

  $effect(() => {
    // Each paints its last result first (lib/cache.js). The rest of the page still works
    // without all but the numbers, so their failures leave them out.
    const y = thisYear
    const stops = [
      cached('me:stats-detailed:', (signal) => api.statsDetailed('', signal), { last: true, show: (d) => { stats = d; error = '' }, fail: (err, { cached }) => { if (!cached) error = err.message } }),
      cached(`me:year:${y}`, (signal) => api.statsYear(y, signal), { last: true, show: (r) => (year = r) }),
      cached('me:subscription-savings', (signal) => api.subscriptionSavings(signal), { last: true, show: (d) => (savings = d) }),
      cached('me:show-queue', (signal) => api.showQueue(undefined, signal), { last: true, show: (q) => (queue = q) }),
      cached('me:lately', (signal) => api.diary({ limit: 60 }, signal), { last: true, show: (r) => (lately = r?.watches ?? []), fail: (_, { cached }) => { if (!cached) lately = [] } }),
    ]
    return () => stops.forEach((stop) => stop())
  })

  const s = $derived(stats)
  const time = (minutes) => {
    const { months, days, hours } = splitDuration(minutes)
    const d = months * 30 + days
    return [d ? plural(d, 'day') : '', hours || !d ? plural(hours, 'hour') : ''].filter(Boolean).join(' ')
  }
  const sentence = $derived.by(() => {
    if (!s) return ''
    const parts = [s.this_year_episodes ? plural(s.this_year_episodes, 'episode') : '', s.this_year_movies ? plural(s.this_year_movies, 'film') : ''].filter(Boolean)
    if (!parts.length) return 'Nothing logged this year yet.'
    if (s.this_year?.minutes >= 60) parts.push(time(s.this_year.minutes))
    const streak = s.streak?.current ?? 0
    return `This year: ${parts.join(', ')}.${streak >= 2 ? ` ${streak} days in a row.` : ''}`
  })

  // Your year: always, once something is logged in it. In January, before that, last year's.
  const yearPosters = $derived([...new Set(inTurn(year?.most_watched ?? []).map((t) => library.get(t.tmdb_kind, t.tmdb_id)?.poster_path).filter(Boolean))].slice(0, 4))
  const has = $derived(!!year?.totals?.watches)
  const january = $derived(!!year && !has && today.slice(5, 7) === '01')
  const december = $derived(today.slice(5, 7) === '12')

  // A plan still to pay off this period.
  const plan = $derived.by(() => {
    for (const p of savings?.subscriptions ?? []) {
      const need = p.break_even_watches ?? 0, done = p.months?.at(-1)?.watches ?? 0
      if (p.active && need && done < need) {
        const end = p.period === 'month' ? new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).toISOString().slice(0, 10) : null
        return { name: p.plan, need, done, left: end ? daysUntil(end, today) + 1 : null }
      }
    }
    return null
  })
  const behind = $derived((queue?.shows ?? []).filter((x) => x.stage === 'stalled'))

  // The latest watch of each title; a rewatch or the next episode doesn't repeat a poster.
  const recent = $derived.by(() => {
    const seen = new Set()
    return (lately ?? []).filter((w) => { const k = `${w.tmdb_kind}:${w.tmdb_id}`; return !seen.has(k) && seen.add(k) }).slice(0, 14)
  })
</script>

<YouTabs current="you" />
<div class="page">
  <header>
    <span class="avatar" aria-hidden="true">{session.user.username.slice(0, 1).toUpperCase()}</span>
    <div class="who">
      <h1>{session.user.username}</h1>
      {#if error}<p class="bad" role="alert">Your numbers didn’t load. {error}</p>
      {:else}<p class="num">{#if sentence}<RollCounts text={sentence} />{:else}<span class="skeleton line" aria-label="Loading"></span>{/if}</p>{/if}
    </div>
    <a class="btn-secondary" href="#/settings"><Icon name="gear" size={16} />Settings</a>
  </header>

  {#if has || january || plan || behind.length}
    <div class="cards">
      {#if has || january}
        <a class={['card', { first: december }]} href="#/year/{january ? thisYear - 1 : thisYear}">
          <h2>Your {january ? thisYear - 1 : thisYear}<Icon name="chevron" size={18} /></h2>
          {#if yearPosters.length}<span class="mini" aria-hidden="true">{#each yearPosters as p (p)}<Poster path={p} title="" width={46} radius={6} size="w92" />{/each}</span>{/if}
          <span class="hint">{december ? 'Your year as a story is ready' : 'The year as a story'}</span>
        </a>
      {/if}
      {#if plan}
        <a class="card" href="#/you/stats?kind=movie">
          <h2>Cinema plan<Icon name="chevron" size={18} /></h2>
          <b class="num"><RollCounts text="{plan.done} of {plan.need} films to break even" /></b>
          <span class="bar" aria-hidden="true"><i style:width="{Math.max(2, (plan.done / plan.need) * 100)}%"></i></span>
          <span class="hint">{plan.name}{#if plan.left}{' · '}{plural(plan.left, 'day')} left{/if}</span>
        </a>
      {/if}
      {#if behind.length}
        <a class="card" href="#/tv">
          <h2>Not watched in a while<Icon name="chevron" size={18} /></h2>
          <span class="mini" aria-hidden="true">{#each behind.slice(0, 4) as x (x.tmdb_id)}<Poster path={x.poster_path} seed={x.tmdb_id} title={x.title ?? ''} width={46} radius={6} size="w92" />{/each}</span>
          <span class="hint">{plural(behind.length, 'show')}. Go on, or put on hold</span>
        </a>
      {/if}
    </div>
  {/if}

  {#if lately === null || recent.length}
    <section aria-labelledby="la-h">
      <div class="sh"><h2 id="la-h">Lately</h2><a class="hint" href="#/diary">From your diary</a></div>
      {#if lately === null}<div class="skeleton" style="height:250px" aria-busy="true" aria-label="Loading"></div>
      {:else}
        <ul class="rail" aria-label="Watched lately">
          {#each recent as w (w.id)}
            <li><a href={w.subject_kind === 'episode' ? `#/show/${w.tmdb_id}` : `#/title/movie/${w.tmdb_id}`} title={w.title}>
              <Poster path={w.poster_path} seed={w.tmdb_id} title={w.title ?? ''} width={140} radius={10} size="w342" />
              <span class="name">{w.title}</span>
              <span class="cap num">{[w.subject_kind === 'episode' ? epCode(w.season_number, w.episode_number) : stars(w.rating), nearDay(w.watched_on, today)].filter(Boolean).join(' · ')}</span>
            </a></li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>

<style>
  .page { display: grid; gap: 24px; padding: 20px var(--gutter) 48px; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; }
  .avatar { display: grid; place-items: center; width: 56px; height: 56px; border-radius: 50%; background: var(--bg-elevated); font: 700 24px/1 var(--font-display); }
  .who { flex: 1; min-width: 220px; }
  h1 { margin: 0; font: 700 26px/1.2 var(--font-display); letter-spacing: -0.01em; }
  p { margin: 2px 0 0; color: var(--text-muted); font-size: 15.5px; }
  .line { display: inline-block; width: 300px; max-width: 100%; height: 14px; }
  h2 { margin: 0; font: 700 20px/1.25 var(--font-display); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
  .card { display: grid; align-content: start; gap: 10px; padding: 18px; border-radius: 18px; background: var(--bg-surface); color: inherit; text-decoration: none; transition: background-color var(--dur-fast) var(--ease-out); }
  .card:hover { background: var(--bg-elevated); }
  .card.first { order: -1; }
  .card h2 { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .card h2 :global(svg) { color: var(--accent-yours); }
  .mini { display: flex; gap: 8px; }
  .bar { height: 5px; border-radius: 3px; background: var(--border-subtle); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--accent-yours); transition: width var(--dur-slow) var(--ease-out); }
  section { min-width: 0; }
  .sh { display: flex; align-items: baseline; gap: 12px; margin-bottom: 8px; }
  .rail { display: flex; gap: 14px; margin: 0; padding: 6px 0 10px; list-style: none; overflow-x: auto; scrollbar-width: thin; }
  .rail li { flex: none; width: 140px; }
  .rail a { display: grid; gap: 4px; color: inherit; text-decoration: none; }
  .rail :global(.poster) { transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  .rail a:hover :global(.poster) { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  .name { margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 15px/1.25 var(--font-display); }
  .cap { color: var(--text-muted); font-size: 13px; }
</style>
