<script>
  import { flip } from 'svelte/animate'
  import PageHeader from '../components/PageHeader.svelte'
  import { define } from '../lib/glossary.js'
  import { listRuns, listSchedules, listTaskTypes, getStats } from '../lib/api.js'
  import { RUN_SERIES, shortDay, runRows } from '../lib/charts.js'
  import ColumnChart from '../components/ColumnChart.svelte'
  import Legend from '../components/Legend.svelte'
  import { route, setQuery, intParam } from '../lib/router.svelte.js'
  import { relativeTime, dateTime, dateTimeUTC, duration, shortError } from '../lib/format.js'
  import { flipOpts, pageDirection, rowEnter } from '../lib/motion.js'
  import { createPollTracker, changedClass } from '../lib/poll-diff.js'
  import Icon from '../components/Icon.svelte'
  import Pagination from '../components/Pagination.svelte'
  import RunStatus from '../components/RunStatus.svelte'
  import RunDrawer from './RunDrawer.svelte'
  import Delayed from '../components/Delayed.svelte'
  import Updated from '../components/Updated.svelte'
  import RefreshError from '../components/RefreshError.svelte'

  const status = $derived(route.query.status ?? '')
  const schedule = $derived(route.query.schedule ?? '')
  const taskType = $derived(route.query.type ?? '')
  const page = $derived(intParam(route.query.page, 1))
  const size = $derived(intParam(route.query.size, 50))
  const openId = $derived(route.query.open ? Number(route.query.open) : null)

  let schedules = $state([])
  let taskTypes = $state([])
  let data = $state({ items: [], total: 0 })
  let loading = $state(false)
  let error = $state('')
  let loadedAt = $state(null) // when the list on screen arrived
  let loadedKey = $state('') // the filter/page that loadedAt belongs to
  let autoRefresh = $state(true)
  let tick = $state(0)
  let changed = $state({})
  let hasLoaded = $state(false)
  let pageDir = $state(0)
  let prevPage = 1
  const queryKey = $derived(JSON.stringify({ status, schedule, taskType, size, page }))
  const runKey = (r) => r.id
  const runFp = (r) => `${r.status}|${r.targets_succeeded ?? ''}|${r.targets_skipped ?? ''}|${r.targets_failed ?? ''}|${r.retry_count}|${r.finished_at ?? ''}|${r.error_message ?? ''}`
  const pollTracker = createPollTracker({ onChange: (m) => (changed = m) })
  $effect(() => () => pollTracker.destroy())

  $effect(() => {
    listSchedules().then((s) => (schedules = s)).catch(() => {})
    listTaskTypes().then((t) => (taskTypes = t)).catch(() => {})
  })

  $effect(() => {
    const params = { status, schedule_id: schedule, task_type: taskType, limit: size, offset: (page - 1) * size }
    const key = queryKey
    pageDir = pageDirection(prevPage, page)
    prevPage = page
    tick
    loading = true
    let cancelled = false
    listRuns(params)
      .then((d) => {
        if (!cancelled) {
          pollTracker.update(key, d.items, runKey, runFp)
          data = d
          error = ''
          loadedAt = new Date()
          loadedKey = key
          queueMicrotask(() => (hasLoaded = true))
        }
      })
      .catch((e) => { if (!cancelled) error = e.message })
      .finally(() => { if (!cancelled) loading = false })
    return () => { cancelled = true }
  })

  // Daily outcomes for the chart; refreshed with the list.
  let daily = $state([])
  $effect(() => {
    tick
    getStats().then((st) => (daily = st.runs.daily ?? [])).catch(() => {})
  })

  $effect(() => {
    if (!autoRefresh) return
    const t = setInterval(() => tick++, 10000)
    return () => clearInterval(t)
  })

  const typeLabel = (t) => taskTypes.find((x) => x.type === t)?.label ?? t
  const scheduleName = (id, type) => (id == null ? `Ad hoc · ${typeLabel(type)}` : schedules.find((s) => s.id === id)?.name ?? `Schedule #${id}`)
  const set = (patch) => setQuery({ ...patch, page: '' })
</script>

