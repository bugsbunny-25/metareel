<!-- Where a title streams in a country: one logo per service, the ones you pay for first. A service
     that has it several ways (plans, channels) says "3 ways" and opens them. -->
<script>
  import { fade } from 'svelte/transition'
  import ProviderLogo from './ProviderLogo.svelte'
  import { dayLabel } from '../lib/dates.js'
  import { duration } from '../lib/motion.js'
  import { prefs } from '../lib/prefs.svelte.js'
  import { scope, countryName } from '../lib/scope.svelte.js'
  import { mergeServices } from '../lib/services.js'

  /** availability: the overview's. history: availability events. known: metareel has looked it up. */
  let { availability = null, history = null, known = true, failed = false } = $props()

  // The chart country, or any country in your order (Settings), picked here.
  const options = $derived([...new Set([scope.country, ...(prefs.values.countries ?? [])])])
  let picked = $state(null)
  const where = $derived(picked && options.includes(picked) ? picked : scope.country)
  const services = $derived(mergeServices(availability?.countries?.[where]?.flatrate ?? [], { paid: prefs.values.services }))
  let open = $state(null) // the service whose ways show
  const ways = $derived(services.find((s) => s.name === open && s.ways.length > 1) ?? null)
  const left = $derived((history?.events ?? []).filter((e) => e.country === where && e.event === 'removed' && e.monetization === 'flatrate').at(-1) ?? null)

  // Warm the logos of the other countries in your order, so a switch doesn't wait on images.
  $effect(() => {
    for (const c of options) for (const p of availability?.countries?.[c]?.flatrate ?? []) if (p.logo_path) new Image().src = `https://image.tmdb.org/t/p/w92${p.logo_path}`
  })
</script>

<section class="panel pad" aria-labelledby="wh-h">
  <div class="wh">
    <h2 id="wh-h">Where to watch</h2>
    {#if options.length > 1}
      <div class="seg" role="group" aria-label="Country">
        {#each options as c (c)}<button type="button" aria-pressed={c === where} title={countryName(c)} onclick={() => { picked = c; open = null }}>{c}</button>{/each}
      </div>
    {:else}<span class="hint">{countryName(where)}</span>{/if}
  </div>
  <!-- A country's services fade in on a switch rather than jumping in. -->
  {#key where}
    <div class="body" in:fade={{ duration: duration('base') }}>
      {#if !known}<p class="note">metareel hasn’t looked up where this streams yet.</p>
      {:else if failed}<p class="note">Availability didn’t load.</p>
      {:else if services.length}
        <ul class="services">
          {#each services as s (s.name)}
            <li>
              <ProviderLogo name={s.name} logo={s.logo} link={s.link} size={44} />
              <span class="svc">{s.name}</span>
              {#if s.ways.length > 1}<button type="button" class={['ways', { mine: s.mine }]} aria-expanded={open === s.name} aria-label="{s.name}: {s.ways.length} ways to watch" onclick={() => (open = open === s.name ? null : s.name)}>{s.ways.length} ways <span class="car" aria-hidden="true">▾</span></button>
              {:else}<span class={['how', { mine: s.mine }]}>{s.mine ? 'Yours' : 'Subscription'}</span>{/if}
            </li>
          {/each}
        </ul>
        {#if ways}
          <ul class="list" aria-label="Ways to watch on {ways.name}">
            {#each ways.ways as w (w.name)}<li>{#if w.link}<a href={w.link} target="_blank" rel="noreferrer">{w.name}</a>{:else}{w.name}{/if}{#if w.mine}<span class="how mine">Yours</span>{/if}</li>{/each}
          </ul>
        {/if}
      {:else if left}<p class="left">Left {left.provider_name} on {dayLabel(left.observed_at.slice(0, 10))}. Not on a subscription service here now.</p>
      {:else}<p class="note">Not on a subscription service in {countryName(where)} right now.</p>{/if}
    </div>
  {/key}
  <p class="source">{availability?.attribution ?? 'Watch provider data by JustWatch, via TMDB'}</p>
</section>

<style>
  .wh { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px 12px; }
  .seg { display: inline-flex; flex-wrap: wrap; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 28px; padding: 0 11px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .body { display: grid; gap: 12px; }
  .services { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 14px 8px; margin: 6px 0 0; padding: 0; list-style: none; }
  .services li { display: grid; justify-items: center; align-content: start; gap: 5px; min-width: 0; text-align: center; }
  .svc { font-size: 13px; font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; }
  .how, .ways { color: var(--text-muted); font: 500 12.5px/1.2 var(--font-sans); }
  .ways { padding: 4px 6px; margin: -4px 0; border: 0; border-radius: 8px; background: none; cursor: pointer; }
  .ways:hover { background: var(--bg-elevated); color: var(--text-primary); }
  .mine { color: var(--accent-yours); }
  .car { display: inline-block; font-size: 10px; transition: transform var(--dur-fast) var(--ease-out); }
  .ways[aria-expanded='true'] .car { transform: rotate(180deg); }
  .list { display: grid; margin: 0; padding: 6px 12px; border-radius: 12px; background: var(--bg-elevated); list-style: none; }
  .list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 34px; }
  .note, .left, .source { margin: 0; }
  .note { color: var(--text-muted); font: italic 400 15px/22px var(--font-display); }
  .left { color: var(--delta-down); font-weight: 600; }
  .source { color: var(--text-muted); font-size: 12px; }
</style>
