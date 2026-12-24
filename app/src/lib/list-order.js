// Putting a list in another order for good ("Sort by"), and moving one title in it. The phone's
// copy is mobile/src/data/list-order.ts.
export const LIST_SORTS = [['release', 'Release date'], ['title', 'Title'], ['short', 'Shortest first'], ['rated', 'Best rated'], ['added', 'Date added']]
const last = Number.MAX_SAFE_INTEGER
const BY = {
  release: (a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'),
  title: (a, b) => (a.title ?? '').localeCompare(b.title ?? ''),
  short: (a, b) => (a.runtime || last) - (b.runtime || last),
  rated: (a, b) => (b.imdb_rating ?? -1) - (a.imdb_rating ?? -1),
  added: (a, b) => (a.added_at ?? '').localeCompare(b.added_at ?? ''),
}
export const sortTitles = (titles, by) => [...titles].sort(BY[by])

/** The list with the title at `from` moved to `to`. */
export function moved(titles, from, to) {
  if (from === to || from < 0 || to < 0 || to >= titles.length) return titles
  const out = [...titles]
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}
