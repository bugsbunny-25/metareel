import type { paths } from '@/api/schema';
import { HIDE_ALL, type Hides, nameAfterCode } from '@/data/spoilers';
import { episodeCode, formatMoney } from '@/lib/format';

// What the widgets show, worked out in the app from GET /me/glance (widget
// code runs in an isolated runtime: no fetching, no app state, plain props).

/** A show and its next episode. Widgets drawn by an older version of the app hold only the words. */
export type UpNextRow = {
  title: string;
  line: string;
  show?: string;
  season?: number;
  episode?: number;
  /** A file the widget can read. */
  poster?: string;
  /** Ticked in the widget at this time, and not saved yet. */
  tickedAt?: string;
  /** The app has queued the tick, or was asked for it itself. */
  queued?: boolean;
};

export type UpNextProps = {
  state: 'ok' | 'empty' | 'signedOut';
  /** Up to three rows. */
  items: UpNextRow[];
  /** The next episode airing soon, e.g. "Grey's Anatomy · Thu 19 Nov". */
  airing: string;
  url: string;
};

export type BreakEvenProps = {
  state: 'ok' | 'empty' | 'signedOut';
  plan: string;
  /** e.g. "3 of 4 films this month". */
  progressLabel: string;
  /** 0..1 of the break-even count this month. */
  progress: number;
  /** e.g. "Saved $42.10 so far" or "Paid $12.00 more than tickets". */
  balance: string;
  url: string;
};

export type Glance = paths['/api/v1/me/glance']['get']['responses'][200]['content']['application/json'];

export const SIGNED_OUT_UP_NEXT: UpNextProps = { state: 'signedOut', items: [], airing: '', url: 'metareel:///' };
export const SIGNED_OUT_BREAK_EVEN: BreakEvenProps = {
  state: 'signedOut',
  plan: '',
  progressLabel: '',
  progress: 0,
  balance: '',
  url: 'metareel:///',
};

function day(date: string | null | undefined): string {
  const m = date && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return '';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function upNextProps(g: Glance, hides: Hides = HIDE_ALL): UpNextProps {
  const items = (g.up_next ?? []).slice(0, 3).map((e) => ({
    title: e.show_title ?? '',
    line: `${episodeCode(e.season_number, e.episode_number)}${nameAfterCode(e, hides) ? ` · ${nameAfterCode(e, hides)}` : ''}`,
    show: e.tmdb_id,
    season: e.season_number,
    episode: e.episode_number,
  }));
  const a = g.next_airing;
  const airing = a ? `${a.show_title ?? ''} ${episodeCode(a.season_number, a.episode_number)} · ${day(a.air_date)}` : '';
  const first = g.up_next?.[0]?.tmdb_id ?? a?.tmdb_id;
  return {
    state: items.length || airing ? 'ok' : 'empty',
    items,
    airing,
    url: first ? `metareel:///show/${first}` : 'metareel:///tv',
  };
}

/** Ticks made in the widget that the app hasn't queued yet. */
export function newTicks(p: UpNextProps | null | undefined): Required<Pick<UpNextRow, 'title' | 'show' | 'season' | 'episode' | 'tickedAt'>>[] {
  return (p?.items ?? []).flatMap((r) =>
    r.tickedAt && !r.queued && r.show && r.season != null && r.episode != null
      ? [{ title: r.title, show: r.show, season: r.season, episode: r.episode, tickedAt: r.tickedAt }]
      : [],
  );
}

export function breakEvenProps(g: Glance): BreakEvenProps {
  const s = g.subscription;
  if (!s) return { state: 'empty', plan: '', progressLabel: '', progress: 0, balance: '', url: 'metareel:///subscriptions' };
  const watches = s.watches_this_month ?? 0;
  const target = s.break_even_watches ?? 0;
  const saved = s.saved_minor ?? 0;
  const currency = s.currency ?? 'USD';
  return {
    state: 'ok',
    plan: s.plan ?? '',
    progressLabel: target ? `${watches} of ${target} films this month` : `${watches} film${watches === 1 ? '' : 's'} this month`,
    progress: target ? Math.min(1, watches / target) : 0,
    balance: saved >= 0 ? `Saved ${formatMoney(saved, currency)} so far` : `${formatMoney(-saved, currency)} more than tickets so far`,
    url: 'metareel:///subscriptions',
  };
}
