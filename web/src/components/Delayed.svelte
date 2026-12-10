<!-- Shows its content only once it has been mounted for `ms` (lib/delay.js): wrap a skeleton,
     spinner or "Loading…" in it, inside the loading condition, so a quick read shows nothing. -->
<script>
  import { after, SKELETON_DELAY } from '../lib/delay.js'

  let { ms = SKELETON_DELAY, children } = $props()
  let shown = $state(false)
  $effect(() => after(ms, () => (shown = true)))
</script>

{#if shown}{@render children()}{/if}
