# Follow-through motion

What happens after an action: the control answers at once, the result plays in place, and refreshed
data settles without a jump. [docs/motion.md](../motion.md) holds the general rules and wins on any
conflict, apart from the short holds it lists as an exception.

The phone, the web app and the admin console are built. A screen without motion today was left still on
purpose, and gets none without the owner's approval.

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

## Decisions made while building

- The bar moves at the tap; counts and the next episode wait for the reply, so a number is never wrong.
- "Up to here" shows a dashed ring with no tick until the reply. Episodes watched before stay as they are.
- A solid ring never says "waiting", even if the write is still leaving the queue.
- The floating line counts every waiting change, also those whose row is on screen. For a refused one it
  appears only when less than half of its row is on screen.
- **A log waiting to sync has its own diary row,** keyed by `client_key` before and after it is saved, and
  filed by the server's rule: the local day the watch started, not the day it ended.
- **A list with more than four changes at once just swaps.** Moving many rows is noise, not follow-through.
- **A page under a sheet plays its changes when it is back in view** (`useWhileFocused`), and the sheet
  leaves before the app refetches, or that work holds it on screen.
- **On the web, Home's Up next rolls only the next episode:** it has no bar and no counts to move.
- **Settings chips dim while they save, with no spinner:** a spinner line pushed the cards below down.
- **On larger windows** the log sheet is a panel on the right, so it slides sideways.
- **The admin console waits for the server.** Most of its changes are not undoable by a tap, so nothing shows
  before the reply. A changed value fades in place of the row flash it had before.
- **Widgets and Now showing** update with the system's own transition. We add none.

## Building it

- **Phone patterns, ready to reuse:** `Drawn.tsx`, `Roll.tsx`, `SaveLine.tsx`, `Stale.tsx`,
  `WatchlistButton.tsx`, `MoreText.tsx` and `Settle` (`Skeleton.tsx`) in `mobile/src/components/`;
  timings in `mobile/src/lib/motion.ts`. `useFollow` (`mobile/src/lib/follow.ts`) holds a list back
  while a tick or a finished row plays.
- **Phone lists:** `useListChanges` (`mobile/src/lib/list-changes.ts`) says which rows leave, arrive and
  move. Draw them with `MotionCell` in a FlatList, or `FoldRow` in a card that grows and shrinks.
- **A box with an animated height needs `overflow: 'scroll'`.** With `'hidden'`, Yoga measures the content
  no taller than the box, so it never opens. Tests have no layout and don't show it.
- **Phone saving:** pending comes from the outbox, never the query cache: find a control's write with
  `mobile/src/offline/writes.ts` and its state with `save-state.ts`.
- **Text rolls by a shared value, not an entering animation.** Those start late on a busy screen, and
  until then both the old and the new text are invisible.
- **Web patterns, ready to reuse:** `Mark`, `Roll`, `RollCounts`, `SaveError` and `Bookmark` in
  `app/src/components/`; `leave`, `arrive`, `settle` and `easeHeight` in `app/src/lib/motion.js`;
  `ListMotion` (`list-motion.svelte.js`) says when a list may play them. `Held` (`held.svelte.js`) keeps the
  old result while a filter loads, together with what it was asked for, so its labels never describe the new one.
- **Web saving:** a mark or a new log shows at once and is put back on failure, with no page reload
  (`bookmark.js`, `log-watch.js`, `show-queue.svelte.js`). Bulk marks, edits and deletes wait for the reply.
- **Admin (`web/`):** its own small copy, `Roll`, `JobIcon` (a job button's icon, a spinner after 200 ms) and
  `PagedList` with `listMotion` (`web/src/lib/list.svelte.js`). `Roll settle` cross-fades a value that
  refreshed by itself; without it, a value you edited rolls. A row with a detail row under it is its own `<tbody>`.
- **Rows that make room don't wait for a leaving row,** only rows that close its gap do. Otherwise a new row
  lies on top of the next one when another drops off the end of a full page.
- **`$effect` doesn't run in the web tests** (they compile for the server): call the load function directly.

## Done when

- Tests cover saved, refused, offline and slow replies; a double tap marks once; a failed change
  leaves nothing in the cache; what is spoken; and where focus goes after a row leaves.
- It was seen in a browser and on iPhone and Android, with Reduce Motion on and off, on a long list.
