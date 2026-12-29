<!-- Per-title menu: set the status, favourite, add to a list, log a watch, or clear the title's state.
     A disclosure (details/summary) holding real buttons: no custom focus trap needed, and
     Escape, picking an option or a tap outside closes it. On a phone it is a sheet along
     the bottom of the screen over a scrim. -->
<script>
  import Icon from './Icon.svelte'
  import { library, libKey } from '../lib/library.svelte.js'
  import { toast } from '../lib/toast.svelte.js'
  import { acted, statusLine } from '../lib/undo.js'
  import { bookmark } from '../lib/bookmark.js'
  import { pickLists } from '../lib/list-picker.svelte.js'
  import { duration, wait } from '../lib/motion.js'
  import { tick } from 'svelte'
  import { STATUSES } from '../lib/status.js'
  import { titleState } from '../lib/title-state.js'

  /** t: a library entry (tmdb_kind, tmdb_id, title, status, favorite, watch_count, poster_path); one
   *  you haven't touched needs only its ids, title and poster_path. */
  let { t, onlog, align = 'right', progress = null } = $props()

  let details = $state(null)
  let open = $state(false)
  const saving = $derived(library.pending.has(libKey(t.tmdb_kind, t.tmdb_id)))
  const yours = $derived(titleState(t.tmdb_kind, t, progress))
  // A watched title goes on the watchlist "to see again", from its own line below.
  const statuses = $derived(yours.watched ? STATUSES.filter(([v]) => v !== 'watchlist') : STATUSES)
  const shut = () => details?.removeAttribute('open')

  // A tap anywhere but the button or the menu closes it (on a phone, the scrim is "anywhere").
  $effect(() => {
    if (!open) return
    const away = (e) => {
      if (!details?.querySelector('summary')?.contains(e.target) && !details?.querySelector('.pop')?.contains(e.target)) shut()
    }
    // click, not pointerdown: closing hides the scrim, and hiding the target of a pointer
    // event while it is being dispatched has crashed Chromium's renderer.
    document.addEventListener('click', away, true)
    return () => document.removeEventListener('click', away, true)
  })

  // The status you just picked, while its dot slides over. The write waits for that, because the
  // change can take this title, and the menu with it, out of the list it is in.
  let picked = $state(null)
  async function pickStatus(status) {
    if (picked !== null) return
    const row = t
    const dot = () => details?.querySelector('.dot.on')
    const from = dot()?.getBoundingClientRect().top
    picked = status
    await tick()
    const el = dot()
    const ms = duration('base')
    if (el && ms && status !== row.status) {
      const dy = from === undefined ? 0 : from - el.getBoundingClientRect().top
      el.animate(from === undefined ? [{ opacity: 0, transform: 'scale(0.6)' }, {}] : [{ transform: `translateY(${dy}px)` }, {}], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
      await wait(ms)
    }
    const inside = details?.querySelector('.pop')?.contains(document.activeElement)
    shut()
    if (inside) details?.querySelector('summary')?.focus({ preventScroll: true })
    picked = null
    void setStatus(row, status)
  }
  async function setStatus({ tmdb_kind, tmdb_id, title, poster_path }, status) {
    const before = library.get(tmdb_kind, tmdb_id)
    try {
      await library.setState(tmdb_kind, tmdb_id, { status })
      const said = `${title}: ${STATUSES.find(([v]) => v === status)?.[1] ?? 'No status'}.`
      if ((status === 'watchlist') !== (before?.status === 'watchlist')) statusLine(said, tmdb_kind, tmdb_id, before, { title, poster_path })
      else {
        acted(tmdb_kind, tmdb_id)
        toast(said)
      }
    } catch (err) {
      toast(err.message, 'error', { actions: [{ label: 'Retry', run: () => setStatus({ tmdb_kind, tmdb_id, title, poster_path }, status) }] })
    }
  }
  function again() {
    shut()
    void bookmark(t.tmdb_kind, t.tmdb_id, t, { again: true })
  }
  async function favourite() {
    shut()
    const was = t.favorite // t updates as soon as the store does, so read it first
    try {
      const { title, poster_path } = t
      await library.setState(t.tmdb_kind, t.tmdb_id, { favorite: !was }, { title, poster_path })
      toast(was ? `Removed ${title} from favourites.` : `Added ${title} to favourites.`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }
  async function clear() {
    shut()
    const { title, watch_count } = t
    try {
      await library.clear(t.tmdb_kind, t.tmdb_id)
      acted(t.tmdb_kind, t.tmdb_id)
      toast(watch_count > 0 ? `Cleared ${title}'s status. Your watches are kept.` : `Removed ${title} from your library.`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }
  function lists() {
    shut()
    pickLists({ kind: t.tmdb_kind, id: t.tmdb_id, title: t.title, poster: t.poster_path })
  }
  function log() {
    shut()
    onlog({ kind: t.tmdb_kind, id: t.tmdb_id, name: t.title, poster: t.poster_path, season: 1 })
  }
  function onkeydown(e) {
    if (e.key === 'Escape' && details?.open) { e.preventDefault(); shut(); details.querySelector('summary')?.focus() }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<details class="menu" bind:this={details} {onkeydown} ontoggle={(e) => (open = e.currentTarget.open)}>
  <summary data-act="menu" class={{ 'pending-write': saving }} aria-busy={saving} aria-label="Options for {t.title}" title={saving ? 'Saving…' : 'Options'}><Icon name="more" size={16} /></summary>
  <div class="scrim" aria-hidden="true"></div>
  <div class={['pop', { left: align === 'left' }]}>
    <p class="sheet-title">{t.title}</p>
    <p class="h">Status</p>
    {#each statuses as [v, label]}
      {const on = $derived((picked ?? t.status) === v)}
      <button type="button" aria-pressed={on} onclick={() => pickStatus(v)}>
        <span class={['dot', { on }]} aria-hidden="true"></span>{label}
      </button>
    {/each}
    <hr />
    {#if yours.watched}
      <button type="button" onclick={again}><Icon name={yours.onWatchlist ? 'bookmark-fill' : 'bookmark'} size={14} />{yours.onWatchlist ? 'Remove from watchlist' : 'Add to watchlist to see again'}</button>
    {/if}
    <button type="button" onclick={favourite}><Icon name={t.favorite ? 'heart-fill' : 'heart'} size={14} />{t.favorite ? 'Remove from favourites' : 'Add to favourites'}</button>
    <button type="button" onclick={lists}><Icon name="list" size={14} />Add to a list…</button>
    <button type="button" onclick={log}><Icon name="plus" size={14} />Log a watch</button>
    {#if t.status || t.favorite}
      <button type="button" class="quiet" onclick={clear}>{t.watch_count > 0 ? 'Clear status' : 'Remove from library'}</button>
    {/if}
  </div>
</details>

<style>
  .menu { position: relative; }
  summary { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary:hover, .menu[open] summary { background: var(--accent-primary); color: var(--accent-on); }
  summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .pop { position: absolute; right: 0; top: 38px; z-index: 20; display: grid; gap: 1px; min-width: 250px; padding: 8px; border-radius: 14px; background: var(--bg-surface); box-shadow: 0 18px 50px -12px rgb(0 0 0 / 0.55), 0 0 0 1px var(--border-subtle); }
  .pop.left { right: auto; left: 0; }
  /* Grows from the button (top right, or top left when aligned left); from the bottom as a sheet. */
  .menu[open] .pop { animation: menu-in var(--dur-fast) var(--ease-out); transform-origin: top right; }
  .menu[open] .pop.left { transform-origin: top left; }
  .scrim, .sheet-title { display: none; }
  /* Phones: a sheet along the bottom of the screen, so it never runs off either edge, over a
     scrim that a tap closes it from. Buttons get a finger-sized height. */
  @media (max-width: 600px) {
    .scrim { display: block; position: fixed; inset: 0; z-index: 59; background: rgb(0 0 0 / 0.5); }
    .pop, .pop.left { position: fixed; left: 12px; right: 12px; top: auto; bottom: max(12px, env(safe-area-inset-bottom)); z-index: 60; max-height: calc(100dvh - 24px); overflow-y: auto; }
    .menu[open] .pop, .menu[open] .pop.left { transform-origin: bottom center; }
    .sheet-title { display: block; margin: 4px 8px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 17px/1.25 var(--font-display); }
    button { min-height: 44px; }
  }
  .h { margin: 2px 8px 4px; color: var(--text-muted); font: 700 11px/1 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; }
  button { display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); text-align: left; font: 500 14px/1.2 var(--font-sans); cursor: pointer; }
  button:hover, button:focus-visible { background: var(--bg-elevated); outline: none; }
  button[aria-pressed='true'] { font-weight: 700; }
  .dot { width: 10px; height: 10px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--border-strong); }
  .dot.on { background: var(--accent-yours); box-shadow: none; }
  .quiet { color: var(--text-muted); }
  hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--border-subtle); }
</style>
