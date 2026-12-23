# Follow-through on each web page

Read only the page you're changing. The patterns (P1 to P10) are in [follow-through.md](follow-through.md).
A page that isn't here gets no new motion. Remove a page's section when its motion ships.

## User app

### Home

`app/src/pages/Home.svelte`

- **Tap the tick.** The tick draws and the bar fills. When the reply lands, the next episode rolls
  into the same row and the counts roll down. (P1, P2, P3)
- **Tap Watchlist.** The bookmark fills and the label rolls to "On watchlist" at once. (P1, P3)
- **Change the Top 10 scope.** The old content stays, dimmed after 250 ms, until the new is ready,
  then swaps with no movement. (P10)

### Top 10

`app/src/pages/Charts.svelte`

- **Bookmark a row.** The bookmark fills and the row's tint fades in. (P1, P8)
- **Change the day.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### TV: To watch

`app/src/pages/TV.svelte`

- **Press Watched.** No wait and no page reload: the button draws its tick, the bar fills and the
  next episode rolls in. (P1, P2, P3)
- **A show moves group.** The row slides there; group counts and tiles roll. (P4, P5, P3)

### TV: grid

`app/src/pages/TV.svelte`

- **Return from an episode.** Badge rolls and bar fills on that poster. (P2, P3)

### TV: Upcoming

`app/src/pages/TV.svelte`

- **Change the range.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### Movies: To watch

`app/src/pages/Movies.svelte`

- **Log a film.** The dialog closes at once; the row shows tick and stars, then leaves. (P6, P1,
  P4)
- **Sort.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps with no
  movement. (P10)

### Movies: Upcoming

`app/src/pages/Movies.svelte`

- **Switch tabs.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

### Film or show page

`app/src/pages/Title.svelte`

- **Tap Watchlist.** The bookmark fills and the label rolls to "On watchlist" at once. (P1, P3)
- **Log a watch.** The dialog closes at once; "Watched ★★★★" rolls in beside the buttons. (P6, P3)

### Episodes

`app/src/pages/Show.svelte`

- **Tick an episode.** Tick draws, its square fills, the numbers roll. (P1, P2, P3)
- **Mark a season.** Waits for the reply, then all ticks draw together. No Undo. (P1)

### Episode

`app/src/pages/Episode.svelte`

- **Mark watched.** Label rolls to "Watched 1×"; Your watches opens a line. (P3, P5)

### Person

`app/src/pages/Person.svelte`

- **Bookmark a film.** Fills in place; the two counts roll. (P1, P3)

### Diary

`app/src/pages/Diary.svelte`

- **A new watch.** Its row opens in place and that day's square fills. (P5, P2)
- **Delete.** Asks first; then the row leaves. (P4)

### Watch

`app/src/pages/Watch.svelte`

- **Save an edit.** Changed lines roll. (P3)

### Collection

`app/src/pages/Collection.svelte`

- **Add a disc.** The case opens its slot; totals roll. (P5, P3)

### Disc

`app/src/pages/Disc.svelte`

- **Save your copy.** Values roll in place. (P3)

### You

`app/src/pages/You.svelte`

- **Return after logging.** Only changed numbers roll. (P3)

### Detailed stats

`app/src/pages/StatsDetailed.svelte`

- **Change period.** Bars move over 320 ms. (P2)

### Year in review

`app/src/pages/Stats.svelte`

- **Change year.** Bars move and numbers roll. (P2, P3)

### Library

`app/src/pages/Library.svelte`

- **Change a status in the menu.** The label under the poster rolls; if the filter hides it, the
  tile leaves and the grid closes. (P3, P4)

### Watchlist

`app/src/pages/Watchlist.svelte`

- **Remove.** The row leaves and the tile counts roll. (P4, P3)

### Discover: New and upcoming

`app/src/pages/discover/Releases.svelte`

- **Bookmark.** Fills in place. (P1)
- **Change a filter.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### Discover: Episode calendar

`app/src/pages/discover/Calendar.svelte`

- **Bookmark a show.** The row's tint fades in. (P1, P8)

### Discover: Hidden gems

`app/src/pages/discover/Gems.svelte`

- **Bookmark.** Fills in place. (P1)

### Discover: Popular elsewhere

`app/src/pages/discover/Elsewhere.svelte`

- **Change a filter.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### Discover: Leaderboards

`app/src/pages/discover/Leaderboards.svelte`

- **Change a filter.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### Discover: People

`app/src/pages/discover/People.svelte`

- **Change a filter.** The old content stays, dimmed after 250 ms, until the new is ready, then
  swaps with no movement. (P10)

### Discover: Netflix Top 10

`app/src/pages/discover/NetflixTop10.svelte`

- **Change week.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

### Discover: Trends

`app/src/pages/discover/Trends.svelte`

- **Change range.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

### Discover: Patterns

`app/src/pages/discover/Patterns.svelte`

- **Change range.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

### Discover: Which services to pay for

`app/src/pages/discover/Services.svelte`

- **Toggle a service you pay for.** The advice text rolls, because it is the answer. The ranked
  list swaps in place. (P3, P10)

### Settings

`app/src/pages/Settings.svelte`

- **Save.** The button label rolls to "Saved" and back after 2 s. (P3)
- **Delete a plan or session.** Asks first; then the row leaves. (P4)

### Import

`app/src/pages/Import.svelte`

- **While it runs.** The real progress bar moves. Never a made-up percentage. (P2)

### Sign in

`app/src/pages/Login.svelte`

- **Sign in.** Home cross-fades in. (P8)

### Dialog: Log a watch

`app/src/components/LogWatch.svelte`

- **Press Log watch.** Closes at once for a new watch. An edit still waits. (P6)
- **Failure.** Your entry is kept; Retry reopens the dialog filled in. (P7)

### Dialog: More details

`app/src/components/LogWatch.svelte`

- **Open a section.** Opens over 200 ms. (P8)

### Search

`app/src/components/SearchPalette.svelte`

- **Bookmark.** Fills in place; focus stays. (P1)

### Title menu

`app/src/components/TitleMenu.svelte`

- **Pick a status.** The dot slides to it, then the menu closes. (P8)

### Account menu

`app/src/App.svelte`

- **Open and close.** A 200 ms fade.

### Confirm

`app/src/components/ConfirmDialog.svelte`

- **Confirm.** The button shows progress; the dialog closes on the reply.

### Add or edit a disc

`app/src/components/DiscEditor.svelte`

- **Save.** Closes on the reply, because a new release needs its id. The case then arrives. (P5)

## Admin console

A work tool: most changes wait for the server on purpose, so every admin page follows these.

- **Any button that starts a job.** Disables at once, spinner after 200 ms. The new run's
  row then opens in the table. (P5)
- **Looks right, in the review queue.** After the reply the row leaves and the gap closes. (P4)
- **Edit in a drawer.** After the reply, changed values roll in the drawer and the row behind it. (P3, P8)
- **Auto-refresh.** Only values that changed settle. The table never jumps or loses its place. (P8)
- **Delete.** Asks first; after the reply the row leaves. (P4)
- **Filters, sorting, paging.** No motion: the old rows stay until the new ones are ready. (P10)
