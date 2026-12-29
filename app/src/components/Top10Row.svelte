<!-- Top 10 row. Artwork-led, 64px: the change first (green up, red down, blue New), then the
     rank numeral with the poster over its edge (as on Home's rail), serif titles, a 14-day trend, days, IMDb, RT (tan when stale) and origin. Your titles (anything in
     your library) get an orange wash with an orange edge, rank and trend line. -->
<script>
  import { dayLabel } from '../lib/dates.js'
  import { chartRow, moveLabel, changeText, isYours, stars } from '../lib/rows.js'
  import { offersWatchlist, titleState } from '../lib/title-state.js'
  import { library, libKey } from '../lib/library.svelte.js'
  import Poster from './Poster.svelte'
  import Icon from './Icon.svelte'
  import Mark from './Mark.svelte'
  import Spark from './Spark.svelte'
  import Numeral from './Numeral.svelte'

  let { entry, onlog, onwatchlist } = $props()

  const r = $derived(chartRow(entry))
  const yours = $derived(titleState(r.kind, entry.state))
  const onList = $derived(yours.onWatchlist)
  const saving = $derived(entry.item?.tmdb_id ? library.pending.has(libKey(r.kind, entry.item.tmdb_id)) : false)
  const mine = $derived(isYours(entry.state))
  const score = (key) => r.scores.find((s) => s.key === key)
  const owner = (o) => (o ? o.charAt(0).toUpperCase() + o.slice(1) : '')
  const change = $derived(changeText(r.move))
  const meta = $derived(r.kind === 'tv' ? (r.season ? `TV · Season ${r.season}` : 'TV') : 'Film')
</script>

