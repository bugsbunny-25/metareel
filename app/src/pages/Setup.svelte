<!-- First-run setup (#/setup): where you watch, what you're watching, how far you are, spoilers. Four
     short steps on one page without the menu. Each can be skipped, saves as you leave it, and goes on
     where you were if you close the tab. Ends on Home. -->
<script>
  import { untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import Mark from '../components/Mark.svelte'
  import Poster from '../components/Poster.svelte'
  import Switch from '../components/Switch.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { duration, SKELETON_DELAY, after } from '../lib/motion.js'
  import { prefs, updatePrefs } from '../lib/prefs.svelte.js'
  import { navigate } from '../lib/router.svelte.js'
  import { posterSrc } from '../lib/rows.js'
  import { reference, scope, setScope } from '../lib/scope.svelte.js'
  import { session } from '../lib/session.svelte.js'
  import { airedOf, guessCountry, nameSome, popularOn, saveSetup, savedSetup, stepsFor } from '../lib/setup.js'
  import { epCode } from '../lib/shows.js'
  import { SPOILERS, setSpoilerPref, spoilerPref } from '../lib/spoiler-prefs.svelte.js'
  import { currentDay } from '../lib/today.svelte.js'
  import { browserZone } from '../lib/dates.js'
  import { userGeneration } from '../lib/user-state.js'

  const user = session.user.username
  const saved = savedSetup(user)
  const again = !!saved?.again
  let picked = $state(saved?.picked ?? [])
  let step = $state(saved?.step ?? 'where')
  // Filled by an import, or in use already: there's no need to pick titles.
  let imported = $state(null)
  $effect(() => {
    if (imported !== null || !library.loaded) return
    untrack(() => {
      const own = new Set(picked.map((p) => libKey(p.kind, p.id)))
      imported = !again && [...library.byKey.keys()].some((k) => !own.has(k))
      if (imported && step !== 'where') step = 'last'
    })
  })
  const steps = $derived(stepsFor({ picked, imported: !!imported }))
  const at = $derived(Math.max(0, steps.indexOf(step)))
  $effect(() => saveSetup(user, { step, picked: $state.snapshot(picked), again }))
  const ready = $derived(prefs.loaded && reference.loaded && library.loaded)

  let busy = $state(false)
  let error = $state('')

  // 1. Where you watch
  let country = $state('')
  let services = $state([]) // provider ids you pay for
  let offered = $state(null) // rotation services in the country
  let all = $state(false)
  $effect(() => {
    if (ready && !country) untrack(() => {
      const region = new Intl.Locale(navigator.language).region
      country = guessCountry(prefs.values.country, region, reference.countries.map((c) => c.code), scope.country)
      services = [...(prefs.values.services ?? [])]
    })
  })
  let offerNonce = $state(0)
  let offerError = $state('')
  $effect(() => {
    offerNonce
    if (!country) return
    const cc = country
    offered = null
    offerError = ''
    return cached(`pub:rotation:${JSON.stringify([cc, {}])}`, (signal) => api.rotation(cc, {}, signal), {
      show: (r) => (offered = r.services ?? []),
      fail: (err, { cached }) => { if (!cached) offerError = err.message },
    })
  })
  const mine = $derived((offered ?? []).filter((s) => services.includes(s.provider_id)))
  const flip = (id) => (services = services.includes(id) ? services.filter((x) => x !== id) : [...services, id])

  // 2. What you're watching
  let popular = $state(null) // { items, from }
  let popularError = $state('')
  let popularNonce = $state(0)
  const slugs = $derived(mine.map((s) => s.chart_provider).filter(Boolean))
  $effect(() => {
    popularNonce
    if (step !== 'titles' || !country || (!offered && !offerError)) return
    const [cc, want] = [country, slugs]
    popularError = ''
    const ctrl = new AbortController()
    ;(async () => {
      try {
        if (want.length) {
          const r = await api.top10Country(cc, ctrl.signal)
          const items = popularOn([...(r.movies ?? []), ...(r.tv_shows ?? [])].map((e) => ({ kind: e.tmdb_kind ?? (e.kind === 'tv_show' ? 'tv' : 'movie'), id: e.tmdb_id && String(e.tmdb_id), title: e.name, poster: e.poster_path, rank: e.rank, provider: e.provider })), want)
          if (ctrl.signal.aborted) return
          if (items.length) return (popular = { items, from: nameSome(mine.filter((s) => s.chart_provider).map((s) => s.provider_name)) })
        }
        const r = await api.trending('', ctrl.signal)
        if (!ctrl.signal.aborted) popular = { items: (r.items ?? []).map((t) => ({ kind: t.tmdb_kind ?? t.kind, id: String(t.tmdb_id), title: t.title, poster: t.poster_path })).filter((t) => t.poster).slice(0, 21), from: '' }
      } catch (err) {
        if (!ctrl.signal.aborted) popularError = err.message
      }
    })()
    return () => ctrl.abort()
  })
  let q = $state('')
  let found = $state({ status: 'idle', items: [] })
  $effect(() => {
    const text = q.trim()
    if (text.length < 2) { found = { status: 'idle', items: [] }; return }
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      found = { status: 'loading', items: untrack(() => found.items) }
      api.searchTMDB(text, undefined, ctrl.signal)
        .then((r) => { if (!ctrl.signal.aborted) found = { status: 'ok', items: (r.results ?? []).map((x) => ({ kind: x.tmdb_kind, id: String(x.tmdb_id), title: x.title, poster: x.poster_path })) } })
        .catch((err) => { if (!ctrl.signal.aborted) found = { status: 'error', items: [], error: err.message } })
    }, 250)
    return () => { clearTimeout(timer); ctrl.abort() }
  })
  const same = (a) => (b) => a.kind === b.kind && a.id === b.id
  let live = $state('')
  function pick(t) {
    const was = picked.some(same(t))
    picked = was ? picked.filter((p) => !same(t)(p)) : [...picked, { kind: t.kind, id: t.id, title: t.title, poster: t.poster }]
    live = was ? '' : libKey(t.kind, t.id)
  }
  // Ones found by searching stay in view once picked.
  const shown = $derived(q.trim().length >= 2 ? found.items : [...picked.filter((p) => popular && !popular.items.some(same(p))), ...(popular?.items ?? [])])

  // 3. How far you are
  const shows = $derived(picked.filter((p) => p.kind === 'tv'))
  let far = $state({}) // id → { how: 'none' | 'part' | 'all', upTo: 'season:episode' }
  let episodes = $state({}) // id → aired episodes, or { error }
  async function loadEpisodes(id) {
    const gen = userGeneration()
    delete episodes[id]
    try {
      const d = await api.show(id)
      if (gen === userGeneration()) episodes[id] = airedOf(d.seasons, currentDay())
    } catch (err) {
      if (gen === userGeneration()) episodes[id] = { error: err.message }
    }
  }
  function setFar(id, how) {
    far[id] = { ...far[id], how }
    if (how === 'part' && !Array.isArray(episodes[id])) loadEpisodes(id)
  }
  const HOW = [['none', 'Not yet'], ['part', 'Part-way'], ['all', 'Up to date']]

  // Leaving a step saves it. A step that couldn't be saved stays, and says why.
  const SAVE = {
    async where() {
      const provider = mine.find((s) => s.chart_provider)?.chart_provider
      await updatePrefs({ country, services: $state.snapshot(services), ...(provider ? { provider } : {}) })
      setScope({ country, ...(provider ? { provider } : {}) }, { own: false })
    },
    async titles() {
      for (const p of picked) if (!library.get(p.kind, p.id)?.status) await library.toggleWatchlist(p.kind, p.id, { title: p.title, poster_path: p.poster })
    },
    async far() {
      for (const p of shows) {
        const f = far[p.id]
        if (!f || f.saved || f.how === 'none') continue
        if (f.how === 'part' && !f.upTo) continue
        const [season_number, episode_number] = (f.upTo ?? '').split(':').map(Number)
        await api.markEpisodes(p.id, { ended_at: new Date().toISOString(), tz: browserZone(), ...(f.how === 'all' ? { scope: 'all' } : { scope: 'up_to', season_number, episode_number }) })
        f.saved = true
        library.refresh('tv', p.id).catch(() => {})
      }
    },
    async last() {},
  }
  async function next(skip = false) {
    if (busy) return
    const gen = userGeneration()
    busy = true
    error = ''
    try {
      if (!skip) await SAVE[step]()
      else if (step === 'titles') picked = []
      const to = steps[steps.indexOf(step) + 1]
      if (!to) await updatePrefs({ setup_done: true })
      if (gen !== userGeneration()) return
      if (to) step = to
      else {
        done = true
        saveSetup(user, null)
        navigate('/')
      }
    } catch (err) {
      if (gen === userGeneration()) error = `That wasn’t saved. ${err.message}`
    } finally {
      busy = false
    }
  }
  let done = false
  const back = () => { error = ''; step = steps[at - 1] }
  // After its own save, this effect must not bring the place back.
  $effect(() => () => { if (done) saveSetup(user, null) })

  let heading = $state(null)
  let first = true
  $effect(() => {
    step
    if (first) { first = false; return }
    heading?.focus({ preventScroll: true })
    scrollTo(0, 0)
  })
  let slow = $state(false)
  $effect(() => (ready ? void (slow = false) : after(SKELETON_DELAY, () => (slow = true))))
