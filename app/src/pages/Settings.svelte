<!-- Settings (#/settings): your account, preferences that follow you to every device
     (/me/preferences), this device's theme, your password, and where you're signed in
     (/me/account sessions). -->
<script>
  import { fromAction } from 'svelte/attachments'
  import { api } from '../lib/api.js'
  import Roll from '../components/Roll.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { arrive, leave, settle, easeHeight } from '../lib/motion.js'
  import { session, signOut } from '../lib/session.svelte.js'
  import { scope, reference, setScope, hasOwnScope, providerName } from '../lib/scope.svelte.js'
  import { prefs, updatePrefs } from '../lib/prefs.svelte.js'
  import { theme, setTheme } from '../lib/theme.svelte.js'
  import { toast } from '../lib/toast.svelte.js'
  import { dayLabel, fromUTC, localDay, sinceDay } from '../lib/dates.js'
  import { currencyFor } from '../lib/money.js'
  import { SPOILERS, setSpoilerPref, spoilerPref } from '../lib/spoiler-prefs.svelte.js'
  import { saveSetup } from '../lib/setup.js'
  import { navigate } from '../lib/router.svelte.js'
  import Switch from '../components/Switch.svelte'
  import CinemaPlans from '../components/CinemaPlans.svelte'

  let { onconfirm } = $props()

  let account = $state(null)
  let error = $state('')
  let nonce = $state(0)
  $effect(() => {
    nonce
    const ctrl = new AbortController()
    api.account(ctrl.signal)
      .then((a) => { account = a; error = '' })
      .catch((err) => { if (err.name !== 'AbortError') error = err.message })
    return () => ctrl.abort()
  })

  // Personal export: downloads as a file named by the server.
  const EXPORTS = [
    ['json', 'JSON', 'One file with everything, for keeping or for scripts'],
    ['csv', 'CSV (zip)', 'One spreadsheet per section'],
    ['letterboxd', 'Letterboxd (zip)', 'Films only, ready for Letterboxd’s importer; notes stay out'],
  ]
  let exporting = $state('')
  async function exportAs(format) {
    exporting = format
    try {
      const name = await api.exportMine(format)
      toast(`Saved ${name}.`)
    } catch (err) {
      toast(`Couldn’t export: ${err.message}`, 'error')
    } finally {
      exporting = ''
    }
  }

  // Preferences form: a draft of the saved values, with this device's scope as the fallback.
  const CURRENCIES = ['USD', 'GBP', 'EUR', 'INR', 'CAD', 'AUD', 'JPY', 'KRW', 'BRL', 'MXN', 'CHF', 'SEK', 'SGD', 'AED']
  let draft = $state(null)
  let saving = $state(false)
  // The button says so for 2 s.
  let savedNow = $state(false)
  let savedTimer
  let prefsError = $state('')
  $effect(() => {
    if (prefs.loaded && !draft) draft = fromPrefs(prefs.values)
  })
  function fromPrefs(v) {
    const country = v.country ?? scope.country
    return {
      country, provider: v.provider ?? scope.provider,
      currency: v.currency ?? '', screen_unit: v.screen_unit ?? 'm', stale_days: v.stale_days ?? 30,
      countries: [...(v.countries ?? [])],
    }
  }
  // Country order: a title page charts its Top 10 run in the first of these it charted in.
  const countryLabel = (cc) => reference.countries.find((c) => c.code === cc)?.name ?? cc
  const moveCountry = (i, by) => {
    const list = [...draft.countries]
    const [c] = list.splice(i, 1)
    list.splice(i + by, 0, c)
    draft.countries = list
  }
  const addCountry = (cc) => { if (cc && !draft.countries.includes(cc) && draft.countries.length < 20) draft.countries = [...draft.countries, cc] }
  const providersFor = (cc) => reference.providers.filter((p) => p.countries.includes(cc))
  const dirty = $derived(!!draft && JSON.stringify(draft) !== JSON.stringify(fromPrefs(prefs.values)))
  $effect(() => {
    // A service has to chart in the chosen country.
    if (!draft || !reference.loaded) return
    const list = providersFor(draft.country)
    if (list.length && !list.some((p) => p.slug === draft.provider)) draft.provider = list[0].slug
  })

  async function save(e) {
    e.preventDefault()
    prefsError = ''
    const days = Number(draft.stale_days)
    if (!Number.isInteger(days) || days < 7 || days > 365) { prefsError = 'Pick between 7 and 365 days.'; return }
    const cur = draft.currency.trim().toUpperCase()
    if (cur && !/^[A-Z]{3}$/.test(cur)) { prefsError = 'A currency is a 3-letter code, e.g. USD.'; return }
    saving = true
    try {
      const v = await updatePrefs({
        // Only what this form edits: the rest (the services you pay for) stays as stored.
        country: draft.country, provider: draft.provider, currency: cur || null,
        screen_unit: draft.screen_unit, stale_days: days, countries: draft.countries,
      })
      draft = fromPrefs(v)
      // Saving the default also switches the current view to it. It stays an account
      // preference: only a browser that already picked its own scope stores it locally.
      setScope({ country: v.country, provider: v.provider }, { own: hasOwnScope() })
      savedNow = true
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => (savedNow = false), 2000)
    } catch (err) {
      prefsError = sentence(err.message)
    } finally {
      saving = false
    }
  }

  function setupAgain() {
    saveSetup(session.user.username, { step: 'where', picked: [], again: true })
    navigate('/setup')
  }

  // Password
  let pw = $state({ current: '', next: '', again: '' })
  let pwBusy = $state(false)
  let pwError = $state('')
  async function changePassword(e) {
    e.preventDefault()
    pwError = ''
    if (pw.next.length < 10) { pwError = 'The new password needs at least 10 characters.'; return }
    if (pw.next !== pw.again) { pwError = 'The new passwords don’t match.'; return }
    pwBusy = true
    try {
      const r = await api.changePassword(pw.current, pw.next)
      pw = { current: '', next: '', again: '' }
      const n = r.other_sessions_ended ?? 0
      toast(n ? `Password changed. Signed out ${n} other ${n === 1 ? 'session' : 'sessions'}.` : 'Password changed.')
      nonce++
    } catch (err) {
      pwError = sentence(err.message)
    } finally {
      pwBusy = false
    }
  }

  // Sessions
  const motion = listMotion(() => (account?.sessions ?? []).map((s) => s.id))
  const others = $derived((account?.sessions ?? []).filter((s) => !s.current))
  async function endSession(s) {
    try {
      await api.endSession(s.id)
      toast(`Signed out ${device(s).name}.`)
      nonce++
    } catch (err) {
      toast(err.message, 'error')
    }
  }
  function endOthers() {
    onconfirm({
      title: 'Sign out everywhere else?',
      body: `This signs out ${others.length} other ${others.length === 1 ? 'session' : 'sessions'}, including other apps signed in to your account. You stay signed in here.`,
      confirm: 'Sign out others',
      run: async () => {
        const r = await api.endOtherSessions()
        toast(`Signed out ${r.ended} ${r.ended === 1 ? 'session' : 'sessions'}.`)
        nonce++
      },
    })
  }

  /** A session's label: the name the device gave at sign-in (device_name), else "Chrome on macOS"
      from its user agent; apps that aren't browsers show their own name. The icon follows the agent. */
  function device(s) {
    const d = agent(s.user_agent ?? '')
    const named = s.device_name?.trim()
    return named ? { ...d, name: named } : d
  }
  function agent(ua) {
    if (!ua) return { name: 'Unknown device', kind: 'other' }
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
      : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) && /Version\//.test(ua) ? 'Safari' : ''
    if (browser) return { name: os ? `${browser} on ${os}` : browser, kind: /iPhone|Android/.test(ua) ? 'phone' : 'computer' }
    return { name: ua.split(/[\s/(]/)[0] || 'Unknown device', kind: 'app' }
  }
  const longDate = (ts) => (fromUTC(ts) ? dayLabel(localDay(fromUTC(ts))) : '')
  /** Server messages are lower-case fragments; show them as sentences. */
  const sentence = (m) => (m ? m[0].toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? '' : '.') : m)
  const THEMES = [['dark', 'Dark'], ['light', 'Light'], ['system', 'Match system']]
