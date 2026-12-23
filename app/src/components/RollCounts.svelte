<!-- A sentence with counts in it ("12 films · about 20 h"): only the numbers that changed roll. -->
<script>
  import Roll from './Roll.svelte'
  let { text } = $props()
  // Even parts are words, odd ones numbers.
  const parts = $derived(String(text ?? '').split(/(\d[\d,.]*)/))
</script>

{#each parts as p, i (i)}{#if i % 2}<Roll text={p} by={9} />{:else}{p}{/if}{/each}
