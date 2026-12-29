<!-- Home's one answer: a thing to watch, why it was picked, Log and Something else. After a log your
     stars show on it, then the next episode or pick rolls in (P3). The card keeps its height. -->
<script>
  import Mark from './Mark.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { choosePick, pickFacts } from '../lib/lead.js'
  import { LOG_HOLD, duration, rollIn, rollOut, wait } from '../lib/motion.js'
  import { overviewKey } from '../lib/prefetch.js'
  import { stars } from '../lib/rows.js'
  import { scope } from '../lib/scope.svelte.js'
  import { epCode } from '../lib/shows.js'
  import { episodeName } from '../lib/spoilers.js'
  import { passOver, visit } from '../lib/visit.svelte.js'
  import { fade } from 'svelte/transition'

  let { picks, shows, onlog } = $props()

  // What you just logged stays on the card until its stars have been seen.
  let logged = $state(null) // { pick, text, state: saving | saved }
  const chosen = $derived(choosePick(picks, visit))
  const pick = $derived(logged?.pick ?? chosen.pick)
  $effect(() => { if (!logged && pick && visit.at !== pick.key) visit.at = pick.key })

  let overview = $state(null) // { key, data }
  $effect(() => {
    if (!pick) return
    const { key, kind, id } = pick
    return cached(overviewKey(kind, id, scope.country), (signal) => api.overview(kind, id, signal), {
      show: (data) => (overview = { key, data }),
      fail: () => (overview = { key, data: null }),
    })
  })
  const about = $derived(overview?.key === pick?.key ? overview : null)
  const art = $derived(about ? about.data?.metadata?.backdrop_path ?? null : null)
  // Until it's known which there is, neither: a poster would only flash.
  const src = $derived(!about ? null : art ? `https://image.tmdb.org/t/p/w1280${art}` : pick.poster ? `https://image.tmdb.org/t/p/w780${pick.poster}` : null)
  const facts = $derived(pick ? pickFacts(pick, { runtime: about?.data?.metadata?.runtime, imdb: about?.data?.ratings?.imdb?.rating, name: pick.episode ? episodeName(pick.episode) : '' }) : '')
  const code = (p) => (p.episode ? epCode(p.episode.season_number, p.episode.episode_number) : '')
  const link = $derived(pick?.episode ? `#/episode/${pick.id}/${pick.episode.season_number}/${pick.episode.episode_number}` : pick ? `#/title/${pick.kind}/${pick.id}` : '')

  function log() {
    const p = pick
    const row = p.show ? shows.follow(p.show) : null
    let at = 0
    onlog({
      kind: p.kind, id: p.id, name: p.title, poster: p.poster, season: p.episode?.season_number, episode: p.episode?.episode_number,
      onsent: (input) => {
        at = Date.now()
        const other = p.episode && (input.season_number !== p.episode.season_number || input.episode_number !== p.episode.episode_number)
        if (!other) logged = { pick: p, text: ['Watched', code(p), stars(input.rating)].filter(Boolean).join(' '), state: 'saving' }
        row?.onsent(input)
      },
      onsaved: async () => {
        row?.onsaved()
        if (!logged) return
        logged = { ...logged, state: 'saved' }
        await wait(Math.max(0, at + LOG_HOLD - Date.now()))
        if (p.kind === 'movie') passOver(p.key)
        // The show's next episode is on its way with the queue (lib/show-queue.svelte.js).
        else for (let i = 0; i < 40 && shows.mark(p.show); i++) await wait(100)
        logged = null
      },
      onfailed: (err) => { row?.onfailed(err); logged = null },
    })
  }
</script>

{#if pick}
  <section class="lead" aria-label="Tonight">
    {#key src}{#if src}<img class={{ poster: !art }} {src} alt="" in:fade={{ duration: duration('slow') }} out:fade={{ duration: duration('slow') }} />{/if}{/key}
    <div class="shade" aria-hidden="true"></div>
    <div class="copy">
      {#key `${pick.key} ${code(pick)}`}
        <div class="words" in:rollIn out:rollOut>
          <p class="why">{pick.reason}</p>
          <h1><a href={link}>{pick.title}</a></h1>
          <p class="facts num" aria-live="polite">{#if logged}<Mark name="check" on live size={18} />{logged.text}{:else}{facts}{/if}</p>
        </div>
      {/key}
      <div class="acts">
        <button class="btn-primary" type="button" disabled={!!logged} aria-label="Log {pick.title} {code(pick)}" onclick={log}>Log</button>
        {#if chosen.more}<button class="btn-secondary" type="button" disabled={!!logged} onclick={() => passOver(pick.key)}>Something else</button>{/if}
      </div>
    </div>
  </section>
{/if}

<style>
  .lead { position: relative; display: flex; align-items: flex-end; min-height: clamp(320px, 33vw, 460px); margin: 6px var(--gutter) 0; border-radius: var(--radius-hero); background: var(--bg-surface); overflow: hidden; isolation: isolate; }
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 22%; z-index: -2; }
  img.poster { filter: blur(26px) saturate(120%); transform: scale(1.12); }
  /* Solid enough under the text for 4.5:1 on any artwork. */
  .shade { position: absolute; inset: 0; z-index: -1; background: linear-gradient(0deg, color-mix(in srgb, var(--bg-canvas) 88%, transparent) 0, color-mix(in srgb, var(--bg-canvas) 58%, transparent) 190px, transparent 78%), linear-gradient(90deg, color-mix(in srgb, var(--bg-canvas) 78%, transparent) 0, color-mix(in srgb, var(--bg-canvas) 62%, transparent) 420px, transparent min(860px, 82%)); }
  .copy { display: grid; gap: 16px; width: min(640px, 100%); padding: 32px; }
  .words { grid-area: 1 / 1; min-width: 0; }
  .acts { grid-row: 2; display: flex; flex-wrap: wrap; gap: 8px; }
  p { margin: 0; }
  .why { font: 700 12px/1.3 var(--font-sans); letter-spacing: 0.04em; text-transform: uppercase; }
  h1 { margin: 6px 0; font: 700 clamp(30px, 3.6vw, 46px)/1.08 var(--font-display); letter-spacing: -0.015em; text-wrap: balance; }
  h1 a { text-decoration: none; }
  h1 a:hover { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 5px; }
  .facts { display: flex; align-items: center; gap: 6px; min-height: 22px; font-size: 15.5px; font-weight: 500; }
  @media (max-width: 720px) {
    .lead { min-height: 400px; }
    .copy { padding: 20px; }
    .shade { background: linear-gradient(0deg, color-mix(in srgb, var(--bg-canvas) 94%, transparent) 0, color-mix(in srgb, var(--bg-canvas) 84%, transparent) 220px, transparent 88%); }
  }
</style>