<div class="page">
  <PageHeader
    title="Job runs"
    desc="Every job attempt with its outcome and logs. Click a run to see what happened."
    info={`${define('Job run')} ${define('Partial run')}`}
  >
    {#snippet actions()}
      <Updated at={loadedAt} />
      <label class="checkbox small"><input type="checkbox" bind:checked={autoRefresh} />Auto-refresh</label>
      <button class="btn" onclick={() => tick++} disabled={loading}><Icon name="refresh" />Refresh</button>
    {/snippet}
  </PageHeader>

  {#if daily.length}
    <div class="card" style="margin-bottom:16px">
      <div class="card-header plain">
        <div>
          <div class="card-title">Runs per day</div>
          <div class="card-sub">All jobs, last 14 days (UTC)</div>
        </div>
        <Legend series={RUN_SERIES} />
      </div>
      <div class="card-body" style="padding-top:8px">
        <ColumnChart data={runRows(daily)} series={RUN_SERIES} height={130} formatLabel={shortDay} labelEvery={2} ariaLabel="Job runs per day by outcome, last 14 days" />
      </div>
    </div>
  {/if}

  <div class="toolbar">
    <div class="segmented" role="group" aria-label="Status">
      {#each [['', 'All'], ['started', 'Running'], ['succeeded', 'Succeeded'], ['partial', 'Partial'], ['failed', 'Failed']] as [value, label] (value)}
        <button class:active={status === value} onclick={() => set({ status: value })}>{label}</button>
      {/each}
    </div>
    <select class="select" value={schedule} onchange={(e) => set({ schedule: e.currentTarget.value })} aria-label="Schedule">
      <option value="">All schedules</option>
      {#each schedules as s (s.id)}<option value={String(s.id)}>{s.name}</option>{/each}
    </select>
    <select class="select" value={taskType} onchange={(e) => set({ type: e.currentTarget.value })} aria-label="Job type">
      <option value="">All jobs</option>
      {#each taskTypes as t (t.type)}<option value={t.type}>{t.label}</option>{/each}
    </select>
    <span class="spacer"></span>
    {#if loading}<Delayed><span class="spinner" aria-label="Loading"></span></Delayed>{/if}
  </div>

  <!-- Refreshed every 10 s: a failed refresh keeps the last list and says how old it is
       (only when the failure is for the same filters/page that are already shown). -->
  {#if error}<RefreshError what="the job runs" {error} had={loadedAt !== null && loadedKey === queryKey} at={loadedAt} onretry={() => tick++} busy={loading} style="margin-bottom:16px" />{/if}

  <div class="card">
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr><th>Run</th><th>Schedule</th><th>Status</th><th>Charts</th><th>Attempt</th><th>Started</th><th class="right">Duration</th><th>Error</th></tr>
        </thead>
        <tbody>
          {#each data.items as r (r.id)}
            <tr
              class="clickable {changedClass(changed, r.id)}"
              class:selected={openId === r.id}
              animate:flip={flipOpts(data.items.length)}
              in:rowEnter={{ count: data.items.length, dir: pageDir, animate: hasLoaded }}
              onclick={() => setQuery({ open: r.id })}
            >
              <td class="mono">#{r.id}</td>
              <td class="nowrap">{scheduleName(r.schedule_id, r.task_type)}</td>
              <td><RunStatus status={r.status} /></td>
              <td class="nowrap small">
                {#if r.targets_total}
                  <span title="saved / skipped (stored or not published yet) / failed">{r.targets_succeeded} saved{#if r.targets_skipped} · {r.targets_skipped} skipped{/if}{#if r.targets_failed} · <span style="color:var(--danger)">{r.targets_failed} failed</span>{/if}</span>
                {:else}<span class="muted">—</span>{/if}
              </td>
              <td class="nowrap muted">{r.retry_count + 1} / {r.max_retry + 1}</td>
              <td class="nowrap" title="{dateTime(r.started_at)} · {dateTimeUTC(r.started_at)}">{relativeTime(r.started_at)}</td>
              <td class="right nowrap mono">{r.error_message?.startsWith('interrupted') ? '—' : duration(r.started_at, r.finished_at)}</td>
              <td class="small" style="color:var(--danger);max-width:420px">{shortError(r.error_message, 110)}</td>
            </tr>
          {:else}
            <tr><td colspan="8">
              <div class="empty">{#if loading}<Delayed>Loading…</Delayed>{:else}<div class="empty-title">No runs</div>Nothing matches these filters yet.{/if}</div>
            </td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    <Pagination {page} {size} total={data.total} onchange={(p, s) => setQuery({ page: p === 1 ? '' : p, size: s === 50 ? '' : s })} />
  </div>
</div>

{#if openId}
  <RunDrawer id={openId} {scheduleName} onclose={() => setQuery({ open: '' })} onchange={() => tick++} />
{/if}
