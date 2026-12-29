<!-- The top of a film or show page: its own artwork edge to edge, fading into the page, with the
     poster, name and buttons on the faded part. Without artwork, a card tinted from the poster.
     The space is kept while the artwork loads, so nothing moves. -->
<script>
  import { fade } from 'svelte/transition'
  import Poster from './Poster.svelte'
  import { duration } from '../lib/motion.js'
  import { sampleColor } from '../lib/viz.js'

  /** backdrop: TMDB path or null. color: the server's poster colour, when it has one. */
  let { backdrop = null, poster = null, color = null, id, title = '', children } = $props()
  let loaded = $state(null)
  const src = $derived(backdrop ? `https://image.tmdb.org/t/p/w1280${backdrop}` : null)
  const big = $derived(backdrop ? `${src} 1280w, https://image.tmdb.org/t/p/original${backdrop} 1920w` : undefined)
  const fadeIn = (img) => { if (img.complete) loaded = src }

  // The tint: the server's colour, else sampled from the poster.
  let tint = $state(null)
  $effect(() => {
    tint = null
    if (backdrop || color || !poster) return
    const want = poster
    sampleColor(`https://image.tmdb.org/t/p/w154${want}`).then((c) => { if (poster === want) tint = c })
  })
  const tintCss = $derived(color ? `color-mix(in srgb, ${color} 40%, transparent)` : tint ? `rgb(${tint.join(' ')} / 0.4)` : 'transparent')
</script>

<header class={['hero', { art: !!src }]} style:--tint={tintCss}>
  {#if src}
    <div class="bg" aria-hidden="true">
      {#key src}<img {src} srcset={big} sizes="100vw" alt="" class={{ on: loaded === src }} onload={() => (loaded = src)} out:fade={{ duration: duration('slow') }} {@attach fadeIn} />{/key}
      <div class="shade"></div>
    </div>
  {/if}
  <div class="inner">
    <div class="poster-box"><Poster path={poster} seed={id} {title} width={150} radius={10} size="w342" /></div>
    <div class="copy">{@render children()}</div>
  </div>
</header>

<style>
  .hero { position: relative; margin: 6px var(--gutter) 0; padding: 28px; border-radius: var(--radius-hero); background: linear-gradient(100deg, var(--tint) 0%, transparent 75%), var(--bg-surface); transition: --tint var(--dur-slow) var(--ease-out); }
  .hero.art { display: flex; align-items: flex-end; min-height: clamp(380px, 40vw, 600px); margin: 0; padding: 0 var(--gutter); border-radius: 0; background: none; isolation: isolate; }
  .bg { position: absolute; inset: 0; z-index: -1; overflow: hidden; }
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 20%; opacity: 0; transition: opacity var(--dur-slow) var(--ease-out); }
  img.on { opacity: 1; }
  /* Fades into the page, and is solid enough behind the text for 4.5:1 on any artwork. */
  .shade { position: absolute; inset: 0; background: linear-gradient(0deg, var(--bg-canvas) 0, color-mix(in srgb, var(--bg-canvas) 84%, transparent) 130px, color-mix(in srgb, var(--bg-canvas) 62%, transparent) 250px, transparent 88%), linear-gradient(90deg, color-mix(in srgb, var(--bg-canvas) 72%, transparent) 0, color-mix(in srgb, var(--bg-canvas) 55%, transparent) 560px, transparent min(1000px, 85%)); }
  .inner { display: flex; align-items: flex-end; gap: 24px; width: 100%; min-width: 0; }
  .poster-box { flex: none; border-radius: 10px; box-shadow: var(--shadow-art); }
  .copy { display: grid; gap: 8px; min-width: 0; max-width: 780px; }
  .copy :global(h1) { margin: 0; font: 700 clamp(30px, 3.6vw, 46px)/1.06 var(--font-display); letter-spacing: -0.02em; text-wrap: balance; overflow-wrap: anywhere; }
  .copy :global(p) { margin: 0; }
  @media (max-width: 720px) {
    .hero { padding: 20px; }
    .hero.art { min-height: 440px; padding-block: 0; }
    .shade { background: linear-gradient(0deg, var(--bg-canvas) 0, color-mix(in srgb, var(--bg-canvas) 90%, transparent) 210px, color-mix(in srgb, var(--bg-canvas) 78%, transparent) 300px, transparent 94%); }
    .inner { gap: 16px; }
    .poster-box :global(.poster) { width: 96px !important; }
  }
</style>