</script>

{#snippet head(title, text)}
  <h1 bind:this={heading} tabindex="-1">{title}</h1>
  <p class="lead">{text}</p>
{/snippet}

<div class="setup">
  <ol class="steps" aria-label="Step {at + 1} of {steps.length}">{#each steps as s, i (s)}<li class={{ on: i <= at }}><i></i></li>{/each}</ol>
  {#if !ready}
    {#if slow}<div class="skeleton" style="height:300px" aria-busy="true" aria-label="Loading"></div>{/if}
  {:else}
    {#key step}
      <section in:fade={{ duration: duration('base') }}>
        {#if step === 'where'}
          {@render head('Where do you watch?', 'This decides the charts, services and prices you see.')}
          <label class="field">Country
            <select bind:value={country}>{#each reference.countries as c (c.code)}<option value={c.code}>{c.name}</option>{/each}</select>
          </label>
          <h2 id="svc">Services you pay for</h2>
          {#if offerError}<p class="alert" role="alert">The services didn’t load. {offerError} <button type="button" class="btn-secondary" onclick={() => offerNonce++}>Retry</button></p>
          {:else if !offered}<div class="skeleton" style="height:180px" aria-busy="true" aria-label="Loading services"></div>
          {:else}
            <div class="services" role="group" aria-labelledby="svc">
              {#each all ? offered : offered.slice(0, 8) as s (s.provider_id)}
                {const on = $derived(services.includes(s.provider_id))}
                <button type="button" aria-pressed={on} onclick={() => flip(s.provider_id)}>
                  {#if s.logo_path}<img src={posterSrc(s.logo_path, 'w92')} alt="" width="34" height="34" loading="lazy" />{:else}<span class="nologo"></span>{/if}
                  <span>{s.provider_name}</span>
                  <i class={['ring', { on }]}><Mark name="check" {on} live size={16} /></i>
                </button>
              {:else}<p class="hint">metareel doesn’t know any services here yet.</p>{/each}
            </div>
            {#if offered.length > 8 && !all}<button type="button" class="btn-secondary" onclick={() => (all = true)}>All services</button>{/if}
          {/if}
        {:else if step === 'titles'}
          {@render head('What are you watching?', `Pick a few shows and films.${popular?.from ? ` Popular on ${popular.from} now.` : ''}`)}
          <input class="search" type="search" placeholder="Search for any title" aria-label="Search for any title" bind:value={q} autocomplete="off" />
          {#if found.status === 'error' && q.trim().length >= 2}<p class="alert" role="alert">Search didn’t work. {found.error}</p>
          {:else if popularError && q.trim().length < 2}<p class="alert" role="alert">The titles didn’t load. {popularError} <button type="button" class="btn-secondary" onclick={() => popularNonce++}>Retry</button></p>
          {:else if q.trim().length < 2 && !popular}<div class="skeleton" style="height:420px" aria-busy="true" aria-label="Loading"></div>
          {:else if found.status === 'ok' && q.trim().length >= 2 && !shown.length}<p class="hint">Nothing called “{q.trim()}”.</p>
          {:else}
            <ul class="posters" aria-label="Titles">
              {#each shown as t (`${t.kind}:${t.id}`)}
                {const on = $derived(picked.some(same(t)))}
                <li><button type="button" aria-pressed={on} class={{ on }} onclick={() => pick(t)} title={t.title}>
                  <Poster path={t.poster} seed={t.id} title={t.title} width={140} radius={12} size="w342" />
                  <i class={['ring', { on }]}><Mark name="check" {on} live={live === `${t.kind}:${t.id}`} size={16} /></i>
                  <span class="sr">{t.title}, {t.kind === 'tv' ? 'show' : 'film'}</span>
                </button></li>
              {/each}
            </ul>
          {/if}
        {:else if step === 'far'}
          {@render head('How far are you?', 'So Up next starts at the right episode.')}
          <ul class="shows">
            {#each shows as s (s.id)}
              {const f = $derived(far[s.id] ?? { how: 'none' })}
              {const eps = $derived(episodes[s.id])}
              <li>
                <Poster path={s.poster} seed={s.id} title={s.title} width={56} radius={8} size="w154" />
                <div>
                  <b id="far-{s.id}">{s.title}</b>
                  <div class="seg" role="group" aria-labelledby="far-{s.id}">{#each HOW as [v, l] (v)}<button type="button" aria-pressed={f.how === v} onclick={() => setFar(s.id, v)} disabled={f.saved}>{l}</button>{/each}</div>
                  {#if f.how === 'part'}
                    {#if eps?.error}<p class="hint">Its episodes didn’t load. <button type="button" class="link" onclick={() => loadEpisodes(s.id)}>Retry</button></p>
                    {:else if !eps}<div class="skeleton" style="height:42px; width: 260px" aria-busy="true" aria-label="Loading episodes"></div>
                    {:else if !eps.length}<p class="hint">Nothing of it has aired yet.</p>
                    {:else}
                      <label class="field">Last one you saw
                        <select value={f.upTo ?? ''} disabled={f.saved} onchange={(e) => (far[s.id] = { ...f, upTo: e.currentTarget.value })}>
                          <option value="" disabled>Choose an episode</option>
                          {#each eps as e (`${e.season_number}:${e.episode_number}`)}<option value="{e.season_number}:{e.episode_number}">{epCode(e.season_number, e.episode_number)}</option>{/each}
                        </select>
                      </label>
                    {/if}
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {:else}
          {@render head('One last thing', 'You can change it in Settings.')}
          <div class="switch">
            <span><b id="set-sp">Hide spoilers</b><span class="hint" id="set-sp-h">Pictures and descriptions of episodes you haven’t watched</span></span>
            <Switch checked={spoilerPref('hide_spoilers')} onchange={(on) => setSpoilerPref(SPOILERS[0][0], on)} labelledby="set-sp" describedby="set-sp-h" />
          </div>
        {/if}
      </section>
    {/key}
    {#if error}<p class="err" role="alert">{error}</p>{/if}
    <footer>
      {#if at > 0}<button type="button" class="btn-secondary" disabled={busy} onclick={back}>Back</button>{/if}
      <button type="button" class="btn-primary" disabled={busy || (step === 'where' && !country)} aria-busy={busy} onclick={() => next()}>{at === steps.length - 1 ? 'Finish' : 'Next'}</button>
      {#if at < steps.length - 1}<button type="button" class="btn-secondary" disabled={busy} onclick={() => next(true)}>Skip</button>{/if}
      <span class="import">Coming from another app? <a href="#/import">Import your history</a></span>
    </footer>
  {/if}
</div>

<style>
  .setup { display: grid; gap: 26px; align-content: start; width: 100%; max-width: 980px; min-height: 100dvh; margin: 0 auto; padding: clamp(28px, 9vh, 96px) var(--gutter) 40px; }
  .steps { display: flex; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .steps li { flex: 1; height: 4px; border-radius: 2px; background: var(--border-subtle); overflow: hidden; }
  .steps i { display: block; height: 100%; background: var(--accent-yours); transform: scaleX(0); transform-origin: left; transition: transform var(--dur-slow) var(--ease-out); }
  .steps .on i { transform: none; }
  section { display: grid; gap: 14px; justify-items: start; min-width: 0; }
  h1 { margin: 0; font: 700 36px/1.15 var(--font-display); letter-spacing: -0.02em; outline: none; }
  .lead { margin: -8px 0 8px; color: var(--text-muted); font-size: 16px; }
  h2 { margin: 10px 0 0; font: 700 20px/1.25 var(--font-display); }
  .field { display: grid; gap: 6px; color: var(--text-muted); font-size: 14px; font-weight: 600; }
  select, .search { min-height: 44px; padding: 0 14px; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--bg-surface); color: var(--text-primary); font: 400 16px/1.3 var(--font-sans); }
  select { min-width: 260px; }
  .search { width: min(100%, 420px); }
  .skeleton { width: 100%; }
  .services { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; width: 100%; }
  .services button { display: flex; align-items: center; gap: 12px; min-height: 58px; padding: 10px 14px; border: 2px solid transparent; border-radius: 14px; background: var(--bg-surface); color: var(--text-primary); font: 600 15.5px/1.2 var(--font-sans); text-align: left; cursor: pointer; transition: border-color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out); }
  .services button:hover { background: var(--bg-elevated); }
  .services button[aria-pressed='true'] { border-color: var(--accent-yours); }
  .services img, .nologo { flex: none; width: 34px; height: 34px; border-radius: 8px; background: var(--bg-elevated); }
  .services .ring { margin-left: auto; }
  .ring { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 2px solid var(--border-subtle); border-radius: 50%; color: transparent; transition: background-color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out); }
  .ring.on { border-color: var(--accent-yours); background: var(--accent-yours); color: #1a0d05; }
  .posters { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 18px 14px; width: 100%; margin: 6px 0 0; padding: 0; list-style: none; }
  .posters button { position: relative; display: block; width: 100%; padding: 0; border: 0; border-radius: 12px; background: none; cursor: pointer; }
  .posters button :global(.poster) { width: 100% !important; height: auto; }
  .posters button.on { box-shadow: 0 0 0 3px var(--accent-yours); }
  .posters .ring { position: absolute; top: 6px; right: 6px; border-color: #fff; background: rgb(0 0 0 / 0.45); }
  .posters .ring.on { border-color: var(--accent-yours); background: var(--accent-yours); }
  .shows { display: grid; gap: 18px; width: 100%; margin: 0; padding: 0; list-style: none; }
  .shows li { display: flex; align-items: flex-start; gap: 16px; }
  .shows div { display: grid; justify-items: start; gap: 10px; min-width: 0; }
  .shows b { font: 700 18px/1.25 var(--font-display); }
  .seg { display: inline-flex !important; gap: 0 !important; padding: 2px; border-radius: 11px; background: var(--bg-elevated); }
  .seg button { min-height: 40px; padding: 0 16px; border: 0; border-radius: 9px; background: none; color: var(--text-muted); font: 600 14.5px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .link { padding: 0; border: 0; background: none; color: var(--text-primary); font: inherit; text-decoration: underline; cursor: pointer; }
  .switch { display: flex; align-items: center; justify-content: space-between; gap: 20px; width: 100%; max-width: 560px; padding: 16px 18px; border-radius: 14px; background: var(--bg-surface); }
  .switch > span { display: grid; gap: 3px; }
  .err { margin: 0; color: var(--delta-down); }
  footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  footer button { min-height: 44px; }
  .import { margin-left: auto; color: var(--text-muted); font-size: 14.5px; }
  .import a { color: inherit; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 720px) {
    .posters { grid-template-columns: repeat(3, 1fr); gap: 12px 10px; }
    .import { margin-left: 0; width: 100%; padding-top: 8px; }
    h1 { font-size: 30px; }
  }
</style>
