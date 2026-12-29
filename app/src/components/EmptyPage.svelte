<!-- A page (or a Discover tab) with nothing on it: one heading, one sentence, one button. When a
     filter emptied it the button clears that filter; while data is still being collected there is
     none. art fans posters of that kind ('' for either) from what this tab has already loaded.
     arrives: nothing was there at all, so the first item closes this away instead of swapping it. -->
<script>
  import { untrack } from 'svelte'
  import Poster from './Poster.svelte'
  import { loadedPosters } from '../lib/loaded-posters.js'
  import { fold } from '../lib/motion.js'

  /** action: { label, href } or { label, onclick }. */
  let { heading, text, action = null, art = null, arrives = false } = $props()
  const posters = untrack(() => (art == null ? [] : loadedPosters(art)))
  // The first one goes in the middle, in front.
  const fan = posters.length === 3 ? [posters[1], posters[0], posters[2]] : posters
</script>

<section class="empty-page" out:fold={{ play: arrives }}>
  {#if fan.length}
    <div class={['fan', { three: fan.length === 3 }]} aria-hidden="true">
      {#each fan as p (p.path)}<span><Poster path={p.path} title={p.title} width={92} radius={8} size="w185" /></span>{/each}
    </div>
  {/if}
  <h2>{heading}</h2>
  <p>{text}</p>
  {#if action?.href}<a class="btn-primary" href={action.href}>{action.label}</a>
  {:else if action}<button class="btn-primary" onclick={action.onclick}>{action.label}</button>{/if}
</section>

<style>
  .empty-page { display: grid; justify-items: center; gap: 8px; padding: 40px 0; text-align: center; }
  h2 { margin: 0; font: 700 24px/1.2 var(--font-display); }
  p { margin: 0; max-width: 46ch; color: var(--text-muted); line-height: 1.5; text-wrap: balance; }
  .btn-primary { margin-top: 8px; }
  .fan { display: flex; justify-content: center; margin-bottom: 12px; }
  .fan span { border-radius: 8px; box-shadow: var(--shadow-art); }
  .fan.three span:nth-child(1) { transform: translateY(6px) rotate(-8deg); margin-right: -22px; }
  .fan.three span:nth-child(2) { position: relative; z-index: 1; }
  .fan.three span:nth-child(3) { transform: translateY(6px) rotate(8deg); margin-left: -22px; }
</style>
