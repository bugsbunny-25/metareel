<!-- A tick or bookmark that draws itself when you turn it on (P1). `live` is true while your own
     change is being shown (the write is on its way), so nothing draws when data loads. -->
<script>
  import { drawn } from '../lib/motion.js'
  let { name, on = false, live = false, size = 16 } = $props()
  const PATHS = { bookmark: 'M6 3.5h8v13l-4-3-4 3z', check: 'M4.5 10.5l3.5 3.5 7.5-8' }
  const width = $derived(name === 'check' ? 1.9 : 1.6)
</script>

<svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width={width} stroke-linejoin="round" stroke-linecap="round">
  {#if on}
    <path d={PATHS[name]} pathLength="1" fill={name === 'bookmark' ? 'currentColor' : 'none'} in:drawn={{ play: live }} />
  {:else}
    <path d={PATHS[name]} />
  {/if}
</svg>

<style>
  svg { display: block; flex: none; }
</style>
