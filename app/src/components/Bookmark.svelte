<!-- The round bookmark button on tiles and rows: puts a title on your watchlist or takes it off.
     It fills at once, keeps a dashed edge until the server has answered, and goes back (with a
     Retry in the line at the bottom) when it is refused. Show it only where canList says so. -->
<script>
  import Mark from './Mark.svelte'
  import { bookmark } from '../lib/bookmark.js'
  import { library, libKey } from '../lib/library.svelte.js'

  let { kind, id, title, poster = null, size = 30, icon = 15 } = $props()

  const on = $derived(library.get(kind, id)?.status === 'watchlist')
  const saving = $derived(library.pending.has(libKey(kind, id)))
</script>

<button class={['mark', { 'pending-write': saving }]} style:--size="{size}px" type="button" aria-pressed={on} aria-busy={saving} aria-label="{on ? 'Remove from' : 'Add to'} watchlist: {title}" title={saving ? 'Saving…' : on ? 'On your watchlist' : 'Add to watchlist'} onclick={() => bookmark(kind, id, { title, poster_path: poster })}>
  <Mark name="bookmark" {on} live={saving} size={icon} />
</button>

<style>
  .mark { flex: none; display: grid; place-items: center; width: var(--size); height: var(--size); border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-muted); cursor: pointer; transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
  .mark:hover { color: var(--text-primary); }
  .mark[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-yours) 20%, transparent); color: var(--accent-yours); }
</style>
