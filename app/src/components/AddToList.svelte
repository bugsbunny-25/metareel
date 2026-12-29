<!-- Which of your lists a title is in (docs/design/app-spec.html, Add to a list): a tick means it is,
     a click adds or removes it at once, and New list makes one with the title in it. Lists you
     changed last come first. A change that didn't save goes back, and its row offers Retry. -->
<script>
  import { SvelteMap } from 'svelte/reactivity'
  import Icon from './Icon.svelte'
  import Mark from './Mark.svelte'
  import Poster from './Poster.svelte'
  import Roll from './Roll.svelte'
  import SaveError from './SaveError.svelte'
  import { api } from '../lib/api.js'
  import { rereadMine } from '../lib/cache.js'
  import { picker } from '../lib/list-picker.svelte.js'
  import { toast } from '../lib/toast.svelte.js'
  import { userGeneration } from '../lib/user-state.js'

  let dialog
  let lists = $state(null)
  let error = $state('')
  // What you just pressed, by list: { on, state: saving | failed, why }.
  const mine = new SvelteMap()
  let making = $state(false)
  let name = $state('')
  let busy = $state(false)
  let makeError = $state('')
  let nonce = $state(0)
  const t = $derived(picker.target)

  $effect(() => {
    if (!dialog) return
    if (t && !dialog.open) dialog.showModal()
    else if (!t && dialog.open) dialog.close()
  })
  $effect(() => {
    nonce
    if (!t) return
    const ctrl = new AbortController()
    lists = null
    error = ''
    mine.clear()
    making = false
    name = makeError = ''
    api.lists({ kind: t.kind, id: t.id }, ctrl.signal).then(
      (r) => { if (!ctrl.signal.aborted) { lists = r.lists; making = !r.lists.length } },
      (err) => { if (!ctrl.signal.aborted) error = err.message },
    )
    return () => ctrl.abort()
  })
  const holds = (l) => mine.get(l.id)?.state === 'saving' ? mine.get(l.id).on : !!l.contains
  const count = (l) => l.title_count + (holds(l) === !!l.contains ? 0 : holds(l) ? 1 : -1)

  async function toggle(l) {
    if (mine.get(l.id)?.state === 'saving') return
    const { kind, id } = t
    const on = !l.contains
    const gen = userGeneration()
    mine.set(l.id, { on, state: 'saving' })
    try {
      if (on) await api.addToList(l.id, kind, id)
      else await api.removeFromList(l.id, kind, id)
      if (gen !== userGeneration()) return
      if (picker.target) changed = true
      else rereadMine()
      if (picker.target?.id === id && picker.target?.kind === kind) {
        lists = lists.map((x) => (x.id === l.id ? { ...x, contains: on, title_count: x.title_count + (on ? 1 : -1) } : x))
        mine.delete(l.id)
      }
    } catch (err) {
      if (gen !== userGeneration()) return
      if (picker.target?.id === id && picker.target?.kind === kind) mine.set(l.id, { on, state: 'failed', why: err.message })
      else toast(`${l.name} wasn’t changed. ${err.message}`, 'error')
    }
  }

  async function make(e) {
    e.preventDefault()
    if (!name.trim() || busy) return
    const { kind, id, title } = t
    busy = true
    makeError = ''
    const gen = userGeneration()
    try {
      const r = await api.createList({ name: name.trim(), titles: [{ tmdb_kind: kind, tmdb_id: String(id) }] })
      if (gen !== userGeneration()) return
      changed = true
      close()
      toast(`${title} is in ${r.list.name}.`, 'ok', { actions: [{ label: 'Open list', run: () => (location.hash = `#/list/${r.list.id}`) }] })
    } catch (err) {
      makeError = err.message
    } finally {
      busy = false
    }
  }
  // A page behind this one that shows lists reads them again.
  let changed = false
  const close = () => {
    picker.target = null
    if (changed) rereadMine()
    changed = false
  }
  const focus = (el) => el.focus()
</script>

<svelte:window onhashchange={close} />
<dialog bind:this={dialog} onclose={close} onclick={(e) => { if (e.target === dialog) close() }} aria-labelledby="atl-h">
  {#if t}
    <div class="box">
      <header><Poster path={t.poster} seed={t.id} title={t.title ?? ''} width={40} radius={5} size="w92" /><div><h2 id="atl-h">Add to a list</h2><p class="hint">{t.title}</p></div></header>
      {#if error}<p class="err" role="alert">Your lists didn’t load. {error} <button type="button" class="link" onclick={() => nonce++}>Retry</button></p>
      {:else if !lists}<div class="skeleton" style="height:132px" aria-busy="true" aria-label="Loading your lists"></div>
      {:else}
        {#if lists.length}
          <ul>
            {#each lists as l (l.id)}
              {const m = $derived(mine.get(l.id))}
              {const on = $derived(holds(l))}
              <li>
                <button type="button" class="row" aria-pressed={on} aria-busy={m?.state === 'saving'} onclick={() => toggle(l)}>
                  <span class={['tick', { on, 'pending-write': m?.state === 'saving' }]}>{#if on}<Mark name="check" size={14} on live={m?.state === 'saving'} />{/if}</span>
                  <span class="nm">{l.name}</span><span class="hint num"><Roll text={count(l)} back={!on} /></span>
                </button>
                {#if m?.state === 'failed'}<SaveError why={m.why} onretry={() => toggle(l)} />{/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if making}
          <form onsubmit={make}>
            <label for="atl-name">{lists.length ? 'New list' : 'Name your first list'}</label>
            <div class="new"><input id="atl-name" bind:value={name} maxlength="100" placeholder="Bank holiday films" autocomplete="off" {@attach focus} /><button class="btn-primary" disabled={!name.trim() || busy} aria-busy={busy}>{busy ? 'Making…' : 'Make list'}</button></div>
            {#if makeError}<p class="err" role="alert">{makeError}</p>{/if}
          </form>
        {:else}
          <button type="button" class="row add" onclick={() => (making = true)}><Icon name="plus" size={16} />New list</button>
        {/if}
      {/if}
      <footer><button type="button" class="btn-secondary" onclick={close}>Done</button></footer>
    </div>
  {/if}
</dialog>

<style>
  dialog { width: min(420px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 20px; background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.6); }
  dialog::backdrop { background: rgb(0 0 0 / 0.55); }
  .box { display: grid; gap: 14px; padding: 20px; }
  header { display: flex; align-items: center; gap: 12px; min-width: 0; }
  header div { min-width: 0; }
  h2 { margin: 0; font: 700 21px/1.2 var(--font-display); }
  header .hint { margin: 2px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ul { display: grid; gap: 2px; max-height: 46vh; margin: 0 -8px; padding: 0; overflow-y: auto; list-style: none; }
  .row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 6px 8px; border: 0; border-radius: 10px; background: none; color: inherit; font: 600 15px/1.25 var(--font-sans); text-align: left; cursor: pointer; }
  .row:hover { background: var(--bg-elevated); }
  .add { width: auto; margin: 0 -8px; }
  .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tick { display: grid; place-items: center; flex: none; width: 24px; height: 24px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--border-strong); }
  .tick.on { background: var(--accent-yours); box-shadow: none; color: #1a0d05; }
  form { display: grid; gap: 8px; }
  label { color: var(--text-muted); font-size: 13px; font-weight: 600; }
  .new { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; height: 40px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--bg-canvas); color: inherit; font: 500 15px/1 var(--font-sans); }
  .err { margin: 0; color: var(--delta-down); }
  .link { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
  footer { display: flex; justify-content: flex-end; }
</style>
