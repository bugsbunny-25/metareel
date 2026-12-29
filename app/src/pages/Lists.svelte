<!-- Your lists (#/you/lists): a card per list with its first three posters, how many titles and how
     many you've seen. The one changed last comes first. A new one needs only a name. -->
<script>
  import { fromAction } from 'svelte/attachments'
  import YouTabs from '../components/YouTabs.svelte'
  import EmptyPage from '../components/EmptyPage.svelte'
  import Icon from '../components/Icon.svelte'
  import Poster from '../components/Poster.svelte'
  import RollCounts from '../components/RollCounts.svelte'
  import { api } from '../lib/api.js'
  import { cached } from '../lib/cache.js'
  import { listMotion } from '../lib/list-motion.svelte.js'
  import { arrive, easeHeight, leave, settle } from '../lib/motion.js'
  import { plural } from '../lib/duration.js'

  let lists = $state(null)
  let error = $state('')
  let nonce = $state(0)
  $effect(() => {
    nonce
    return cached('me:lists', (signal) => api.lists({}, signal), {
      last: true,
      show: (r) => { lists = r.lists; error = '' },
      fail: (err, { cached }) => { if (!cached) error = err.message },
    })
  })
  const motion = listMotion(() => (lists ?? []).map((l) => l.id))

  let making = $state(false)
  let name = $state('')
  let busy = $state(false)
  let makeError = $state('')
  async function make(e) {
    e.preventDefault()
    if (!name.trim() || busy) return
    busy = true
    makeError = ''
    try {
      await api.createList({ name: name.trim() })
      name = ''
      making = false
      nonce++
    } catch (err) {
      makeError = err.message
    } finally {
      busy = false
    }
  }
  const focus = (el) => el.focus()
</script>

<YouTabs current="lists" />
<div class="page">
  <header class="head">
    <h1>Lists</h1>
    {#if lists?.length}<span class="hint num"><RollCounts text={plural(lists.length, 'list')} /></span>{/if}
    {#if lists?.length && !making}<button type="button" class="btn-primary" onclick={() => (making = true)}><Icon name="plus" size={16} />New list</button>{/if}
  </header>

  {#if making}
    <form class="panel" onsubmit={make}>
      <label for="list-name">Name</label>
      <input id="list-name" bind:value={name} maxlength="100" placeholder="Bank holiday films" autocomplete="off" onkeydown={(e) => { if (e.key === 'Escape') making = false }} {@attach focus} />
      <button type="button" class="btn-secondary" onclick={() => (making = false)}>Cancel</button>
      <button class="btn-primary" disabled={!name.trim() || busy} aria-busy={busy}>{busy ? 'Making…' : 'Make list'}</button>
      {#if makeError}<p class="bad" role="alert">{makeError}</p>{/if}
    </form>
  {/if}

  {#if error}
    <p class="alert" role="alert">Your lists didn’t load. {error}</p>
  {:else if !lists}
    <div class="skeleton" style="height:220px" aria-busy="true" aria-label="Loading"></div>
  {:else if !lists.length}
    {#if !making}<EmptyPage heading="Make a list" text="Films and shows in your own order: a series to get through, a holiday’s films, your favourites." art="" action={{ label: 'New list', onclick: () => (making = true) }} arrives />{/if}
  {:else}
    <ul class="cards" {@attach fromAction(easeHeight, () => motion.size)}>
      {#each lists as l (l.id)}
        <li in:arrive={motion.play} out:leave={motion.play} animate:settle={motion.play}>
          <a href="#/list/{l.id}">
            <span class="posters" aria-hidden="true">
              {#each [0, 1, 2] as i (i)}{#if l.posters[i]}<Poster path={l.posters[i]} title={l.name} width={92} radius={8} size="w185" />{:else}<i></i>{/if}{/each}
            </span>
            <b>{l.name}</b>
            <span class="hint num"><RollCounts text={l.title_count ? `${plural(l.title_count, 'title')} · ${l.seen_count} seen` : 'Nothing in it yet'} /></span>
            <span class="bar" aria-hidden="true"><i style:width="{l.title_count ? (l.seen_count / l.title_count) * 100 : 0}%"></i></span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .page { display: grid; gap: 18px; padding: 20px var(--gutter) 48px; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
  h1 { margin: 0; font: 700 32px/1.1 var(--font-display); letter-spacing: -0.02em; }
  .head .btn-primary { margin-left: auto; }
  form { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 16px; }
  label { font-weight: 600; }
  input { flex: 1; min-width: 180px; height: 40px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--bg-canvas); color: inherit; font: 500 15px/1 var(--font-sans); }
  form p { flex-basis: 100%; margin: 0; }
  .cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; }
  a { display: grid; gap: 6px; padding: 16px; border-radius: 18px; background: var(--bg-surface); color: inherit; text-decoration: none; transition: background-color var(--dur-fast) var(--ease-out); }
  a:hover { background: var(--bg-elevated); }
  .posters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 6px; }
  .posters :global(.poster) { width: 100% !important; }
  .posters i { aspect-ratio: 2 / 3; border-radius: 8px; box-shadow: inset 0 0 0 1.5px var(--border-subtle); }
  b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 700 19px/1.25 var(--font-display); }
  .bar { height: 4px; margin-top: 4px; border-radius: 2px; background: var(--border-subtle); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--accent-yours); transition: width var(--dur-slow) var(--ease-out); }
  @media (max-width: 960px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 560px) { .cards { grid-template-columns: minmax(0, 1fr); } }
</style>
