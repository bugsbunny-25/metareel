# Tonight opens with one answer (N1)

Phone only. One card at the top says what to watch, and why it was picked. Built in
`mobile/src/data/lead.ts` (the picks) and `mobile/src/components/LeadCard.tsx`.

- **The order:** a film now showing; episodes that aired in the last 2 days; the show ticked most
  recently; watchlist films on a service you pay for. With nothing to suggest there is no card, and
  Up next comes first.
- **"Something else" never repeats in one visit,** and goes away on the last pick. A visit ends when the
  app was in the background for 30 minutes.
- **The card holds on to its pick.** Refreshed data never swaps it under a finger; only a title that
  starts showing goes ahead. Until the first read after opening it may change, because what the phone
  kept can be a day old.
- **A film now showing has Stop in place of "Something else":** what you're watching is the answer, and
  three buttons don't fit a small phone. Stopping it brings the next pick.
- **Log is always one word,** also for an episode: the line above says which. Its spoken label is full.
- **Your log shows on the card** (tick and stars) before the next pick rolls in. Late facts, such as a
  score, just appear.
- **The card never gets shorter,** so nothing below moves. It is a little taller than first drawn (232, not 214), so a
  two-line name keeps the reason off the bright part of the artwork.
- A show can be on the card and in Up next at once. Taking it out of Up next would move the page.
- **Use `ArtworkFade` for text on artwork.** It is a gradient style; an SVG keeps its first height when its
  box grows.
