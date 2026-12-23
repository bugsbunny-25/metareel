# Watched state

Every screen says the same thing about where the user stands with a title, in words and not only an
icon. The logic is in one place per app: `mobile/src/data/title-state.ts` and `app/src/lib/title-state.js`.
Change both together, with their tests. Never write a new check of `watch_count` or `status` in a screen.

| State | Words (orange, "your own") |
| --- | --- |
| Film seen | ✓ Watched · ★★★★ · 12 Nov; "Watched twice", "Watched 3 times" |
| Show part-way | Watching · 17 of 18; "On hold" or "Dropped" when the user chose that |
| Show with nothing aired left | ✓ Watched · all 18 |
| On the watchlist | On your watchlist |
| Seen and on the watchlist | ✓ Watched twice · to see again |
| None of these | Nothing |

- **The watchlist button** appears only on a title not started, or one already on the watchlist.
- **A watched title's page** has "Log again" first. "Add to watchlist to see again" is in the ••• menu,
  because rewatching is rare and a second visible button is easy to confuse with "Log again".
- **Search never hides** a watched title.
- **A queued log or tick counts at once** on the phone; its count follows when it is sent.
- **Leaving the watchlist** gives a watched title back "completed" or "watching"
  (`RemoveFromWatchlist` in `internal/service/tracking.go`).
- **Known gap:** a title marked completed with no watch logged loses that status if it is put on the
  watchlist and taken off. Fixing it needs a new column; left out on purpose.
