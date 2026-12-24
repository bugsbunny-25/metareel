<!-- Posters in a grid that wraps (a row that scrolls sideways on phone-width windows): each links
     somewhere, with an optional caption and a progress bar.
     items: [{ key, href, poster, seed, title, caption?, percent? }] -->
<script>
  import Poster from './Poster.svelte'
  import RollCounts from './RollCounts.svelte'

  let { items = [], width = 132, label = '' } = $props()
</script>

<ul class="shelf" aria-label={label} style:--w="{width}px">
  {#each items as it (it.key)}
    <li>
      <a href={it.href} title={it.title}>
        <Poster path={it.poster} seed={it.seed} title={it.title} {width} kind={it.kind} tmdbId={it.key} radius={10} size="w342" />
        {#if it.percent != null}<span class="bar" aria-hidden="true"><i style:width="{Math.min(100, it.percent)}%"></i></span>{/if}
        <span class="name">{it.title}</span>
        {#if it.caption}<span class="cap"><RollCounts text={it.caption} /></span>{/if}
      </a>
    </li>
  {/each}
</ul>

<style>
  .shelf { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--w), 1fr)); gap: 18px 14px; margin: 0; padding: 0; list-style: none; }
  li { min-width: 0; }
  li :global(.poster) { width: 100% !important; }
  @media (max-width: 600px) {
    .shelf { display: flex; overflow-x: auto; padding: 6px 0 8px; }
    li { flex: none; width: var(--w); }
  }
  a { display: grid; gap: 5px; color: inherit; text-decoration: none; }
  a :global(.poster) { transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  a:hover :global(.poster) { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  a:active :global(.poster) { transform: translateY(-1px) scale(0.98); }
  a:hover .name { text-decoration: underline; text-underline-offset: 3px; }
  .bar { height: 4px; border-radius: 2px; background: var(--bg-elevated); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--accent-yours); transition: width var(--dur-slow) var(--ease-out); }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 14px/1.25 var(--font-display); }
  .cap { color: var(--accent-yours); font-size: 13px; letter-spacing: 0.04em; }
</style>