<tr class={{ mine }}>
  <td class="move"><span class="chg {r.move.type}" aria-hidden="true">{change}</span><span class="sr">{moveLabel(r.move, r.prev)}</span></td>
  <td class="rank">
    <span class="pair">
      <Numeral value={r.rank} {mine} weight={1.5} label="Number {r.rank}" />
      <svelte:element this={r.href ? 'a' : 'span'} href={r.href} class="art" tabindex="-1" aria-hidden="true">
        <Poster path={r.poster} seed={r.seed} title={r.name} width={40} radius={5} size="w185" />
      </svelte:element>
    </span>
  </td>
  <td class="title">
    <svelte:element this={r.href ? 'a' : 'span'} href={r.href} class="link">
      <span class="text">
        <span class="name">{r.name}</span>
        <span class="meta">
          {meta}{#if r.offChart}<span class="note">{' · '}on the {r.category === 'tv_shows' ? 'TV' : 'movie'} chart</span>{/if}
          {#each r.flags as f}<span class="flag {f.type}">{' · '}{f.type === 'arrived' ? 'New on' : 'Left'} {f.provider} <time datetime={f.date}>{dayLabel(f.date)}</time></span>{/each}
        </span>
      </span>
    </svelte:element>
  </td>
  <td class={['trend hn', { hl: mine }]}><Spark ranks={entry.hist} width={76} height={22} label="Rank over the last 14 days" /></td>
  <td class="num right hn">{r.days}</td>
  <td class={['num right hn', { stale: r.stale }]}>{score('imdb')?.value ?? '–'}</td>
  <td class={['num right hn', { stale: r.stale }]}>{score('rt') ? `${score('rt').value}%` : '–'}</td>
  <td class="origin hn" title={r.origin ? `${r.origin.owner} · ${r.origin.reason}` : 'No TMDB metadata yet'}>
    {#if r.origin?.key === 'original'}<span class="pill strong">{owner(r.origin.owner) || 'Service'} original</span>
    {:else if r.origin?.key === 'licensed'}<span class="pill">Licensed{r.origin.owner ? ` · ${owner(r.origin.owner)}` : ''}</span>
    {:else if r.origin?.key === 'in_house'}<span class="pill">In-house</span>
    {:else}<span class="muted">–</span>{/if}
  </td>
  <td class="me">
    <span class="actions">
      {#if yours.started}
        <span class="seen" role="img" aria-label={yours.text} title={yours.text}>
          {#if yours.watched}<Icon name="check" size={13} />{/if}<span aria-hidden="true">{yours.watched ? stars(entry.state?.rating) || 'Watched' : yours.short}</span>
        </span>
      {/if}
      {#if r.href && offersWatchlist(yours)}
        <button class={['round', { on: onList, 'pending-write': saving }]} aria-pressed={onList} aria-busy={saving} title={saving ? 'Saving…' : onList ? 'On your watchlist' : 'Add to watchlist'}
          aria-label="{onList ? 'Remove' : 'Add'} {r.name} {onList ? 'from' : 'to'} watchlist" onclick={() => onwatchlist(entry)}>
          <Mark name="bookmark" on={onList} live={saving} size={15} />
        </button>
      {/if}
      {#if r.href}
        <button class="round" title="Log a watch" aria-label="Log a watch of {r.name}" onclick={() => onlog(entry)}><Icon name="plus" size={15} /></button>
      {/if}
    </span>
  </td>
</tr>

<style>
  /* Your titles: an orange wash across the row with an orange leading edge; it stays on hover. */
  /* The wash fades in when a title becomes yours. */
  td { transition: background-color var(--dur-base) var(--ease-out), box-shadow var(--dur-base) var(--ease-out); }
  tr.mine td { background: var(--wash-yours); }
  tr.mine td:first-child { border-radius: 12px 0 0 12px; box-shadow: inset 3px 0 0 var(--accent-yours); }
  tr.mine td:last-child { border-radius: 0 12px 12px 0; }
  td { height: 64px; padding: 0 10px; vertical-align: middle; color: var(--text-primary); font: 400 14px/20px var(--font-sans); white-space: nowrap; }
  tr:hover td { background: var(--bg-elevated); }
  tr:hover td:first-child { border-radius: 12px 0 0 12px; }
  tr:hover td:last-child { border-radius: 0 12px 12px 0; }
  tr.mine:hover td { background: var(--wash-yours-hover); }
  tr:not(:first-child) td:not(.rank):not(.move) { box-shadow: inset 0 1px 0 var(--border-subtle); }
  .right { text-align: right; }

  .move { width: 52px; padding-right: 0; }
  .move .chg { font-size: 14.5px; }
  /* The Home rail's pairing: the numeral, right-aligned so the posters line up, under the
     poster's left edge. */
  .rank { width: 92px; padding-left: 0; font-size: 64px; }
  .pair { display: flex; align-items: center; justify-content: flex-end; }
  .pair :global(.numeral) { margin-right: -5px; }
  .art { position: relative; display: block; line-height: 0; }

  .title { width: 100%; max-width: 0; }
  .link { display: flex; align-items: center; min-width: 0; color: inherit; text-decoration: none; }
  .text { display: grid; min-width: 0; }
  .name { overflow: hidden; text-overflow: ellipsis; font: 600 16px/21px var(--font-display); }
  a.link:hover .name { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; }
  .meta { overflow: hidden; text-overflow: ellipsis; color: var(--text-muted); font-size: 12.5px; line-height: 17px; }
  .note { color: var(--text-primary); }
  .flag.left { color: var(--delta-down); }
  .flag.arrived { color: var(--delta-up); }

  .trend { width: 88px; color: var(--text-muted); }
  .trend.hl { color: var(--accent-yours); }
  .stale { color: var(--status-stale); }
  .pill.strong { color: var(--text-primary); }
  tr:hover .pill, tr.mine .pill { background: var(--bg-surface); }

  .me { width: 1%; }
  .actions { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
  .round {
    display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%;
    background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; transition: transform var(--dur-fast) var(--ease-out);
  }
  tr:hover .round { background: var(--bg-surface); }
  .round:hover { transform: scale(1.06); }
  .round.on { background: var(--accent-yours); color: var(--bg-canvas); }
  .seen { display: inline-flex; align-items: center; gap: 5px; padding-right: 2px; color: var(--accent-yours); font-size: 13px; letter-spacing: 0.04em; }

  @container top10 (max-width: 560px) { td { padding-inline: 6px; } .move { width: 44px; } .rank { width: 78px; font-size: 50px; } }
  .link:focus-visible, button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
</style>
