<script>
  import { fromAction } from 'svelte/attachments'
  import { listTitles } from '../lib/api.js'
  import { route, setQuery, intParam } from '../lib/router.svelte.js'
  import { relativeTime, dateOnly, dateTime, links, downloadCSV } from '../lib/format.js'
  import { arrive, leave, settle, easeHeight, chipTransition } from '../lib/motion.js'
  import { PagedList, listMotion } from '../lib/list.svelte.js'
  import Icon from '../components/Icon.svelte'
  import Delayed from '../components/Delayed.svelte'
  import Roll from '../components/Roll.svelte'
  import Pagination from '../components/Pagination.svelte'
  import SortTh from '../components/SortTh.svelte'
  import KindBadge from '../components/KindBadge.svelte'
  import IdCell from '../components/IdCell.svelte'
  import TitleDrawer from './TitleDrawer.svelte'

  // UI sort ("field" / "-field") → server sort names.
  const SERVER_SORT = {
    name: 'name_asc', '-name': 'name_desc',
    updated: 'updated_asc', '-updated': 'updated_desc',
    last_ranked: 'last_ranked_asc', '-last_ranked': 'last_ranked_desc',
    rankings: 'rankings_asc', '-rankings': 'rankings_desc',
    id: 'id_asc', '-id': '',
  }

  const MATCH_BADGE = { matched: 'badge-success', manual: 'badge-accent', unmatched: 'badge-warning', pending: '' }

  const q = $derived(route.query.q ?? '')
  const kind = $derived(route.query.kind ?? '')
  const missing = $derived(route.query.missing ?? '')
  const matchStatus = $derived(route.query.match ?? '')
  const sort = $derived(route.query.sort ?? '-id')
  const page = $derived(intParam(route.query.page, 1))
  const size = $derived(intParam(route.query.size, 50))
  const openId = $derived(route.query.open ? Number(route.query.open) : null)

  const list = new PagedList()
  const data = $derived(list.data)
  const loading = $derived(list.loading)
  const error = $derived(list.error)
  // Rows move only when they came or went by themselves, never for a filter, sort or page.
  const motion = listMotion(() => data.items.map((t) => t.id), () => list.key)
  let searchInput = $state()

  $effect(() => {
    const params = { q, kind, missing, match_status: matchStatus, sort: SERVER_SORT[sort] ?? '', limit: size, offset: (page - 1) * size }
    return list.load(JSON.stringify(params), () => listTitles(params))
  })

  let debounce
  function onSearch(e) {
    const value = e.currentTarget.value
    clearTimeout(debounce)
    debounce = setTimeout(() => setQuery({ q: value.trim(), page: '' }, { replace: true }), 300)
  }

  const set = (patch) => setQuery({ ...patch, page: '' })
  const activeFilters = $derived(
    [q && ['q', `Search: ${q}`], kind && ['kind', kind === 'movie' ? 'Movies' : 'TV'], missing && ['missing', `Missing ${missing.toUpperCase()}`], matchStatus && ['match', `Match: ${matchStatus}`]].filter(Boolean)
  )

  function onkeydown(e) {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault()
      searchInput?.focus()
    }
  }

  function exportCSV() {
    downloadCSV('titles.csv', [
      { key: 'id', label: 'id' }, { key: 'slug', label: 'slug' }, { key: 'name', label: 'name' }, { key: 'kind', label: 'kind' },
      { key: 'tmdb_id', label: 'tmdb_id' }, { key: 'imdb_id', label: 'imdb_id' }, { key: 'rt_url', label: 'rt_slug' },
      { key: 'rankings_count', label: 'rankings' }, { key: 'last_ranked_on', label: 'last_ranked_on' }, { key: 'updated_at', label: 'updated_at' },
    ], data.items)
  }

  function onSaved(updated) {
    list.data.items = data.items.map((t) => (t.id === updated.id ? { ...t, ...updated } : t))
  }
</script>

<svelte:window {onkeydown} />

