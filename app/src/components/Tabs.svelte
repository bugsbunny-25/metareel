<!-- A row of tabs with the keyboard of one: only the chosen tab is in the tab order, and the arrow
     keys, Home and End move to another and open it. look="line" slides an underline to the chosen
     tab, look="pills" fills it. items: [[id, label], …]. -->
<script>
  import { tick } from 'svelte'
  import { tabKey } from '../lib/discover-pages.js'

  let { items, value, onpick, label, look = 'line', controls } = $props()

  let row = $state(null)
  let line = $state({ left: 0, width: 0 })
  let ready = $state(false)

  function measure() {
    const on = row?.querySelector('[aria-selected="true"]')
    if (!on?.offsetWidth) return
    line = { left: on.offsetLeft, width: on.offsetWidth }
    if (!ready) requestAnimationFrame(() => (ready = true)) // the first place is just there
  }
  $effect(() => {
    value; items
    tick().then(() => {
      measure()
      const on = row?.querySelector('[aria-selected="true"]')
      // A row that scrolls (phones) keeps the chosen tab in view; the page itself doesn't move.
      if (on && row.scrollWidth > row.clientWidth) row.scrollTo({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2 })
    })
  })
  $effect(() => {
    if (!row || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(row)
    document.fonts?.ready?.then(measure)
    return () => ro.disconnect()
  })

  function key(e, i) {
    const to = tabKey(e.key, i, items.length)
    if (to === null || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    row.querySelectorAll('[role="tab"]')[to].focus()
    onpick(items[to][0])
  }
</script>

<div class="tabs {look}" role="tablist" aria-label={label} bind:this={row}>
  {#each items as [id, text], i (id)}
    <button role="tab" aria-selected={value === id} aria-controls={controls} tabindex={value === id ? 0 : -1} onclick={() => onpick(id)} onkeydown={(e) => key(e, i)}>{text}</button>
  {/each}
  {#if look === 'line'}
    <span class={['under', { ready }]} style:transform="translateX({line.left}px)" style:width="{line.width}px" aria-hidden="true"></span>
  {/if}
</div>

<style>
  .tabs { position: relative; display: flex; }
  button { flex: none; border: 0; white-space: nowrap; color: var(--text-muted); cursor: pointer; }
  button:hover, button[aria-selected='true'] { color: var(--text-primary); }
  .line { gap: 4px; border-bottom: 1px solid var(--border-subtle); }
  .line button { height: 40px; padding: 0 18px; background: none; font: 700 14px/1 var(--font-sans); letter-spacing: 0.05em; text-transform: uppercase; }
  .under { position: absolute; left: 0; bottom: -1px; height: 2px; background: var(--text-primary); pointer-events: none; }
  .under.ready { transition: transform var(--dur-slow) var(--ease-out), width var(--dur-slow) var(--ease-out); }
  .pills { gap: 6px; flex-wrap: wrap; }
  .pills button { height: 36px; padding: 0 16px; border-radius: 18px; background: var(--bg-surface); font: 600 14px/1 var(--font-sans); }
  .pills button[aria-selected='true'] { background: var(--accent-primary); color: var(--accent-on); }
  @media (max-width: 640px) {
    .line button { flex: 1; padding: 0 6px; }
    /* One scrolling row instead of wrapped ones. */
    .pills { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: 0 calc(var(--gutter) * -1); padding: 0 var(--gutter); }
    .pills::-webkit-scrollbar { display: none; }
  }
</style>
