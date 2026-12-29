<!-- People (#/discover?tab=people&role=actor|director|…&range=30|90|365&where=service|country|world
     &cat=movie|tv_show): people ranked by the Top 10 points of their titles (/analytics/people; each
     title's points go in full to everyone credited in the role, actors when billed in its top 10),
     for the service in the pickers at the top of Discover, every service in the country, or every
     chart metareel stores. Each name opens the person's page. This used to be the admin console's
     People tab. -->
<script>
  import EmptyPage from '../../components/EmptyPage.svelte'
  import { api } from '../../lib/api.js'
  import { Held } from '../../lib/held.svelte.js'
  import { route, setQuery } from '../../lib/router.svelte.js'
  import { inCountry, providerName } from '../../lib/scope.svelte.js'
  import { addDays, dayLabel } from '../../lib/dates.js'
  import { tmdbKind } from '../../lib/charts.js'
  import { currentDay } from '../../lib/today.svelte.js'

  let { country, provider } = $props()

  const ROLES = [['actor', 'Actors'], ['director', 'Directors'], ['writer', 'Writers'], ['creator', 'Creators'], ['composer', 'Composers'], ['cinematographer', 'Cinematographers']]
  const role = $derived(ROLES.some(([r]) => r === route.query.role) ? route.query.role : 'actor')
  const range = $derived([30, 365].includes(+route.query.range) ? +route.query.range : 90)
  const where = $derived(['country', 'world'].includes(route.query.where) ? route.query.where : 'service')
  const cat = $derived(['movie', 'tv_show'].includes(route.query.cat) ? route.query.cat : '')

  // The people on screen and what they were ranked by.
  const held = new Held()
  const data = $derived(held.value?.data ?? null)
  const at = $derived(held.value?.at ?? { country, provider, where, role })
  $effect(() => {
    const today = currentDay()
    const params = { role, kind: cat || undefined, from: addDays(today, -(range - 1)), to: today, limit: 100,
      country: where === 'world' ? undefined : country, provider: where === 'service' ? provider : undefined }
    const from = { country, provider, where, role }
    return held.load(`pub:analytics:people:${JSON.stringify(params)}`, (signal) => api.analytics('people', params, signal), (data) => ({ data, at: from }))
  })

  let shown = $state(25)
  $effect(() => { held.key; shown = 25 })
  const people = $derived(data?.people ?? [])
  const top = $derived(people[0]?.points || 1)
  const roleLabel = $derived(ROLES.find(([r]) => r === at.role)[1].toLowerCase())
  const scopeLabel = $derived(at.where === 'service' ? `${providerName(at.provider)} in ${inCountry(at.country)}` : at.where === 'country' ? `every service in ${inCountry(at.country)}` : 'every chart metareel tracks')
  const pick = (patch) => setQuery(patch, { replace: true })
</script>

<div class="d-filters">
  <div class="d-seg" role="group" aria-label="Role">
    {#each ROLES as [r, l] (r)}<button aria-pressed={role === r} onclick={() => pick({ role: r === 'actor' ? '' : r })}>{l}</button>{/each}
  </div>
  <div class="d-seg" role="group" aria-label="Range">
    {#each [[30, '30 days'], [90, '90 days'], [365, 'A year']] as [v, l] (v)}<button aria-pressed={range === v} onclick={() => pick({ range: v === 90 ? '' : v })}>{l}</button>{/each}
  </div>
  <div class="d-seg" role="group" aria-label="Charts">
    <button aria-pressed={where === 'service'} onclick={() => pick({ where: '' })}>{providerName(provider)}</button>
    <button aria-pressed={where === 'country'} onclick={() => pick({ where: 'country' })}>Every service</button>
    <button aria-pressed={where === 'world'} onclick={() => pick({ where: 'world' })}>Everywhere</button>
  </div>
  <div class="d-seg" role="group" aria-label="Kind">
    <button aria-pressed={cat === ''} onclick={() => pick({ cat: '' })}>All</button>
    <button aria-pressed={cat === 'movie'} onclick={() => pick({ cat: 'movie' })}>Films</button>
    <button aria-pressed={cat === 'tv_show'} onclick={() => pick({ cat: 'tv_show' })}>Shows</button>
  </div>
</div>

{#if held.error}
  <p class="alert" role="alert">Couldn’t load the people: {held.error}</p>
{:else if !data}
  <div class="skeleton" style="height:420px"></div>
{:else}
<div class={['d-held held', { dim: held.dim }]} aria-busy={held.busy}>
{#if !people.length}
  <EmptyPage heading="No {roleLabel} yet" text="No title charting on {scopeLabel} has credits for them." action={cat || range !== 365 || where !== 'world' ? { label: 'Show every chart this year', onclick: () => pick({ cat: '', range: 365, where: 'world' }) } : null} />
{:else}
  <p class="d-note">{scopeLabel} · {dayLabel(data.from)} – {dayLabel(data.to)} · {data.total} {roleLabel} · each title’s points count in full for everyone credited</p>
  <ol class="board">
    {#each people.slice(0, shown) as p, i (p.person_id)}
      <li>
        <span class={['pos num', { one: i === 0 }]}>{i + 1}</span>
        <a class="face" href="#/person/{p.person_id}" tabindex="-1" aria-hidden="true">
          {#if p.profile_path}<img src="https://image.tmdb.org/t/p/w92{p.profile_path}" alt="" width="42" height="42" loading="lazy" />{:else}<span>{p.name.slice(0, 1)}</span>{/if}
        </a>
        <div class="txt">
          <a class="name" href="#/person/{p.person_id}">{p.name}</a>
          <span class="sub">{p.titles} {p.titles === 1 ? 'title' : 'titles'} · best No. {p.best_rank}{#if p.top_titles.length}{' · '}{#each p.top_titles.slice(0, 3) as t, j (t.kind + t.tmdb_id)}{j ? ', ' : ''}<a href="#/title/{tmdbKind(t.kind)}/{t.tmdb_id}">{t.title}</a>{/each}{/if}</span>
          <span class="bar" aria-hidden="true"><i style:width="{(p.points / top) * 100}%"></i></span>
        </div>
        <b class="pts num">{p.points}<span class="hint"> pts</span></b>
      </li>
    {/each}
  </ol>
  {#if people.length > shown}
    <button class="btn-secondary d-more" onclick={() => (shown += 25)}>Show more <span class="hint">{people.length - shown} left</span></button>
  {/if}
  <p class="d-source">FlixPatrol Top 10 charts stored by metareel, credits from TMDB.</p>
{/if}
</div>
{/if}

<style>
  .board { display: grid; margin: 0; padding: 0; list-style: none; }
  .board li { display: grid; grid-template-columns: 34px auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 9px 4px; box-shadow: inset 0 -1px 0 var(--border-subtle); }
  .pos { font: 700 20px/1 var(--font-display); text-align: right; color: var(--text-muted); }
  .pos.one { color: var(--delta-up); }
  .face { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; overflow: hidden; background: var(--bg-elevated); color: var(--text-muted); font: 700 16px/1 var(--font-display); text-decoration: none; }
  .face img { width: 100%; height: 100%; object-fit: cover; }
  .txt { display: grid; gap: 4px; min-width: 0; }
  .name { font: 700 16px/1.25 var(--font-display); color: inherit; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name:hover, .sub a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .sub { color: var(--text-muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub a { color: inherit; text-decoration: none; }
  .bar { height: 5px; border-radius: 3px; background: var(--bg-elevated); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--accent-yours); border-radius: 3px; }
  .pts { font-size: 17px; white-space: nowrap; }
  .pts .hint { font-weight: 400; }
</style>
