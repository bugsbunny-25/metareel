<!-- A poster tile for Discover grids: artwork linking to the title page, the name, a watchlist
     toggle, a meta line and optional extra lines (children). Titles without a TMDB ID (rare in
     JustWatch data) show without a link or toggle. kind: movie | tv. -->
<script>
  import RatingLogo from './RatingLogo.svelte'
  import Poster from './Poster.svelte'
  import Icon from './Icon.svelte'
  import { library, libKey } from '../lib/library.svelte.js'
  import { toast } from '../lib/toast.svelte.js'
  import { offersWatchlist, titleState } from '../lib/title-state.js'

  /** badgeLogo: imdb | rt | tmdb puts that source's mark before the badge (a rating). */
  let { kind, tmdbId = null, title, poster = null, meta = '', badge = '', badgeTone = '', badgeLogo = '', badgeRotten = false, children } = $props()

  const t = $derived(tmdbId ? library.get(kind, tmdbId) : null)
  const on = $derived(t?.status === 'watchlist')
  const saving = $derived(tmdbId ? library.pending.has(libKey(kind, tmdbId)) : false)
  const yours = $derived(titleState(kind, t))
  const href = $derived(tmdbId ? `#/title/${kind}/${tmdbId}` : null)

  async function toggle() {
    try {
      const now = await library.toggleWatchlist(kind, tmdbId, { title, poster_path: poster })
      toast(now ? `Added ${title} to your watchlist.` : `Removed ${title} from your watchlist.`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }
</script>

<li class="tile">
  <svelte:element this={href ? 'a' : 'div'} class="art" {href}>
    <Poster path={poster} seed={tmdbId ?? title} {title} {kind} {tmdbId} width={170} radius={10} size="w342" />
    {#if badge}<span class="badge {badgeTone}" class:logo={!!badgeLogo}>{#if badgeLogo}<RatingLogo source={badgeLogo} rotten={badgeRotten} dark height={13} />{/if}{badge}</span>{/if}
    {#if yours.started}<span class="seen" role="img" aria-label={yours.text} title={yours.text}><Icon name="check" size={12} /></span>{/if}
  </svelte:element>
  <div class="tt">
    {#if href}<a class="name" {href}>{title}</a>{:else}<span class="name">{title}</span>{/if}
    {#if tmdbId && offersWatchlist(yours)}
      <button class="mark" class:pending-write={saving} aria-pressed={on} aria-busy={saving} aria-label="{on ? 'Remove from' : 'Add to'} watchlist: {title}" title={saving ? 'Saving…' : on ? 'On your watchlist' : 'Add to watchlist'} onclick={toggle}>
        <Icon name={on ? 'bookmark-fill' : 'bookmark'} size={15} />
      </button>
    {/if}
  </div>
  {#if meta}<p class="meta">{meta}</p>{/if}
  {@render children?.()}
</li>

<style>
  .tile { display: grid; gap: 5px; align-content: start; min-width: 0; }
  .art { position: relative; display: block; border-radius: 10px; transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out); }
  a.art:hover { transform: translateY(-4px) scale(1.015); box-shadow: var(--shadow-art); }
  a.art:active { transform: translateY(-1px) scale(0.98); }
  .art :global(.poster) { width: 100% !important; }
  .badge { position: absolute; left: 8px; bottom: 8px; padding: 3px 7px; border-radius: 8px; background: rgb(0 0 0 / 0.74); color: #fff; font-size: 12px; font-weight: 700; }
  .badge.gold { color: #f5c518; }
  .badge.logo { display: inline-flex; align-items: center; gap: 5px; color: #fff; }
  .badge.new { color: var(--delta-debut); }
  .seen { position: absolute; left: 8px; top: 8px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--accent-yours); color: var(--bg-canvas); }
  .tt { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; margin-top: 4px; }
  .name { font: 700 15.5px/1.25 var(--font-display); color: inherit; text-decoration: none; }
  a.name:hover { text-decoration: underline; text-underline-offset: 3px; }
  .mark { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-muted); cursor: pointer; }
  .mark:hover { color: var(--text-primary); }
  .mark[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-yours) 20%, transparent); color: var(--accent-yours); }
  .meta { margin: 0; color: var(--text-muted); font-size: 12.5px; }
</style>
