// Half-star ratings (1–10 = ½ to 5 stars; null = unrated), shared by RatingInput's value
// and its hover preview.

/** The rating under a pointer x px into a row of stars w px wide: the half-star it is over. */
export function valueAt(x, w) {
  if (!(w > 0)) return null
  return Math.min(10, Math.max(1, Math.ceil((x / w) * 10)))
}

/** How much of star i (1–5) a rating fills, as a CSS width. */
export function fillFor(v, i) {
  if (v >= i * 2) return '100%'
  if (v === i * 2 - 1) return '50%'
  return '0%'
}

/** Which half of which star a rating ends on, for the marker under it: { star, half }. */
export function endOf(v) {
  if (!v) return null
  return { star: Math.ceil(v / 2), half: v % 2 === 0 ? 'right' : 'left' }
}

