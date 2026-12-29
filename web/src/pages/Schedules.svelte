<script>
  import { fromAction } from 'svelte/attachments'
  import PageHeader from '../components/PageHeader.svelte'
  import { arrive, leave, settle, easeHeight } from '../lib/motion.js'
  import { listMotion } from '../lib/list.svelte.js'
  import JobIcon from '../components/JobIcon.svelte'
  import Roll from '../components/Roll.svelte'
  import { define } from '../lib/glossary.js'
  import { listSchedules, getSchedule, updateSchedule, runScheduleNow, getStats, listTaskTypes } from '../lib/api.js'
  import { href } from '../lib/router.svelte.js'
  import { relativeTime, dateTime, dateTimeUTC, utcTimeToLocal } from '../lib/format.js'
  import { providerLabel } from '../lib/constants.js'
  import { toast } from '../lib/toast.svelte.js'
  import Icon from '../components/Icon.svelte'
  import RunStatus from '../components/RunStatus.svelte'
  import ScheduleModal from '../components/ScheduleModal.svelte'
  import BackfillModal from '../components/BackfillModal.svelte'

  let schedules = $state([])
  let health = $state({})
  let loading = $state(false)
  let error = $state('')
  let editing = $state(null) // schedule object, or {} for a new one
  let backfilling = $state(null)
  let busy = $state({})
  let running = $state({}) // schedules whose Run was pressed
  let taskTypes = $state([])
  let ready = $state(false)
  const motion = listMotion(() => schedules.map((s) => s.id), () => String(ready))
  let soon
  $effect(() => () => clearTimeout(soon))
  const typeLabel = (t) => taskTypes.find((x) => x.type === t)?.label ?? t

  async function load() {
    loading = true
    try {
      const list = await listSchedules()
      const [details, stats, types] = await Promise.all([
        Promise.all(list.map((s) => getSchedule(s.id))), getStats().catch(() => null), listTaskTypes().catch(() => []),
      ])
      schedules = details
      ready = true
      taskTypes = types
      health = Object.fromEntries((stats?.schedule_health ?? []).map((h) => [h.schedule_id, h]))
      error = ''
    } catch (e) {
      error = e.message
    } finally {
      loading = false
    }
  }

  $effect(() => { load() })

  function payload(s, patch = {}) {
    return {
      name: s.name, enabled: s.enabled, utc_runtimes: s.utc_runtimes, max_retries: s.max_retries,
      request_delay_seconds: s.request_delay_seconds, respect_robots: s.respect_robots, user_agent: s.user_agent,
      backfill_days: s.backfill_days, recheck_hours: s.recheck_hours, ...patch,
    }
  }

  async function toggle(s) {
    busy = { ...busy, [s.id]: true }
    try {
      const updated = await updateSchedule(s.id, payload(s, { enabled: !s.enabled }))
      schedules = schedules.map((x) => (x.id === s.id ? { ...x, ...updated } : x))
      toast.success(`"${s.name}" ${updated.enabled ? 'enabled' : 'disabled'}`)
      load()
    } catch (e) {
      toast.error(e.message)
    } finally {
      busy = { ...busy, [s.id]: false }
    }
  }

  async function runNow(s) {
    running = { ...running, [s.id]: true }
    try {
      await runScheduleNow(s.id)
      toast.success(`"${s.name}" queued`)
      // The run is written a moment after its job is queued.
      clearTimeout(soon)
      soon = setTimeout(load, 1500)
    } catch (e) {
      toast.error(e.message)
    } finally {
      running = { ...running, [s.id]: false }
    }
  }
</script>

