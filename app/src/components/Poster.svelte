<script>
  // Shared by every direction: 2:3 lock, inner hairline, deterministic placeholder.
  import { posterSrc } from '../lib/rows.js';
  import { top10Of, top10Text } from '../lib/top10now.svelte.js';
  import Top10Badge from './Top10Badge.svelte';

  /** kind + tmdbId (optional) put the Top 10 badge on titles charting in your country today;
   *  chart pages leave them out, since the chart itself says so. */
  let { path = null, title, seed = title, width = 40, size = undefined, radius = 2, kind = null, tmdbId = null } = $props();
  const top = $derived(kind && tmdbId ? top10Of(kind, tmdbId) : null);

  // Pick a TMDB width matching the rendered size (2× retina) unless the caller sets one.
  const src = $derived(posterSrc(path, size ?? (width <= 50 ? 'w92' : width <= 120 ? 'w185' : 'w342')));
  let failedSrc = $state(null); // a 404 falls back to the same placeholder as a null path

  // Fade in an image that has to load; one the browser already has (complete when it is
  // created) shows at once. The check and the listeners run in the same task, so a load can't
  // slip between them and leave the image hidden; an error shows the placeholder instead.
  let waiting = $state(null); // the src still loading, hidden until it arrives
  const fadeIn = (img) => {
    if (img.complete) return;
    const s = img.getAttribute('src');
    waiting = s;
    const done = () => { if (waiting === s) waiting = null; };
    img.addEventListener('load', done);
    img.addEventListener('error', done);
    return () => {
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      done();
    };
  };

  // Same seed → same stripe angle and initials on every render and device. No Math.random.
  const hash = $derived([...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7));
  const angle = $derived(20 + (hash % 6) * 25);
  const initials = $derived(
    title.split(/\s+/).filter((w) => /\p{L}/u.test(w[0] ?? '')).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  );
</script>

<span class="poster" style:width="{width}px" style:--r="{radius}px">
  {#if src && src !== failedSrc}
    {#key src}<img {src} alt="" loading="lazy" decoding="async" class={{ waiting: waiting === src }} onerror={() => (failedSrc = src)} {@attach fadeIn} />{/key}
  {:else}
    <span class="ph" style:--a="{angle}deg" aria-hidden="true">{initials}</span>
  {/if}
  {#if top}<span class={['badge', { small: width < 60 }]}><Top10Badge size={width < 60 ? 16 : width < 110 ? 22 : 28} title={top10Text(top)} /></span>{/if}
</span>

<style>
  .poster {
    position: relative;
    display: block;
    flex: none;
    max-width: 100%;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: var(--r);
    background: var(--bg-elevated);
    container-type: inline-size;
  }
  /* Hairline sits above the image so light posters keep an edge on light canvases. */
  .poster::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px var(--poster-hairline);
    pointer-events: none;
  }
  .badge { position: absolute; top: 5px; right: 5px; z-index: 1; }
  .badge.small { top: 2px; right: 2px; }
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: opacity var(--dur-base) var(--ease-out);
  }
  img.waiting { opacity: 0; }
  .ph {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: repeating-linear-gradient(var(--a), var(--bg-elevated) 0 5px, var(--bg-surface) 5px 10px);
    color: var(--text-muted);
    font: 600 30cqi/1 var(--font-mono);
    letter-spacing: 0.02em;
  }
</style>