</script>

<div class="page">
  <h1>Settings</h1>
  {#if error}<p class="alert" role="alert">Couldn’t load your account: {error}</p>{/if}

  <section class="panel pad acct" aria-labelledby="s-account">
    <h2 id="s-account" class="sr">Account</h2>
    <span class="avatar" aria-hidden="true">{session.user.username.slice(0, 1).toUpperCase()}</span>
    <div class="who">
      <b>{session.user.username}</b>
      <span class="hint">
        {session.user.role === 'admin' ? 'Administrator' : 'Member'}{#if account?.user?.created_at}{' · '}joined {longDate(account.user.created_at)}{/if}
      </span>
    </div>
    <div class="acts">
      {#if session.user.role === 'admin'}<a class="btn-secondary sm" href="/admin/">Admin console</a>{/if}
      <button type="button" class="btn-secondary sm" onclick={signOut}>Sign out</button>
    </div>
  </section>

  <section class="panel pad" aria-labelledby="s-prefs">
    <div class="sh"><h2 id="s-prefs">Preferences</h2><span class="hint">Saved to your account, so they follow you to every device</span></div>
    {#if !draft}
      <div class="skeleton" style="height:180px" aria-busy="true" aria-label="Loading"></div>
    {:else}
      <form class="grid" onsubmit={save}>
        <div class="row">
          <div class="lab"><b>Default charts</b><span class="hint">What a new device opens on. Saving also switches this one.</span></div>
          <div class="ctl two">
            <label><span class="sr">Country</span>
              <select bind:value={draft.country}>{#each reference.countries as c (c.code)}<option value={c.code}>{c.name}</option>{/each}</select>
            </label>
            <label><span class="sr">Service</span>
              <select bind:value={draft.provider}>{#each providersFor(draft.country) as p (p.slug)}<option value={p.slug}>{providerName(p.slug)}</option>{/each}</select>
            </label>
          </div>
        </div>
        <div class="row">
          <div class="lab"><b>Country order</b><span class="hint">A title page shows its Top 10 run in the first of these countries it charted in. Empty uses the chart country you’re browsing.</span></div>
          <div class="ctl">
            <ol class="corder">
              {#each draft.countries as cc, i (cc)}
                <li>
                  <span class="num pos">{i + 1}</span><span class="cname">{countryLabel(cc)}</span>
                  <button type="button" class="mini" aria-label="Move {countryLabel(cc)} up" disabled={i === 0} onclick={() => moveCountry(i, -1)}>↑</button>
                  <button type="button" class="mini" aria-label="Move {countryLabel(cc)} down" disabled={i === draft.countries.length - 1} onclick={() => moveCountry(i, 1)}>↓</button>
                  <button type="button" class="mini" aria-label="Remove {countryLabel(cc)}" onclick={() => (draft.countries = draft.countries.filter((x) => x !== cc))}>×</button>
                </li>
              {/each}
            </ol>
            <label><span class="sr">Add a country</span>
              <select value="" onchange={(e) => { addCountry(e.currentTarget.value); e.currentTarget.value = '' }}>
                <option value="">Add a country…</option>
                {#each reference.countries.filter((c) => !draft.countries.includes(c.code)) as c (c.code)}<option value={c.code}>{c.name}</option>{/each}
              </select>
            </label>
          </div>
        </div>
        <div class="row">
          <div class="lab"><b>Currency</b><span class="hint">Prefilled for tickets and rentals. Empty uses the last one you entered.</span></div>
          <div class="ctl">
            <label><span class="sr">Currency</span>
              <input class="cc" bind:value={draft.currency} list="pref-currencies" maxlength="3" placeholder={currencyFor(draft.country)} />
            </label>
            <datalist id="pref-currencies">{#each CURRENCIES as c}<option value={c}></option>{/each}</datalist>
          </div>
        </div>
        <div class="row">
          <div class="lab"><b>Screen sizes</b><span class="hint">The unit you measure screens in.</span></div>
          <div class="ctl">
            <div class="seg" role="group" aria-label="Screen size unit">
              <button type="button" aria-pressed={draft.screen_unit === 'm'} onclick={() => (draft.screen_unit = 'm')}>Metres</button>
              <button type="button" aria-pressed={draft.screen_unit === 'ft'} onclick={() => (draft.screen_unit = 'ft')}>Feet</button>
            </div>
          </div>
        </div>
        <div class="row">
          <div class="lab"><b>“Haven’t watched in a while”</b><span class="hint">How long a show can sit untouched before it moves out of Continue watching, and how long a new series or season stays in New episodes.</span></div>
          <div class="ctl">
            <label class="days"><input type="number" min="7" max="365" bind:value={draft.stale_days} aria-label="Days" /> days</label>
          </div>
        </div>
        <div class="foot">
          {#if prefsError}<p class="err" role="alert">{prefsError}</p>{/if}
          {#if prefs.updatedAt && !dirty}<span class="hint">Saved {sinceDay(prefs.updatedAt)}</span>{/if}
          <button type="button" class="btn-secondary sm" disabled={!dirty || saving} onclick={() => (draft = fromPrefs(prefs.values))}>Reset</button>
          <button type="submit" class="btn-primary sm" disabled={!dirty || saving}><Roll text={saving ? 'Saving…' : savedNow && !dirty ? 'Saved' : 'Save'} back={!saving && !savedNow} /></button>
          <span class="sr" role="status">{savedNow ? 'Preferences saved.' : ''}</span>
        </div>
      </form>
    {/if}
  </section>

  <CinemaPlans {onconfirm} />

  <section class="panel pad" aria-labelledby="s-spoil">
    <div class="sh"><h2 id="s-spoil">Spoilers</h2><span class="hint">For episodes you haven’t watched. Saved to your account, for the phone too.</span></div>
    {#each SPOILERS as [key, label, hint], i (key)}
      <div class={['row sw', { first: !i }]}>
        <div class="lab"><b id="sp-{key}">{label}</b><span class="hint" id="sph-{key}">{hint}</span></div>
        <Switch checked={spoilerPref(key)} disabled={!prefs.loaded} onchange={(on) => setSpoilerPref(key, on)} labelledby="sp-{key}" describedby="sph-{key}" />
      </div>
    {/each}
  </section>

  <section class="panel pad" aria-labelledby="s-data">
    <div class="sh"><h2 id="s-data">Your data</h2><span class="hint">Yours to bring in and take out</span></div>
    <div class="row first">
      <div class="lab"><b>Import your history</b><span class="hint">Bring watches, watchlists and shows in from TV Time or Suite. You review the matches first, and anything you’ve already logged is skipped.</span></div>
      <div class="ctl"><a class="btn-secondary sm" href="#/import">Import…</a></div>
    </div>
    <div class="row">
      <div class="lab">
        <b id="s-export">Export everything</b>
        <span class="hint">Every watch with its notes, tags, cinema and tickets; your watchlist, ratings and statuses; tags, cinema plans and discs. Only your own data.</span>
      </div>
      <div class="ctl exports" role="group" aria-labelledby="s-export">
        {#each EXPORTS as [format, label, hint] (format)}
          <button type="button" class="btn-secondary sm" onclick={() => exportAs(format)} disabled={!!exporting} aria-describedby="x-{format}">{exporting === format ? 'Preparing…' : label}</button>
          <span class="hint" id="x-{format}">{hint}</span>
        {/each}
      </div>
    </div>
  </section>

  <section class="panel pad" aria-labelledby="s-setup">
    <div class="row first">
      <div class="lab"><h2 id="s-setup">Setup</h2><span class="hint">Where you watch, a few titles, how far you are. What you’ve logged stays.</span></div>
      <div class="ctl"><button type="button" class="btn-secondary sm" onclick={setupAgain}>Run setup again</button></div>
    </div>
  </section>

  <section class="panel pad" aria-labelledby="s-look">
    <div class="sh"><h2 id="s-look">Appearance</h2><span class="hint">This device only</span></div>
    <div class="row">
      <div class="lab"><b>Theme</b><span class="hint">{theme.mode === 'system' ? `Following your system: ${theme.effective} right now.` : 'Dark is the default; artwork reads best on it.'}</span></div>
      <div class="ctl">
        <div class="seg" role="group" aria-label="Theme">
          {#each THEMES as [v, l]}<button type="button" aria-pressed={theme.mode === v} onclick={() => setTheme(v)}>{l}</button>{/each}
        </div>
      </div>
    </div>
  </section>

  <section class="panel pad" aria-labelledby="s-pw">
    <div class="sh"><h2 id="s-pw">Password</h2><span class="hint">Changing it signs you out everywhere else</span></div>
    <form class="pw" onsubmit={changePassword}>
      <input type="text" autocomplete="username" value={session.user.username} hidden readonly />
      <label>Current password<input type="password" autocomplete="current-password" bind:value={pw.current} required /></label>
      <label>New password<input type="password" autocomplete="new-password" bind:value={pw.next} required minlength="10" aria-describedby="pw-rule" /></label>
      <label>New password again<input type="password" autocomplete="new-password" bind:value={pw.again} required /></label>
      <p class="hint" id="pw-rule">At least 10 characters. A phrase of a few words is easier to remember than symbols.</p>
      <div class="foot">
        {#if pwError}<p class="err" role="alert">{pwError}</p>{/if}
        <button type="submit" class="btn-primary sm" disabled={pwBusy || !pw.current || !pw.next}>{pwBusy ? 'Changing…' : 'Change password'}</button>
      </div>
    </form>
  </section>

  <section class="panel pad" aria-labelledby="s-sessions">
    <div class="sh">
      <h2 id="s-sessions">Where you’re signed in</h2>
      {#if account}<span class="hint"><RollCounts text={`${account.sessions.length} active ${account.sessions.length === 1 ? 'session' : 'sessions'}`} /></span>{/if}
      {#if others.length}<button type="button" class="quiet sm" onclick={endOthers}>Sign out everywhere else</button>{/if}
    </div>
    {#if !account}
      <div class="skeleton" style="height:120px" aria-busy="true" aria-label="Loading"></div>
    {:else}
      <ul class="sessions" {@attach fromAction(easeHeight, () => motion.size)}>
        {#each account.sessions as s (s.id)}
          {const d = $derived(device(s))}
          <li class={{ current: s.current }} in:arrive={motion.play} out:leave={motion.play} animate:settle={motion.play}>
            <span class="dev" aria-hidden="true">{d.kind === 'phone' ? '▯' : d.kind === 'app' ? '◇' : '▭'}</span>
            <div class="sbody">
              <b>{d.name}{#if s.current}{' '}<span class="pill here">This device</span>{/if}</b>
              <span class="hint">
                {s.current ? 'Active now' : `Last active ${sinceDay(s.last_seen_at)}`}{' · '}signed in {longDate(s.created_at)}{#if s.ip}{' · '}{s.ip}{/if}
              </span>
            </div>
            {#if s.current}
              <button type="button" class="btn-secondary sm" onclick={signOut}>Sign out</button>
            {:else}
              <button type="button" class="btn-secondary sm" data-act="end" onclick={() => endSession(s)}>Sign out</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .page { display: grid; gap: 16px; max-width: 860px; padding: 20px var(--gutter) 48px; }
  h1 { margin: 0 0 4px; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .sh { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; margin-bottom: 6px; }
  .sh .quiet { margin-left: auto; }
  .hint { color: var(--text-muted); font-size: 13px; }
  .sm { height: 34px; padding: 0 14px; font-size: 13.5px; }

  .acct { grid-template-columns: auto 1fr auto; align-items: center; gap: 16px; }
  .avatar { display: grid; place-items: center; width: 56px; height: 56px; border-radius: 50%; background: var(--accent-yours); color: #1a0d05; font: 700 24px/1 var(--font-display); }
  .who { display: grid; gap: 2px; }
  .who b { font: 700 22px/1.2 var(--font-display); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }

  .grid { display: grid; gap: 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 320px); gap: 8px 24px; align-items: center; padding: 14px 0; border-top: 1px solid var(--border-subtle); }
  .grid .row:first-child { border-top: 0; padding-top: 4px; }
  .row.first { border-top: 0; padding: 0; }
  .row.sw { grid-template-columns: minmax(0, 1fr) auto !important; }
  .row.sw.first { padding-bottom: 14px; }
  .lab { display: grid; gap: 3px; }
  .lab b { font-size: 15px; }
  .ctl { display: grid; gap: 8px; justify-items: start; }
  .ctl.two { grid-template-columns: 1fr 1fr; justify-items: stretch; }
  .ctl.two label { display: grid; }
  .ctl.two select { width: 100%; }
  .days { display: inline-flex; align-items: center; gap: 8px; color: var(--text-muted); font-size: 14px; }
  .days input { width: 90px; }
  input, select { min-width: 0; padding: 9px 12px; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--bg-canvas); color: var(--text-primary); font: 400 15px/1.3 var(--font-sans); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 0; }
  .cc { width: 110px; text-transform: uppercase; }
  .seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--bg-elevated); }
  .seg button { height: 30px; padding: 0 14px; border: 0; border-radius: 7px; background: none; color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
  .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
  .err { flex: 1 1 100%; margin: 0; color: var(--delta-down); font-size: 13.5px; }

  .exports { grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px 12px; justify-items: stretch; }
  .exports .btn-secondary { justify-self: start; white-space: nowrap; }

  .pw { display: grid; gap: 12px; max-width: 420px; }
  .pw label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; color: var(--text-muted); }
  .pw .foot { border-top: 0; padding-top: 0; justify-content: flex-start; }
  .pw .hint { margin: 0; }

  .sessions { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
  .sessions li { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 8px; border-radius: 10px; }
  .sessions li:hover { background: var(--bg-elevated); }
  .dev { color: var(--text-muted); font-size: 20px; text-align: center; }
  .sbody { display: grid; gap: 2px; min-width: 0; }
  .sbody b { font-size: 15px; }
  .sbody .hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .here { margin-left: 4px; background: color-mix(in srgb, var(--accent-yours) 18%, transparent); color: var(--accent-yours); }
  .quiet { border: 0; border-radius: 17px; background: none; color: var(--text-muted); font: 600 13.5px/1 var(--font-sans); cursor: pointer; }
  .quiet:hover { background: var(--bg-elevated); color: var(--delta-down); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

  @media (max-width: 640px) {
    .row { grid-template-columns: 1fr; }
    .acct { grid-template-columns: auto 1fr; }
    .acts { grid-column: 1 / -1; justify-content: flex-start; }
    .ctl.two { grid-template-columns: 1fr; }
  }
  .corder { display: grid; gap: 4px; margin: 0 0 8px; padding: 0; list-style: none; }
  .corder li { display: grid; grid-template-columns: 22px 1fr auto auto auto; align-items: center; gap: 6px; padding: 4px 4px 4px 10px; border-radius: 10px; background: var(--bg-elevated); }
  .corder .pos { color: var(--accent-yours); font-weight: 700; }
  .corder .cname { font-weight: 600; }
  .mini { width: 30px; height: 30px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); font: 700 15px/1 var(--font-sans); cursor: pointer; }
  .mini:hover:not(:disabled) { background: var(--bg-surface); }
  .mini:disabled { opacity: 0.3; cursor: default; }
</style>