<div class="page">
  <PageHeader
    title="Schedules"
    desc="When each job runs and what it covers. Times are UTC."
    info={define('Schedule')}
  >
    {#snippet actions()}
      <button class="btn" onclick={load} disabled={loading}><Icon name="refresh" />Refresh</button>
      <button class="btn btn-primary" onclick={() => (editing = {})}><Icon name="plus" />New schedule</button>
    {/snippet}
  </PageHeader>

  {#if error}<div class="alert alert-error"><Icon name="alert" />{error}</div>{/if}

  <div class="card">
    <div class="table-wrap" {@attach fromAction(easeHeight, () => motion.size)}>
      <table class="table">
        <thead>
          <tr><th>Enabled</th><th>Schedule</th><th>Runs at</th><th>Next run</th><th>Last run</th><th></th></tr>
        </thead>
        <tbody>
          {#each schedules as s (s.id)}
            {const h = $derived(health[s.id])}
            <tr animate:settle={motion.play} in:arrive={motion.play} out:leave={motion.play}>
              <td>
                <button class={['switch', { on: s.enabled }]} role="switch" aria-checked={s.enabled} aria-label="Enabled" disabled={busy[s.id]} onclick={() => toggle(s)}></button>
              </td>
              <td>
                <div class="cell-title"><Roll settle text={s.name} /></div>
                <div class="muted small">{typeLabel(s.task_type)}{#if s.task_type === 'flixpatrol.top10.scrape'} · fills {s.backfill_days} day(s) of gaps · re-checks for {s.recheck_hours}h{/if}</div>
                <div class="row" style="flex-wrap:wrap;gap:4px;margin-top:4px">
                  {#each s.flixpatrol_targets ?? [] as t (t.country_code + t.provider_slug)}
                    <span class="chip">{t.country_code} · {providerLabel(t.provider_slug)}</span>
                  {/each}
                </div>
              </td>
              <td class="nowrap">
                {#each s.utc_runtimes as rt (rt)}
                  <div><span class="mono">{rt}</span> <span class="muted small">({utcTimeToLocal(rt)} local)</span></div>
                {/each}
              </td>
              <td class="nowrap" title={h?.next_run_at ? `${dateTime(h.next_run_at)} · ${dateTimeUTC(h.next_run_at)}` : ''}>
                {s.enabled && h?.next_run_at ? relativeTime(h.next_run_at) : '—'}
              </td>
              <td class="nowrap">
                {#if h?.last_run}
                  <a href={href('/runs', { open: h.last_run.id })} class="row" style="color:inherit">
                    <RunStatus status={h.last_run.status} /><span class="muted small">{relativeTime(h.last_run.started_at)}</span>
                  </a>
                {:else}<span class="muted">Never</span>{/if}
              </td>
              <td class="right nowrap">
                <button class="btn btn-sm" onclick={() => runNow(s)} disabled={!s.enabled || busy[s.id] || running[s.id]} aria-busy={!!running[s.id]} title={s.enabled ? 'Run now' : 'Enable to run'}><JobIcon busy={running[s.id]} name="play" size={12} />Run</button>
                {#if s.task_type === 'flixpatrol.top10.scrape'}
                  <button class="btn btn-sm" onclick={() => (backfilling = s)} title="Backfill: scrape past dates" aria-label="Backfill {s.name}"><Icon name="calendar" size={12} /></button>
                {/if}
                <a class="btn btn-sm" href={href('/runs', { schedule: s.id })} title="Runs" aria-label="Runs of {s.name}"><Icon name="list" size={12} /></a>
                <button class="btn btn-sm" onclick={() => (editing = s)}><Icon name="edit" size={12} />Edit</button>
              </td>
            </tr>
          {:else}
            <tr><td colspan="6"><div class="empty">{#if loading}Loading…{:else}<div class="empty-title">No schedules</div>Create one to start scraping charts.{/if}</div></td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
</div>

{#if editing}
  <ScheduleModal schedule={editing.id ? editing : null} {taskTypes} onclose={() => (editing = null)} onsaved={() => { editing = null; load() }} />
{/if}
{#if backfilling}
  <BackfillModal schedule={backfilling} onclose={() => (backfilling = null)} />
{/if}
