---
paths:
  - "mobile/src/**"
---

Lessons from repeated bugs in the mobile app. Each cites where it came from.

- Work that outlives an await (outbox flush, timer, search, cache write) can finish after sign-out
  or for the next account. Compare the account generation from before the await, as
  `auth/session.tsx` does, and clear new per-account data in `clearUserData`. (#83, #87, #89)
- Offline, a query with no data is `paused`, not `isError`: a screen that checks only `isError`
  spins forever. Show Retry for both. A 404 is neither; it means "not found". (#84, #87, #89)
- Pad the left inset as well as the right, and take both off a grid's width: `useRootSideInsets`.
  Landscape phones and iPad split view show the mistake. (#84, #87, #89)
