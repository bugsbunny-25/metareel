<script>
  // 14-day rank trend: rank 1 at the top, gaps where the title was off the chart.
  import { rankPath } from '../lib/viz.js';

  let { ranks, width = 64, height = 20, label = '' } = $props();
  const p = $derived(ranks ? rankPath(ranks, width, height) : null);
  const last = $derived(ranks ? ranks.length - 1 : -1);
</script>

{#if p && p.d}
  <svg class="spark" {width} {height} viewBox="0 0 {width} {height}" role="img" aria-label={label}>
    <path class="spark-line" pathLength="1" d={p.d} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
    {#if ranks[last] != null}<circle class="spark-pt" cx={p.x(last)} cy={p.y(ranks[last])} r="2" fill="currentColor" />{/if}
  </svg>
{:else}
  <span class="none" aria-label="No trend yet">—</span>
{/if}

<style>
  .spark { display: block; overflow: visible; }
  .spark-line { stroke-dasharray: 1.02; stroke-dashoffset: 0; animation: spark-draw 420ms var(--ease-out) both; }
  .spark-pt { animation: spark-pt-in var(--dur-fast) var(--ease-out) 220ms both; }
  @keyframes spark-draw { from { stroke-dashoffset: 1.02; } to { stroke-dashoffset: 0; } }
  @keyframes spark-pt-in { from { opacity: 0; } to { opacity: 1; } }
  .none { color: var(--text-muted); }
</style>
