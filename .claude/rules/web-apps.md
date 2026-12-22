---
paths:
  - "app/src/**"
  - "web/src/**"
---

Lessons from repeated bugs in the Svelte apps. Each cites where it came from.

- A response can arrive after the filter, page or user has changed. Load page data in `app/` with
  `cached` (`lib/cache.js`), which handles this. Anywhere else, including "load more", abort in the
  effect's cleanup and check `signal.aborted` before writing state; for signed-in data also compare
  `userGeneration` from before the await. (#89, #90, #98)
- An optimistic write must not be undone by a read that started before it: skip or repeat the read
  while the write is pending. Test the slow order, not only the fast one. (#93, #98)
- "Today" comes from `currentDay` (`lib/today.svelte.js`) in `app/` components that stay mounted: a
  date computed once goes stale at midnight, and a UTC date is wrong in the evening. (#83, #87)
