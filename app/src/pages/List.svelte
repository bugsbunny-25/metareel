<!-- One of your lists (#/list/{id}): its titles as posters in your order. Drag one to move it, or
     use the arrow keys while it has focus. Add titles keeps a search open in place, so several can
     go in. The ••• menu renames, sorts for good, fills the watchlist and deletes.
     Every change shows at once and is sent in turn; when the last one is answered the list is read
     again, so what's on screen is what was stored. -->
<script>
  import { fromAction } from 'svelte/attachments'
  import EmptyPage from '../components/EmptyPage.svelte'
  import Icon from '../components/Icon.svelte'
  import Poster from '../components/Poster.svelte'
  import Roll from '../components/Roll.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { hm } from '../lib/dates.js'
  import { plural } from '../lib/duration.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import { LIST_SORTS, moved, sortTitles } from '../lib/list-order.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { after, arrive, easeHeight, leave, settle } from '../lib/motion.js'
  import { navigate } from '../lib/router.svelte.js'
  import { titleState } from '../lib/title-state.js'
  import { toast } from '../lib/toast.svelte.js'
  import { undoable } from '../lib/undo.js'
  import { userGeneration } from '../lib/user-state.js'

  let { id, onconfirm } = $props()

  let list = $state(null)
  let titles = $state([])
  let error = $state('')
  let nonce = $state(0)
  // Writes on their way: what was read meanwhile may be from before them, so it waits.
  let out = 0
  let queue = Promise.resolve()

  $effect(() => {
    nonce
    const lid = id
    return cached(`me:list:${lid}`, (signal) => api.list(lid, signal), {
      show: (r) => { if (out) return; list = r.list; titles = r.titles; error = '' },
      fail: (err, { cached }) => { if (!cached && !list) error = err.status === 404 ? 'This list isn’t there any more.' : err.message },
    })
  })

  /** Send a change after the ones before it. The screen shows it already; if it fails, the list is read again and retry is offered. */
  async function send(write, what, retry) {
    const gen = userGeneration()
    out++
    const run = queue.catch(() => {}).then(write)
    queue = run
    try {
      return await run
    } catch (err) {
      if (gen === userGeneration()) toast(`${what} ${err.message}`, 'error', { actions: retry ? [{ label: 'Retry', run: retry }] : [] })
      return undefined
    } finally {
      out--
      if (!out && gen === userGeneration()) nonce++
    }
  }

  const key = (t) => libKey(t.tmdb_kind, t.tmdb_id)
  const ref = (t) => ({ tmdb_kind: t.tmdb_kind, tmdb_id: String(t.tmdb_id) })
  let unseen = $state(false)
  const shown = $derived(unseen ? titles.filter((t) => !t.seen) : titles)
  const seen = $derived(titles.filter((t) => t.seen).length)
  const minutes = $derived(titles.reduce((n, t) => n + (t.tmdb_kind === 'movie' ? t.runtime ?? 0 : (t.runtime ?? 0) * (t.aired_episodes ?? 0)), 0))
  const motion = listMotion(() => shown.map(key), () => String(unseen))
  const stateOf = (t) => titleState(t.tmdb_kind, library.get(t.tmdb_kind, t.tmdb_id) ?? t, t)
  const facts = (t) => [t.release_date?.slice(0, 4), t.tmdb_kind === 'movie' ? (t.runtime ? hm(t.runtime) : '') : t.aired_episodes ? plural(t.aired_episodes, 'episode') : 'Series'].filter(Boolean).join(' · ')

  // Order
  function put(next) {
    const before = titles
    titles = next
    const order = next.map(ref)
    void send(() => api.orderList(id, order), 'The new order wasn’t saved.', () => put(next)).then((r) => { if (r === undefined && !out) titles = before })
  }
  let dragging = $state(null)
  let start = null
  function dragstart(e, t) {
    dragging = key(t)
    start = titles
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', t.title ?? '')
  }
  function dragover(e, t) {
    if (!dragging) return
    e.preventDefault()
    if (key(t) === dragging || moving) return
    titles = moved(titles, titles.findIndex((x) => key(x) === dragging), titles.findIndex((x) => key(x) === key(t)))
    // The posters slide under the pointer: wait for that, or they would swap back and forth.
    moving = true
    setTimeout(() => (moving = false), 340)
  }
  let moving = false
  let dropped = false
  function dragend() {
    const next = titles, was = start
    dragging = start = null
    if (!dropped) { titles = was; return }
    dropped = false
    if (next !== was) { titles = was; put(next) }
  }
  let said = $state('')
  async function onkey(e, t) {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]
    if (!step || unseen || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    move(t, step)
  }
  function move(t, step) {
    const i = titles.findIndex((x) => key(x) === key(t))
    const next = moved(titles, i, i + step)
    if (next === titles) return
    put(next)
    said = `${t.title}, number ${i + step + 1} of ${titles.length}`
    // The list moved the poster in the page; keep the focus on it.
    queueMicrotask(() => document.getElementById(`lt-${key(t)}`)?.focus({ preventScroll: true }))
  }

  // Titles in and out
  function remove(t) {
    const at = titles.findIndex((x) => key(x) === key(t)) + 1
    titles = titles.filter((x) => key(x) !== key(t))
    void send(() => api.removeFromList(id, t.tmdb_kind, t.tmdb_id).then(() => true), `${t.title} is still in the list.`, () => remove(t)).then((ok) => {
      if (ok) undoable(`Removed ${t.title} from ${list.name}.`, () => api.addToList(id, t.tmdb_kind, t.tmdb_id, at))
    })
  }
  const inList = $derived(new Set(titles.map(key)))
  function add(t) {
    if (inList.has(key(t))) return
    titles = [...titles, { ...t, tmdb_id: String(t.tmdb_id), seen: library.get(t.tmdb_kind, t.tmdb_id)?.watch_count > 0 && t.tmdb_kind === 'movie' }]
    void send(() => api.addToList(id, t.tmdb_kind, t.tmdb_id), `${t.title} wasn’t added.`, () => add(t))
  }
  let adding = $state(false)
  let q = $state('')
  let hits = $state(null)
  let searchError = $state('')
  $effect(() => {
    const term = q.trim()
    searchError = ''
    if (!adding || term.length < 2) return void (hits = null)
    const ctrl = new AbortController()
    const stop = after(250, () => {
      api.searchTMDB(term, '', ctrl.signal).then(
        (r) => { if (!ctrl.signal.aborted) hits = r.results ?? r.items ?? [] },
        (err) => { if (!ctrl.signal.aborted) { hits = []; searchError = err.message } },
      )
    })
    return () => { stop(); ctrl.abort() }
  })
  const focus = (el) => el.focus()

  // Menu
  let menu = $state(null)
  let menuOpen = $state(false)
  const shut = () => menu?.removeAttribute('open')
  $effect(() => {
    if (!menuOpen) return
    const away = (e) => { if (!menu?.contains(e.target)) shut() }
    document.addEventListener('click', away, true)
    return () => document.removeEventListener('click', away, true)
  })
  let edit = $state(null) // { name, note }
  let editError = $state('')
  let editing = $state(false)
  async function saveEdit(e) {
    e.preventDefault()
    editing = true
    editError = ''
    try {
      const r = await api.updateList(id, { name: edit.name.trim(), note: edit.note.trim() })
      list = r.list ?? { ...list, name: edit.name.trim(), note: edit.note.trim() }
      edit = null
      nonce++
    } catch (err) {
      editError = err.message
    } finally {
      editing = false
    }
  }
  function numbers() {
    shut()
    const on = !list.numbered
    list = { ...list, numbered: on }
    void send(() => api.updateList(id, { numbered: on }), 'That wasn’t saved.', numbers)
  }
  function sortBy(by, label) {
    shut()
    onconfirm({
      title: `Sort by ${label.toLowerCase()}?`,
      body: 'This changes the order of the list for good. The order it has now can’t be brought back.',
      confirm: 'Sort the list',
      run: async () => {
        const next = sortTitles(titles, by)
        await api.orderList(id, next.map(ref))
        titles = next
        nonce++
      },
    })
  }
  async function toWatchlist() {
    shut()
    const r = await send(() => api.listToWatchlist(id), 'Your watchlist didn’t change.', toWatchlist)
    if (!r) return
    void library.load().catch(() => {})
    if (!r.added.length) return toast('Everything here is on your watchlist already, or you’ve started it.')
    undoable(`Added ${plural(r.added.length, 'title')} to your watchlist.`, async () => {
      for (const t of r.added) await api.removeFromWatchlist(t.tmdb_kind, t.tmdb_id)
      await library.load()
    })
  }
  function destroy() {
    shut()
    onconfirm({
      title: `Delete ${list.name}?`,
      body: 'The list goes for good. Your diary, ratings and watchlist aren’t touched.',
      confirm: 'Delete list',
      danger: true,
      run: async () => {
        await api.deleteList(id)
        toast(`Deleted ${list.name}.`)
        navigate('/you/lists')
      },
    })
  }
</script>

<div class="page">
  {#if error}
    <p class="alert" role="alert">Couldn’t open this list. {error} <a href="#/you/lists">All lists</a></p>
  {:else if !list}
    <div class="skeleton" style="height:420px" aria-busy="true" aria-label="Loading"></div>
  {:else}
    <header class="head">
      {#if edit}
        <form class="edit" onsubmit={saveEdit}>
          <label>Name<input bind:value={edit.name} maxlength="100" required {@attach focus} /></label>
          <label>Note<textarea bind:value={edit.note} maxlength="1000" rows="2" placeholder="Optional"></textarea></label>
          {#if editError}<p class="bad" role="alert">{editError}</p>{/if}
          <div class="acts"><button type="button" class="btn-secondary" onclick={() => (edit = null)}>Cancel</button><button class="btn-primary" disabled={!edit.name.trim() || editing}>{editing ? 'Saving…' : 'Save'}</button></div>
        </form>
      {:else}
        <div class="who">
          <h1>{list.name}</h1>
          <span class="hint num"><RollCounts text={titles.length ? [plural(titles.length, 'title'), `${seen} seen`, minutes ? hm(minutes) : ''].filter(Boolean).join(' · ') : 'Nothing in it yet'} /></span>
          {#if list.note}<p>{list.note}</p>{/if}
        </div>
        <div class="acts">
          <button type="button" class="btn-primary" aria-expanded={adding} onclick={() => { adding = !adding; q = '' }}>{adding ? 'Done adding' : 'Add titles'}</button>
          {#if titles.length}<button type="button" class={['btn-secondary', { on: unseen }]} aria-pressed={unseen} onclick={() => (unseen = !unseen)}>Not seen</button>{/if}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <details class="menu" bind:this={menu} ontoggle={(e) => (menuOpen = e.currentTarget.open)} onkeydown={(e) => { if (e.key === 'Escape' && menu.open) { shut(); menu.querySelector('summary').focus() } }}>
            <summary class="btn-secondary" aria-label="Options for {list.name}"><Icon name="more" size={18} /></summary>
            <div class="pop">
              <button type="button" onclick={() => { shut(); edit = { name: list.name, note: list.note ?? '' } }}>Edit name and note</button>
              <button type="button" onclick={numbers}>{list.numbered ? 'Hide the numbers' : 'Show numbers'}</button>
              {#if titles.length > 1}<p class="h">Sort by</p>{#each LIST_SORTS as [v, l] (v)}<button type="button" onclick={() => sortBy(v, l)}>{l}</button>{/each}{/if}
              <hr />
              {#if titles.length}<button type="button" onclick={toWatchlist}>Add all to watchlist</button>{/if}
              <button type="button" class="danger" onclick={destroy}>Delete list</button>
            </div>
          </details>
        </div>
      {/if}
    </header>
    <span class="bar" role="progressbar" aria-label="Seen" aria-valuemin="0" aria-valuemax={titles.length || 1} aria-valuenow={seen}><i style:width="{titles.length ? (seen / titles.length) * 100 : 0}%"></i></span>

    {#if adding}
      <section class="panel adder" aria-label="Add titles">
        <label class="field"><Icon name="search" size={16} /><input bind:value={q} type="search" placeholder="Search films and shows" aria-label="Search films and shows" onkeydown={(e) => { if (e.key === 'Escape') { e.preventDefault(); adding = false } }} {@attach focus} /></label>
        {#if searchError}<p class="bad" role="alert">Search didn’t work: {searchError}</p>
        {:else if hits && !hits.length}<p class="hint">Nothing by that name.</p>
        {:else if hits}
          <ul class="hits">
            {#each hits as h (h.tmdb_kind + h.tmdb_id)}
              {const on = $derived(inList.has(key(h)))}
              <li>
                <Poster path={h.poster_path} seed={h.tmdb_id} title={h.title ?? ''} width={34} radius={4} size="w92" />
                <span class="ht"><b>{h.title}</b><span class="hint">{h.tmdb_kind === 'tv' ? 'Show' : 'Film'}{#if h.release_date}{' · '}{h.release_date.slice(0, 4)}{/if}</span></span>
                <button type="button" class="btn-secondary sm" aria-disabled={on} aria-label="{on ? 'In the list' : 'Add'}: {h.title}" onclick={() => add(h)}>{#if on}<Icon name="check" size={14} />In the list{:else}Add{/if}</button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    <p class="sr" role="status">{said}</p>
    {#if !titles.length}
      {#if !adding}<EmptyPage heading="Nothing in it yet" text="Search for films and shows here, or pick “Add to a list” in any title’s menu." action={{ label: 'Add titles', onclick: () => (adding = true) }} arrives />{/if}
    {:else if !shown.length}
      <EmptyPage heading="You’ve seen all of it" text="Every title in this list is in your diary." action={{ label: 'Show everything', onclick: () => (unseen = false) }} />
    {:else}
      {#if !unseen && titles.length > 1}<p class="sr" id="lt-how">Arrow keys move a title in the list.</p>{/if}
      <ol class="grid" {@attach fromAction(easeHeight, () => motion.size)}>
        {#each shown as t, i (key(t))}
          {const st = $derived(stateOf(t))}
          <li class={{ lifted: dragging === key(t) }} in:arrive={motion.play} out:leave={motion.play} animate:settle={motion.play}
            draggable={!unseen} ondragstart={(e) => dragstart(e, t)} ondragover={(e) => dragover(e, t)} ondrop={(e) => { e.preventDefault(); dropped = true }} ondragend={dragend}>
            <a id="lt-{key(t)}" href="#/title/{t.tmdb_kind}/{t.tmdb_id}" draggable="false" aria-describedby={!unseen && titles.length > 1 ? 'lt-how' : undefined} onkeydown={(e) => onkey(e, t)}>
              <Poster path={t.poster_path} seed={t.tmdb_id} title={t.title ?? ''} width={168} radius={10} size="w342" />
              <span class="name">{#if list.numbered}<span class="num"><Roll text={titles.indexOf(t) + 1} by={9} /></span>{' · '}{/if}{t.title}</span>
              <span class="hint">{facts(t)}</span>
              {#if st.text}<span class="st">{#if st.watched}<Icon name="check" size={12} />{/if}<Roll line text={st.short} /></span>{/if}
            </a>
            <span class="tools">
              {#if !unseen}
                <button type="button" class="touch" aria-label="Move {t.title} earlier" disabled={i === 0} onclick={() => move(t, -1)}><Icon name="chevron-left" size={15} /></button>
                <button type="button" class="touch" aria-label="Move {t.title} later" disabled={i === titles.length - 1} onclick={() => move(t, 1)}><Icon name="chevron" size={15} /></button>
              {/if}
              <button type="button" data-act="remove" aria-label="Remove {t.title} from the list" title="Remove" onclick={() => remove(t)}><span aria-hidden="true">×</span></button>
            </span>
          </li>
        {/each}
      </ol>
    {/if}
  {/if}
</div>

<style>
  .page { display: grid; gap: 16px; padding: 20px var(--gutter) 48px; }
  .head { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 12px 20px; }
  .who { flex: 1; min-width: 240px; }
  h1 { display: inline; margin: 0 14px 0 0; font: 700 32px/1.15 var(--font-display); letter-spacing: -0.02em; overflow-wrap: anywhere; }
  .who p { margin: 8px 0 0; max-width: 70ch; color: var(--text-muted); font: 400 16px/1.5 var(--font-display); white-space: pre-line; }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; }
  .on { background: var(--accent-primary); color: var(--accent-on); }
  .edit { display: grid; gap: 10px; width: min(560px, 100%); }
  .edit label { display: grid; gap: 4px; color: var(--text-muted); font-size: 13px; font-weight: 600; }
  .edit p { margin: 0; }
  .edit input, textarea { padding: 9px 12px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--bg-surface); color: var(--text-primary); font: 500 15px/1.4 var(--font-sans); resize: vertical; }
  .bar { height: 4px; border-radius: 2px; background: var(--border-subtle); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--accent-yours); transition: width var(--dur-slow) var(--ease-out); }

  .menu { position: relative; }
  summary { list-style: none; }
  summary::-webkit-details-marker { display: none; }
  .pop { position: absolute; right: 0; top: 46px; z-index: 20; display: grid; gap: 1px; min-width: 230px; padding: 8px; border-radius: 14px; background: var(--bg-surface); box-shadow: 0 18px 50px -12px rgb(0 0 0 / 0.55), 0 0 0 1px var(--border-subtle); transform-origin: top right; }
  .menu[open] .pop { animation: menu-in var(--dur-fast) var(--ease-out); }
  .pop button { min-height: 36px; padding: 6px 8px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); text-align: left; font: 500 14px/1.2 var(--font-sans); cursor: pointer; }
  .pop button:hover, .pop button:focus-visible { background: var(--bg-elevated); outline: none; }
  .pop button:focus-visible { box-shadow: inset 0 0 0 2px var(--focus-ring); }
  .pop .danger { color: var(--delta-down); }
  .h { margin: 8px 8px 4px; color: var(--text-muted); font: 700 11px/1 var(--font-sans); letter-spacing: 0.06em; text-transform: uppercase; }
  hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--border-subtle); }

  .adder { display: grid; gap: 10px; padding: 14px; }
  .field { display: flex; align-items: center; gap: 10px; padding: 0 12px; border-radius: 10px; background: var(--bg-canvas); color: var(--text-muted); }
  .field:focus-within { outline: 2px solid var(--focus-ring); }
  .field input { flex: 1; height: 42px; border: 0; background: none; color: var(--text-primary); font: 500 15px/1 var(--font-sans); outline: none; }
  .adder p { margin: 0; }
  .hits { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 4px 16px; margin: 0; padding: 0; list-style: none; }
  .hits li { display: flex; align-items: center; gap: 12px; padding: 6px 4px; }
  .ht { flex: 1; display: grid; min-width: 0; }
  .ht b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 15px/1.3 var(--font-display); }
  .sm { height: 34px; padding: 0 14px; font-size: 13.5px; }
  .sm[aria-disabled='true'] { opacity: 0.6; cursor: default; }

  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 22px 16px; margin: 0; padding: 0; list-style: none; }
  .grid li { position: relative; min-width: 0; }
  .grid li[draggable='true'] { cursor: grab; }
  .lifted { opacity: 0.35; }
  .grid a { display: grid; gap: 4px; border-radius: 10px; color: inherit; text-decoration: none; -webkit-user-drag: none; }
  .grid :global(.poster) { width: 100% !important; margin-bottom: 4px; transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  .grid a:hover :global(.poster) { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 15.5px/1.25 var(--font-display); }
  .st { display: flex; align-items: center; gap: 5px; min-width: 0; color: var(--accent-yours); font-size: 13px; font-weight: 600; }
  .tools { position: absolute; top: 6px; right: 6px; display: flex; gap: 4px; opacity: 0; transition: opacity var(--dur-fast) var(--ease-out); }
  .grid li:hover .tools, .grid li:focus-within .tools { opacity: 1; }
  .tools button { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: rgb(11 11 12 / 0.8); color: #f5f5f7; font: 500 20px/1 var(--font-sans); cursor: pointer; }
  .tools button:disabled { opacity: 0.4; cursor: default; }
  .touch { display: none !important; }
  @media (hover: none) {
    .tools { position: static; justify-content: flex-end; margin-top: 4px; opacity: 1; }
    .tools button { width: 40px; height: 40px; background: var(--bg-elevated); color: var(--text-primary); }
    .touch { display: grid !important; }
  }
  @media (max-width: 560px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
