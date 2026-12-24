# Motion and perceived speed

The rules for movement, feedback and loading states in `app/`, `web/` and `mobile/`. In priority
order; when two conflict, the earlier one wins. What each screen does, and patterns
P1 to P10, are in the design spec ([design/app-spec.html](design/app-spec.html), as text: `make design-spec`).

1. Never lose or misstate the user's data. Pending, saved and failed look different, by more than colour.
2. Acknowledge every action at once.
3. Don't move what the user is reading or about to tap. Reserve space for late content.
4. Don't make the user wait for decoration.
5. Keep the user's place on Back, tab switches and refreshes.
6. Motion explains a change. If it explains nothing, leave it out.
7. Frequent actions get less motion: keyboard navigation, filtering, sorting and paging have none.
8. Dark, artwork-led, quiet. No bounces, confetti or looping ambient effects.

## Timing

Durations and curves are the `--dur-*` and `--ease-*` tokens in `app/src/tokens.css`; mobile's copy
is generated (`npm run gen:theme`). Springs are only for what a finger is driving, and the chosen star.

| Situation | Behaviour |
| --- | --- |
| Tap or click | Pressed state at once, result within 100 ms where it is safe to show it |
| Submitting | Disable at once; spinner after about 200 ms |
| Loading, nothing cached | Nothing for about 250 ms, then a skeleton shaped like the result |
| Loading, cached | Show the cache, refresh quietly |
| Queued write (mobile) | The control shows pending; its row and a floating line say so after 1.2 s or a failed attempt |
| Rejected write | Put the control back at once, with Retry and Discard beside it |
| Over 10 s | Say what is happening and offer a way out |

These are starting values, not research findings. Never add a minimum display time, except the short
holds in the design spec: 280 ms on a drawn tick (700 ms on a
logged film) and 650 ms on "All caught up". They never block another tap.

## Rules

- Animate `transform` and `opacity`. Enter from `scale(0.96–0.98)`, never from 0.
- Motion never blocks input, and entrances don't replay on Back or for cached content.
- No staggered list entrances.
- Web: update idempotent writes optimistically, restore on error and say so. Bulk marks and deletes
  wait for the reply.
- Mobile: derive pending state from the outbox. Don't patch the query cache; it is persisted, so a
  failed write would survive.
- Haptics mark outcomes and value changes, never navigation. Use `mobile/src/lib/haptics.ts`:
  Android throws for effects its version doesn't support.
- Undo must never delete more than the action added. "Up to here" and bulk marks have no Undo,
  because unmarking also deletes earlier watches. What it does cover: `make design-spec S=Undo`.

## Parts to build with

Reuse these; don't write a second version.

- **Phone:** `Drawn`, `Roll`, `SaveLine`, `Stale`, `WatchlistButton`, `MoreText` and `Settle` (`Skeleton.tsx`)
  in `mobile/src/components/`, timings in `mobile/src/lib/motion.ts`. `useFollow` holds a list back while a
  tick or a finished row plays; `useListChanges` says which rows leave, arrive and move, drawn with
  `MotionCell` in a FlatList or `FoldRow` in a card.
- **Phone saving:** find a control's write with `mobile/src/offline/writes.ts` and its state with `save-state.ts`.
- **Web:** `Mark`, `Roll`, `RollCounts`, `SaveError` and `Bookmark` in `app/src/components/`; `leave`, `arrive`,
  `settle` and `easeHeight` in `app/src/lib/motion.js`; `ListMotion` says when a list may play them. `Held`
  keeps the old result with what it was asked for, so its labels never describe the new one.
- **Admin:** `Roll`, `JobIcon` and `PagedList` with `listMotion` (`web/src/lib/list.svelte.js`). A row with a
  detail row under it is its own `<tbody>`.

What went wrong before:

- A box with an animated height needs `overflow: 'scroll'`. With `'hidden'`, Yoga measures the content no
  taller than the box, so it never opens. Tests have no layout and don't show it.
- Text rolls by a shared value, not an entering animation: those start late on a busy screen, and until
  then both texts are invisible.
- A sheet leaves before the app refetches, or that work holds it on screen.
- Rows that make room don't wait for a leaving row; only rows that close its gap do.
- Text on artwork uses `ArtworkFade`, a gradient style: an SVG keeps its first height when its box grows.
- `$effect` doesn't run in the web tests (they compile for the server): call the load function directly.

## Reduced motion

- CSS transitions on the web are turned off globally, but Svelte's `transition:` and `animate:` are
  not covered: read `prefersReducedMotion.current`.
- Reanimated's `withTiming`, `withSpring` and layout animations follow the system setting. Its CSS
  transitions don't (4.8.1): use `useReduceMotion` from `mobile/src/lib/motion.ts`.

## Accessibility

WCAG 2.2 AA. Announce optimistic changes and rollbacks; `aria-busy` on loading regions; focus moves
to the new page and returns to the opener; every gesture has a button or accessibility action;
targets are at least 44 pt; nothing with a fixed height that clips large text.

## Posters that move between screens

The app's posters move between a list and the title page with Reanimated's shared element
transitions (since Expo SDK 59, which brought Reanimated 4.8): `usePosterTag`, `PosterBoundary` and
`PosterImage`. On iOS the poster follows a swipe back. Rules that keep it working:

- The tag names the rail as well as the title, so the same title in two rails moves only once.
- The title page must draw its poster on the first frame, from the route's params.
- The image itself is the shared view, with `allowDownscaling` off. With it on, Android reloads the
  image at each size of the move and the poster goes blank on the way back.

Expo Router's zoom transition is still alpha and iOS only. Look again at the next Expo SDK upgrade.

To compare before and after a change, measure on a production build with a filled account and an added
delay of 150 ms. Targets: LCP under 2.5 s, INP under 200 ms, layout shift under 0.1. LCP and INP were never measured.
