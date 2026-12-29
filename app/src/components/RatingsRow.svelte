<!-- A title's ratings, once per page: the number over the logo it comes from. -->
<script>
  import RatingLogo from './RatingLogo.svelte'
  import { compact } from '../lib/viz.js'

  /** r: the overview's ratings. tmdb: TMDB's score. failed: they didn't load. */
  let { r = null, tmdb = null, failed = false } = $props()
  const rt = $derived(r?.rotten_tomatoes ?? {})
  const any = $derived(r?.imdb?.rating != null || rt.critics_score != null || rt.audience_score != null || !!tmdb)
</script>

{#if failed}
  <p class="hint">Ratings didn’t load.</p>
{:else if any}
  <dl class={{ stale: r?.stale }} aria-label="Ratings">
    {#if r?.imdb?.rating != null}<div><dt><RatingLogo source="imdb" height={16} /></dt><dd class="num" title={r.imdb.votes ? `${compact(r.imdb.votes)} votes` : undefined}>{r.imdb.rating.toFixed(1)}</dd></div>{/if}
    {#if rt.critics_score != null}<div><dt><RatingLogo source="rt" rotten={rt.critics_score < 60} certified={!!rt.certified_fresh} height={18} title="Tomatometer{rt.certified_fresh ? ', Certified Fresh' : ''}" /></dt><dd class="num">{rt.critics_score}%</dd></div>{/if}
    {#if rt.audience_score != null}<div><dt><RatingLogo source="rt-audience" rotten={rt.audience_score < 60} height={18} title="Popcornmeter (audience score)" /></dt><dd class="num">{rt.audience_score}%</dd></div>{/if}
    {#if tmdb}<div><dt><RatingLogo source="tmdb" height={16} /></dt><dd class="num">{Number(tmdb).toFixed(1)}</dd></div>{/if}
    {#if r?.stale}<p>Not refreshed, last known</p>{/if}
  </dl>
{/if}

<style>
  p { margin: 0; }
  dl { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 32px; margin: 0; }
  div { display: grid; gap: 6px; justify-items: start; }
  dt { order: 2; display: flex; align-items: center; height: 18px; }
  dd { margin: 0; font: 700 24px/1 var(--font-sans); letter-spacing: -0.02em; }
  .stale dd, .stale p { color: var(--status-stale); }
  .stale p { font-size: 13px; }
</style>
