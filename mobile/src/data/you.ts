import type { components } from '@/api/schema';

// What the You page says (docs/design/app-spec.html). The web's copy is in app/src/pages/You.svelte.

type Stats = components['schemas']['DetailedStats'];
type Plan = { active?: boolean; break_even_watches?: number | null; months?: { watches?: number }[] };

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

/** "9 days 3 hours". */
function long(minutes: number): string {
  const h = Math.round(minutes / 60);
  const days = Math.floor(h / 24);
  return [days ? plural(days, 'day') : '', h % 24 || !days ? plural(h % 24, 'hour') : ''].filter(Boolean).join(' ');
}

/** "This year: 168 episodes, 46 films, 9 days 3 hours. 12 days in a row." */
export function yearSentence(s: Pick<Stats, 'this_year' | 'this_year_episodes' | 'this_year_movies' | 'streak'>): string {
  const parts = [s.this_year_episodes ? plural(s.this_year_episodes, 'episode') : '', s.this_year_movies ? plural(s.this_year_movies, 'film') : ''].filter(Boolean);
  if (!parts.length) return 'Nothing logged this year yet.';
  const minutes = s.this_year?.minutes ?? 0;
  if (minutes >= 60) parts.push(long(minutes));
  const streak = s.streak?.current ?? 0;
  return `This year: ${parts.join(', ')}.${streak >= 2 ? ` ${streak} days in a row.` : ''}`;
}

/** The first active cinema plan that hasn't paid for itself this period, or null. */
export function planToPayOff(plans: Plan[]): { need: number; done: number } | null {
  for (const p of plans) {
    const need = p.break_even_watches ?? 0;
    const done = p.months?.[p.months.length - 1]?.watches ?? 0;
    if (p.active && need && done < need) return { need, done };
  }
  return null;
}
