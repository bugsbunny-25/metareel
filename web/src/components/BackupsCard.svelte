<script>
  import { fromAction } from 'svelte/attachments'
  // Backup archives in BACKUP_DIR: make one now (the backup.create job) and
  // download them to keep a copy off the server. Restore is CLI-only.
  import { listBackups, runJob } from '../lib/api.js'
  import { relativeTime, dateTime } from '../lib/format.js'
  import { toast } from '../lib/toast.svelte.js'
  import { href } from '../lib/router.svelte.js'
  import Icon from './Icon.svelte'
  import InfoTip from './InfoTip.svelte'
  import { arrive, leave, settle, easeHeight } from '../lib/motion.js'
  import { listMotion } from '../lib/list.svelte.js'
  import JobIcon from './JobIcon.svelte'

  let items = $state([])
  let dir = $state('')
  let error = $state('')
  let loading = $state(true)
  let starting = $state(false)
  let waiting = $state(false) // a backup was started: refresh until it shows up
  // 403: listing and downloading need a signed-in admin, even when the
  // console is open without a sign-in (archives hold password hashes).
  let locked = $state(false)
  const motion = listMotion(() => items.map((b) => b.name), () => String(loading))

  // True when the list loaded.
  async function load() {
    try {
      const r = await listBackups()
      items = r.items
      dir = r.dir
      error = ''
      locked = false
      return true
    } catch (e) {
      locked = e.status === 403
      error = locked ? '' : e.message
      return false
    } finally {
      loading = false
    }
  }
  $effect(() => { load() })

  // After "Back up now", look again every 5 s for up to 5 minutes. The
  // newest archive before it started is captured in backup(): read here, the
  // list each poll replaces would restart this effect and its count.
  let newestBefore = null
  $effect(() => {
    if (!waiting) return
    let tries = 0
    let failures = 0
    const t = setInterval(async () => {
      tries++
      const ok = await load()
      failures = ok ? 0 : failures + 1
      if (ok && items[0]?.name !== newestBefore) {
        waiting = false
        toast.success(`Backup written: ${items[0].name}`)
      } else if (locked || failures >= 3 || tries >= 60) {
        // Locked (the list needs an admin sign-in) or the list keeps failing:
        // stop waiting; the error, if any, is shown.
        waiting = false
      }
    }, 5000)
    return () => clearInterval(t)
  })

  async function backup() {
    starting = true
    try {
      newestBefore = items[0]?.name
      await runJob('backup.create')
      toast.success(locked ? 'Backup started; it is written to BACKUP_DIR' : 'Backup started; it shows up here when it is written')
      waiting = !locked
    } catch (e) {
      toast.error(e.status === 409 ? 'A backup is already running' : e.message)
    } finally {
      starting = false
    }
  }

  function size(n) {
    if (n < 1024) return `${n} B`
    const units = ['KB', 'MB', 'GB', 'TB']
    let v = n / 1024
    let i = 0
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
    return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`
  }
</script>

<div class="card">
  <div class="card-header">
    <div class="card-title">Backups <InfoTip text="Each archive holds a consistent copy of the database (taken while the server keeps running) and every disc picture in MEDIA_DIR. Data a job downloads again (IMDb dataset ratings, job log lines, poster colours) is left out. The newest BACKUP_KEEP archives are kept." /></div>
    <div class="row">
      <a class="btn" href={href('/runs', { type: 'backup.create' })}><Icon name="list" size={14} />Backup runs</a>
      <button class="btn btn-primary" onclick={backup} disabled={starting || waiting} aria-busy={starting || waiting}><JobIcon busy={starting || waiting} name="database" size={14} />{waiting ? 'Backing up…' : 'Back up now'}</button>
    </div>
  </div>
  {#if error}<div class="card-body"><div class="alert alert-error"><Icon name="alert" />{error}</div></div>{/if}
  {#if locked}
    <div class="card-body"><div class="alert alert-warning"><Icon name="lock" />
      <div>Listing and downloading backups needs an admin sign-in, because archives hold password and API-key hashes and webhook secrets.
      This console is open without one (<span class="mono">AUTH_REQUIRE_ADMIN_LOGIN=false</span>): turn admin sign-in on and sign in, or copy the archives from <span class="mono">BACKUP_DIR</span> on the server. Back up now still works.</div>
    </div></div>
  {:else}
  <div class="table-wrap" {@attach fromAction(easeHeight, () => motion.size)}>
    <table class="table">
      <thead><tr><th>Archive</th><th>Made</th><th class="right">Size</th><th></th></tr></thead>
      <tbody>
        {#if loading}
          <tr><td colspan="4"><div class="muted small">Loading…</div></td></tr>
        {:else}
          {#each items as b (b.name)}
            <tr animate:settle={motion.play} in:arrive={motion.play} out:leave={motion.play}>
              <td class="mono small">{b.name}</td>
              <td class="nowrap" title={dateTime(b.created_at)}>{relativeTime(b.created_at)}</td>
              <td class="right">{size(b.bytes)}</td>
              <td class="right"><a class="btn btn-sm" href={`/api/v1/admin/backups/${encodeURIComponent(b.name)}`} download={b.name}><Icon name="download" size={12} />Download</a></td>
            </tr>
          {:else}
            <tr><td colspan="4"><div class="empty"><div class="empty-title">No backups yet</div>Back up now, or add a <span class="mono">backup.create</span> schedule under <a href={href('/schedules')}>Schedules</a>.</div></td></tr>
          {/each}
        {/if}
      </tbody>
    </table>
  </div>
  {/if}
  <div class="card-body small muted">
    Archives are written to <span class="mono">{dir || 'BACKUP_DIR'}</span>, next to the data: download them to keep a copy elsewhere.
    To restore, stop the server and run <span class="mono">metareel restore &lt;archive&gt;</span>; the current data is moved aside, not deleted.
  </div>
</div>
