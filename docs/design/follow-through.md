# Follow-through motion

What happens after an action: the control answers at once, the result plays in place, and refreshed
data settles without a jump. [docs/motion.md](../motion.md) holds the general rules and wins on any
conflict, apart from the short holds it lists as an exception.

Per screen: [phone](screens-mobile.md), [web and admin](screens-web.md).

## Patterns

Easing out is `cubic-bezier(.22, 1, .36, 1)`, in is `cubic-bezier(.4, 0, 1, 1)`. Nothing moves for longer
than 320 ms. With Reduce Motion each pattern is a plain fade with the same words and states.

- **P1 Draw** (260 ms ease-out). A tick or bookmark draws itself. The stroke draws from start to
  end while the control settles from 0.9 to 1. The control has a dashed outline until the server
  confirms.
- **P2 Fill** (320 ms ease-out). A bar moves to its new value. Progress, break-even and rating
  bars slide to the new value. They never animate from zero when a page loads.
- **P3 Roll** (200 ms out, 320 ms in). Old text rolls out, new text rolls in. For text that
  changes in place: next episode, button label, counts. It moves 18 px for a line and 9 px for a
  number, up when a value goes forward and down when it reverts.
- **P4 Leave and close** (170 ms out, 320 ms close). A finished row leaves, the gap closes. The
  row slides 28 px and fades. The rows below then slide up together. Nothing is staggered.
- **P5 Arrive** (320 ms shift, 240 ms fade). A new item opens its own space. Neighbours slide
  aside first; the item then fades in from 0.96 scale, 90 ms later.
- **P6 Sheet hand-off** (200 ms down). The sheet closes at once, the row carries the result. On the phone and the web. The row it came from shows the tick and your rating while it saves.
- **P7 Put back** (200 ms). A failed change reverts in place. The control returns to its earlier
  state, and the line under it says "! Didn't save. Retry". Icon, words and colour all change.
- **P8 Settle** (200 ms cross-fade). Refreshed data changes without a jump. When a refetch lands,
  only the values that changed animate. Rows keep their identity and the scroll position holds.
- **P9 Overlay notice** (220 ms in, 160 ms out). "Waiting to sync" and toasts float. Notices sit
  above the tab bar instead of pushing the list down.
- **P10 Hold** (none, dimmed after 250 ms). Filters, sorting and paging swap without moving. Rule
  7 in motion.md gives frequent actions no motion. So the old list simply stays until the new one
  is ready. No blank page, no spinner in between.

## Saving, saved and failed

| State | What shows | Spoken |
| --- | --- | --- |
| Saving | Drawn tick, dashed outline, "Watched" | "S01 E04 marked watched" |
| Waiting over 1.2 s | The row says "Watched · waiting to sync"; one floating line gives the total | The floating line, once |
| Saved | The next episode rolls in | Nothing more |
| Refused | The row goes back to how it was and says "! Didn't save. Retry" | "Didn't save. Retry is available." |

Haptics on the phone: light success once when the app accepts the change, error when the server
refuses it, a selection tick per half star. None for rolling text, closing gaps or navigation.

## Holds

- 280 ms on a drawn tick, so a fast reply doesn't cut it off; 700 ms on a logged film, to read the stars.
- 650 ms on "All caught up" before a finished show leaves.
- A hold never blocks a tap anywhere else, or a second tick.

## Building it

- **Order:** shared patterns; phone TV and Movies; other phone screens; web; admin.
- **Phone patterns:** the drawn tick, rolling text and rolling number are shared components beside
  `mobile/src/components/Media.tsx`, with timings in `mobile/src/lib/motion.ts`.
- **Phone lists:** rows that leave and close up need Reanimated's list layout animation, which needs a
  flat list. `mobile/src/layout/CollectionScreen.tsx` uses sections, so that changes first.
- **Phone saving:** pending comes from the outbox, never the query cache. `mobile/src/offline/settle.ts`
  refetches only what a change affects; `mobile/src/components/OutboxBanner.tsx` moves out of the list.
- **Web:** single marks (`app/src/pages/TV.svelte`) and new logs (`app/src/components/LogWatch.svelte`)
  show at once and are put back on failure, with no page reload. Bulk marks, edits and deletes wait.

## Done when

- Tests cover saved, refused, offline and slow replies; a double tap marks once; a failed change
  leaves nothing in the cache; what is spoken; and where focus goes after a row leaves.
- It was seen in a browser and on iPhone and Android, with Reduce Motion on and off, on a long list.
