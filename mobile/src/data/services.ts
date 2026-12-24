// Streaming offers come per plan and channel ("HBO Max Amazon Channel", "Netflix Standard with
// Ads"). Everywhere a service appears once, under the name you'd actually pay (docs/design/app-spec.html,
// One name, one date, one logo). The web's copy is app/src/lib/services.js.

const SUFFIX = /\s+(Amazon Channel|Apple TV Channel|Roku Premium Channel|Standard with Ads|Basic with Ads|with Ads|with Showtime|Premium Plus|Premium|Essential|Standard|Basic)$/i;
const RENAME: Record<string, string> = { 'Amazon Prime Video': 'Prime Video', 'Amazon Prime': 'Prime Video', 'Disney Plus': 'Disney+', 'Paramount Plus': 'Paramount+', 'Apple TV Plus': 'Apple TV+', 'MGM Plus': 'MGM+', 'AMC Plus': 'AMC+', 'Discovery Plus': 'Discovery+', fuboTV: 'Fubo' };

export type Offer = {
  provider_id?: number | null;
  provider_name?: string;
  logo_path?: string | null;
  url?: string | null;
  link?: string | null;
  on_my_services?: boolean;
};
export type Way = { name: string; logo: string | null; link: string | null; mine: boolean };
export type Service = { name: string; logo: string | null; link: string | null; mine: boolean; ways: Way[] };

/** Provider id → service name, from the rotation endpoint's provider_ids. */
export function familyMap(services: { provider_id?: number; provider_name?: string; provider_ids?: number[] }[] = []): Map<number, string> {
  const m = new Map<number, string>();
  for (const s of services) for (const id of s.provider_ids ?? [s.provider_id]) if (id != null) m.set(id, s.provider_name ?? '');
  return m;
}

/** The service an offer belongs to. */
export function serviceOf(offer: Offer, families?: Map<number, string>): string {
  const known = offer.provider_id != null ? families?.get(offer.provider_id) : undefined;
  let n = (known || offer.provider_name || '').trim();
  if (!known) for (let i = 0; i < 3 && SUFFIX.test(n); i++) n = n.replace(SUFFIX, '').trim();
  return RENAME[n] ?? n;
}

/**
 * Offers merged into services, the ones you pay for first. paid: provider ids you pay for (an
 * offer's own on_my_services counts too). The logo is the plain service's when there is one; the
 * link is of the way you pay for, else the plain one's.
 */
export function mergeServices(offers: Offer[] = [], { families, paid = [] }: { families?: Map<number, string>; paid?: readonly number[] | null } = {}): Service[] {
  const ids = new Set((paid ?? []).map(Number));
  const by = new Map<string, Service>();
  for (const o of offers) {
    const name = serviceOf(o, families);
    if (!by.has(name)) by.set(name, { name, logo: null, link: null, mine: false, ways: [] });
    const s = by.get(name)!;
    const way: Way = { name: (o.provider_name ?? '').trim(), logo: o.logo_path ?? null, link: o.url || o.link || null, mine: !!o.on_my_services || ids.has(Number(o.provider_id)) };
    const same = s.ways.find((w) => w.name === way.name);
    if (!same) s.ways.push(way);
    else {
      if (way.mine && !same.mine) same.link = way.link ?? same.link;
      same.mine ||= way.mine;
    }
  }
  for (const s of by.values()) {
    // The way you pay for, then the plain service (the shortest name).
    s.ways.sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.length - b.name.length);
    const plain = [...s.ways].sort((a, b) => a.name.length - b.name.length).find((w) => w.logo) ?? s.ways[0];
    s.logo = plain.logo;
    s.mine = s.ways.some((w) => w.mine);
    s.link = (s.ways.find((w) => w.mine) ?? plain).link;
  }
  return [...by.values()].sort((a, b) => Number(b.mine) - Number(a.mine));
}