<div>
  <div class="subhead">
    <p class="tab-hint">Every title FlixPatrol charts have shown and the IDs it maps to. A title without a TMDB ID gets no ratings, genres or release dates; click a row to review or fix it.</p>
    <div class="page-actions">
      <button class="btn" onclick={exportCSV} disabled={!data.items.length}><Icon name="download" />Export page</button>
    </div>
  </div>

  <div class="toolbar">
    <div class="search">
      <span class="icon"><Icon name="search" size={14} /></span>
      <input bind:this={searchInput} class="input" type="search" placeholder="Search name or slug  ( / )" value={q} oninput={onSearch} />
    </div>
    <div class="segmented" role="group" aria-label="Kind">
      <button class={{ active: kind === '' }} onclick={() => set({ kind: '' })}>All</button>
      <button class={{ active: kind === 'movie' }} onclick={() => set({ kind: 'movie' })}>Movies</button>
      <button class={{ active: kind === 'tv_show' }} onclick={() => set({ kind: 'tv_show' })}>TV</button>
    </div>
    <select class="select" value={missing} onchange={(e) => set({ missing: e.currentTarget.value })} aria-label="Mapping filter">
      <option value="">Any mapping</option>
      <option value="tmdb">Missing TMDB ID</option>
      <option value="imdb">Missing IMDb ID</option>
      <option value="rt">Missing Rotten Tomatoes</option>
    </select>
    <select class="select" value={matchStatus} onchange={(e) => set({ match: e.currentTarget.value, sort: e.currentTarget.value === 'unmatched' && sort === '-id' ? '-rankings' : sort })} aria-label="Match status">
      <option value="">Any match status</option>
      <option value="unmatched">Unmatched (review queue)</option>
      <option value="pending">Pending (not tried yet)</option>
      <option value="matched">Matched automatically</option>
      <option value="manual">Fixed by hand</option>
    </select>
    <span class="spacer"></span>
    {#if loading}<Delayed><span class="spinner" aria-label="Loading"></span></Delayed>{/if}
  </div>

  {#if activeFilters.length}
    <div class="filter-chips">
      {#each activeFilters as [key, label] (key)}
        <span class="chip" transition:chipTransition>{label}<button onclick={() => set({ [key]: '' })} aria-label="Remove filter"><Icon name="x" size={11} /></button></span>
      {/each}
      <button class="btn btn-ghost btn-sm" onclick={() => set({ q: '', kind: '', missing: '', match: '' })}>Clear all</button>
    </div>
  {/if}

  {#if error}<div class="alert alert-error"><Icon name="alert" />{error}</div>{/if}

  <div class="card">
    <div class={['table-wrap held', { stale: list.stale }]} {@attach fromAction(easeHeight, () => motion.size)}>
      <table class="table">
        <thead>
          <tr>
            <SortTh label="Title" field="name" {sort} onsort={(s) => set({ sort: s })} />
            <th>Kind</th>
            <th>Match</th>
            <th>TMDB</th>
            <th>IMDb</th>
            <th>Rotten Tomatoes</th>
            <SortTh label="Charted" field="rankings" firstDir="desc" align="right" title="Number of chart positions" {sort} onsort={(s) => set({ sort: s })} />
            <SortTh label="Last charted" field="last_ranked" firstDir="desc" {sort} onsort={(s) => set({ sort: s })} />
            <SortTh label="Updated" field="updated" firstDir="desc" {sort} onsort={(s) => set({ sort: s })} />
          </tr>
        </thead>
        <tbody>
          {#each data.items as t (t.id)}
            <tr
              class={['clickable', { selected: openId === t.id }]}
              animate:settle={motion.play}
              in:arrive={motion.play}
              out:leave={motion.play}
              onclick={() => setQuery({ open: t.id })}
            >
              <td>
                <div class="cell-title">{t.name}</div>
                <div class="cell-sub mono">{t.slug}</div>
              </td>
              <td><Roll settle text={t.kind}><KindBadge kind={t.kind} /></Roll></td>
              <td class="nowrap" title={t.next_match_at ? `Next attempt ${dateTime(t.next_match_at)}` : (t.match_source ?? '')}>
                <Roll settle text={t.match_status}><span class="badge {MATCH_BADGE[t.match_status] ?? ''}">{t.match_status}</span></Roll>
                {#if t.match_status === 'unmatched'}<span class="muted small"> ×{t.match_attempts}</span>{/if}
              </td>
              <td><IdCell value={t.tmdb_id} url={links.tmdb(t.kind, t.tmdb_id)} /></td>
              <td><IdCell value={t.imdb_id} url={links.imdb(t.imdb_id)} /></td>
              <td><IdCell value={t.rt_url} url={links.rt(t.rt_url)} /></td>
              <td class="right">{t.rankings_count ?? 0}</td>
              <td class="nowrap">{t.last_ranked_on ? dateOnly(t.last_ranked_on) : '—'}</td>
              <td class="nowrap muted" title={dateTime(t.updated_at)}>{relativeTime(t.updated_at)}</td>
            </tr>
          {:else}
            <tr><td colspan="9">
              <div class="empty">
                {#if loading}<Delayed>Loading…</Delayed>{:else}<div class="empty-title">No titles match</div>Try a different search or clear the filters.{/if}
              </div>
            </td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    <Pagination {page} {size} total={data.total} onchange={(p, s) => setQuery({ page: p === 1 ? '' : p, size: s === 50 ? '' : s })} />
  </div>
</div>

{#if openId}
  <TitleDrawer id={openId} onclose={() => setQuery({ open: '' })} onsaved={onSaved} />
{/if}
