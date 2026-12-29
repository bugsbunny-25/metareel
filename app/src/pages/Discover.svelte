<!-- Discover (#/discover?tab=top10|leaderboard|netflix|new|calendar|gems|elsewhere|people|trends|patterns|services), for
     the country (and, where a tab is per service, the service) picked beside the heading. The rotation
     response is loaded here and shared by the tabs that use it (Episode calendar, Hidden gems,
     Popular elsewhere: its services group offers into the service you'd pay for; Which services
     to pay for: the advice itself); the other tabs don't fetch it. The tabs sit in four groups (lib/discover-pages.js); a group
     opens on the page you last used in it. Each tab keeps its own filters in the query; switching tabs clears them. -->
<script>
  import Top10 from './discover/Top10.svelte'
  import Gems from './discover/Gems.svelte'
  import Elsewhere from './discover/Elsewhere.svelte'
  import Services from './discover/Services.svelte'
  import Releases from './discover/Releases.svelte'
  import Calendar from './discover/Calendar.svelte'
  import Leaderboards from './discover/Leaderboards.svelte'
  import NetflixTop10 from './discover/NetflixTop10.svelte'
  import Trends from './discover/Trends.svelte'
  import Patterns from './discover/Patterns.svelte'
  import People from './discover/People.svelte'
  import ScopePicker from '../components/ScopePicker.svelte'
  import Tabs from '../components/Tabs.svelte'
  import '../discover.css'
  import { api } from '../lib/api.js'
  import { GROUPS, groupOf, pageOf } from '../lib/discover-pages.js'
  import { Held } from '../lib/held.svelte.js'
  import { HeldPage } from '../lib/hold-page.svelte.js'
  import { remembered } from '../lib/remember.svelte.js'
  import { scope, inCountry, providerName } from '../lib/scope.svelte.js'
  import { prefs } from '../lib/prefs.svelte.js'
  import { route, setQuery } from '../lib/router.svelte.js'
  import { familyMap } from '../lib/services.js'

  let { onlog } = $props()

  const tab = $derived(pageOf(route.query.tab))
  const group = $derived(groupOf(tab))
  // The page last used in each group.
  const last = Object.fromEntries(GROUPS.map((g) => [g.id, remembered(`discover.${g.id}`, g.pages[0][0], g.pages.map(([id]) => id))]))
  $effect(() => { last[group.id].value = tab })
  let body = $state(null)
  const page = new HeldPage(() => tab, () => body)
  // Every tab's own query keys, cleared on a tab switch.
  const TAB_KEYS = ['slots', 'days', 'kind', 'rating', 'seen', 'service', 'when', 'only', 'period', 'where', 'cat', 'nf', 'week', 'range', 'svc', 'role', 'date']
  const SUBS = {
    top10: () => `The ${providerName(scope.provider)} Top 10 in ${inCountry(scope.country)}, day by day.`,
    new: () => `What ${providerName(scope.provider)} added in ${inCountry(scope.country)} lately, and what it has announced.`,
    calendar: () => `New episodes of the shows streaming in ${inCountry(scope.country)}, day by day.`,
    leaderboard: () => 'The titles that held the Top 10 longest and highest.',
    netflix: () => 'Netflix’s own weekly Top 10, with views, and its all-time most popular.',
    trends: () => `What the charts in ${inCountry(scope.country)} say about genres, staying power and originals.`,
    patterns: () => `How titles behave on the charts: ratings, release schedules, theatrical windows and how hits travel.`,
    people: () => 'The actors, directors and writers whose titles earned the most Top 10 points.',
  }
  const sub = $derived(SUBS[tab]?.() ?? `What’s worth watching in ${inCountry(scope.country)} that the charts don’t show you.`)
  function choose(t) {
    setQuery({ tab: t === 'top10' ? '' : t, ...Object.fromEntries(TAB_KEYS.map((k) => [k, ''])) })
  }
  const slots = $derived([1, 2, 3, 4].includes(+route.query.slots) ? +route.query.slots : 2)
  const days = $derived([30, 60, 90].includes(+route.query.days) ? +route.query.days : 30)

  const ROTATION_TABS = new Set(['calendar', 'gems', 'elsewhere', 'services'])
  const needsRotation = $derived(ROTATION_TABS.has(tab))
  // The rotation on screen and what it was for. Going back to one of its tabs doesn't fetch it again.
  const advice = new Held()
  const rotation = $derived(advice.value?.rotation ?? null)
  $effect(() => {
    if (!needsRotation) return
    const cc = scope.country, n = days
    const subscribed = (prefs.values.services ?? []).join(',')
    const params = { slots, days, subscribed: subscribed || undefined }
    return advice.load(`pub:rotation:${JSON.stringify([cc, params])}`, (signal) => api.rotation(cc, params, signal), (rotation) => ({ rotation, country: cc, days: n }), { once: true })
  })
  const families = $derived(familyMap(rotation?.services))
</script>

<div class="page">
  <header class="head">
    <div class="title">
      <div>
        <h1>Discover</h1>
        <p class="sub">{sub}</p>
      </div>
      <ScopePicker label="Discover" />
    </div>
    <Tabs label="Discover" items={GROUPS.map((g) => [g.id, g.label])} value={group.id} onpick={(id) => id !== group.id && choose(last[id].value)} controls="discover-page" />
    {#if group.pages.length > 1}
      <Tabs look="pills" label={group.label} items={group.pages} value={tab} onpick={choose} controls="discover-page" />
    {/if}
  </header>

  {#if page.held}<div class={['ghost held', { dim: page.dim }]} inert aria-hidden="true" {@attach page.ghost}></div>{/if}
  <div class="body" id="discover-page" role="tabpanel" aria-label={group.pages.find(([id]) => id === tab)[1]} hidden={page.held} bind:this={body}>
  {#if tab === 'top10'}
    <Top10 {onlog} />
  {:else if tab === 'new'}
    <Releases country={scope.country} provider={scope.provider} />
  {:else if tab === 'calendar'}
    <Calendar country={scope.country} {families} />
  {:else if tab === 'gems'}
    <Gems country={scope.country} {families} {onlog} />
  {:else if tab === 'elsewhere'}
    <Elsewhere country={scope.country} {families} />
  {:else if tab === 'leaderboard'}
    <Leaderboards country={scope.country} provider={scope.provider} />
  {:else if tab === 'people'}
    <People country={scope.country} provider={scope.provider} />
  {:else if tab === 'patterns'}
    <Patterns country={scope.country} provider={scope.provider} />
  {:else if tab === 'netflix'}
    <NetflixTop10 country={scope.country} />
  {:else if tab === 'trends'}
    <Trends country={scope.country} provider={scope.provider} />
  {:else}
    <Services {advice} {slots} {days} />
  {/if}
  </div>
</div>

<style>
  .page { display: grid; gap: 20px; padding: 20px var(--gutter) 48px; }
  .head { display: grid; gap: 14px; }
  .title { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px 20px; }
  h1 { margin: 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .sub { margin: 4px 0 0; color: var(--text-muted); font-size: 15px; }
  .body { display: grid; gap: 20px; min-width: 0; }
  .body[hidden] { display: none; }
</style>
