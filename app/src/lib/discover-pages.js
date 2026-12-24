// Discover's pages, in four groups by the question they answer. A page's id is its ?tab= in the
// address (New & upcoming is also the bare address), so links made before the groups still work.
export const GROUPS = [
  { id: 'watch', label: 'Watch next', pages: [['new', 'New & upcoming'], ['calendar', 'Episode calendar'], ['gems', 'Hidden gems'], ['elsewhere', 'Popular elsewhere']] },
  { id: 'charts', label: 'Charts', pages: [['leaderboard', 'Leaderboards'], ['netflix', 'Netflix Top 10']] },
  { id: 'people', label: 'People', pages: [['people', 'People']] },
  { id: 'insights', label: 'Insights', pages: [['trends', 'Trends'], ['patterns', 'Patterns'], ['services', 'Which services to pay for']] },
]

/** The page an address asks for; anything unknown is New & upcoming. */
export const pageOf = (tab) => (GROUPS.some((g) => g.pages.some(([id]) => id === tab)) ? tab : 'new')

export const groupOf = (page) => GROUPS.find((g) => g.pages.some(([id]) => id === page))

/** Where an arrow, Home or End key goes in a row of n tabs from tab i (it wraps); null for other keys. */
export function tabKey(key, i, n) {
  if (key === 'ArrowRight') return (i + 1) % n
  if (key === 'ArrowLeft') return (i + n - 1) % n
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  return null
}
