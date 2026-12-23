# Follow-through on each phone screen

Read only the screen you're changing. The patterns (P1 to P10) are in [follow-through.md](follow-through.md).
A screen that isn't here gets no new motion. Remove a screen's section when its motion ships.

Larger windows: the list row animates as below and the detail pane cross-fades to the next episode.
The log sheet is a panel on the right there, so it slides sideways instead of down. A half-folded
phone keeps the log form's split layout.

## Tonight

### Tonight (home)

`mobile/src/app/(tabs)/(home)/index.tsx`

- **Tap the tick.** The tick draws and the bar fills. When the reply lands, the next episode rolls
  into the same row and the counts roll down. (P1, P2, P3)
- **Tick the last episode of a show.** "All caught up" shows for 650 ms, then the row leaves and
  the gap closes. (P4)
- **Log a film from here.** Recently logged opens a slot at the top. (P5, P6)
- **Open the Top 10 picker.** The picker fades in 200 ms. The old rail stays until the
  new one is ready. (P10)
- **Pull to refresh.** The system spinner stays. Changed rows settle; unchanged rows do not move.
  (P8)

### Top 10

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/charts.tsx`

- **Change day, service or Movies / Shows.** The old content stays, dimmed after 250 ms, until the
  new is ready, then swaps with no movement. Today a spinner replaces the page. (P10)

### Person

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/person/[id].tsx`, `mobile/src/screens/PersonView.tsx`

- **More / Less.** The text opens downward over 200 ms and the content below slides. (P8)
- **Films / TV.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

## TV

### TV: To watch

`mobile/src/app/(tabs)/(tv)/tv.tsx`, `mobile/src/layout/CollectionScreen.tsx`

- **Tap the tick.** The tick draws and the bar fills. When the reply lands, the next episode rolls
  into the same row and the counts roll down. (P1, P2, P3)
- **Progress.** New on this card: a 3 pt progress line along the bottom edge, as the grid and web
  already have. It gives the tick something to move. (P2)
- **The show changes group.** The card slides to its new group; both group counts roll. (P4, P5,
  P3)
- **Tick several shows quickly.** Each row runs on its own. A second tap never waits for the
  first. (P1)
- **Offline for over 1.2 s.** The notice floats above the tab bar; the list stays still. (P9)
- **Pull to refresh.** The system spinner stays. Changed rows settle; unchanged rows do not move.
  (P8)

### TV: last episode of a show

`mobile/src/app/(tabs)/(tv)/tv.tsx`, `mobile/src/layout/CollectionScreen.tsx`

- **Tap the first tick.** The bar fills, "All caught up" rolls in for 650 ms, the card leaves and
  the list closes up. (P1, P2, P3, P4)

### TV: grid

`mobile/src/app/(tabs)/(tv)/tv.tsx`, `mobile/src/layout/CollectionScreen.tsx`

- **Come back after ticking an episode.** The badge text rolls and the bar fills on the poster you
  came from. (P2, P3)
- **Switch list / grid.** Swaps at once and keeps the first visible show in view. (P10)

### TV: Upcoming

`mobile/src/app/(tabs)/(tv)/tv.tsx`, `mobile/src/layout/CollectionScreen.tsx`

- **Switch To watch / Upcoming.** The underline moves across. The list swaps at once and each
  side remembers its scroll position. (P10)
- **The day changes while open.** Countdowns roll by one. (P3)

### Show

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/show/[id].tsx`, `mobile/src/screens/ShowView.tsx`

- **Tick an episode.** The tick draws, the date line reads "Watched just now", the hero count
  rolls and its bar fills. Row order never changes here. (P1, P2, P3)
- **Unmark.** Still asks first, because it deletes every watch of that episode. After the reply
  the tick un-draws. (P1)
- **Mark up to here.** Still asks first. After the reply, all affected ticks draw together, not
  one by one. (P1, P2)
- **Log button.** Its label rolls to the next episode. (P3)
- **Tap Watchlist.** The bookmark fills and the label rolls to "On watchlist" at once. (P1, P3)
- **Change season.** A 200 ms fade.

### Episode

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/episode/[show]/[season]/[episode].tsx`, `mobile/src/screens/EpisodeView.tsx`

- **Mark watched.** The label rolls to "Watched 1×" with a dashed outline until confirmed; Your
  watches opens a slot. (P1, P3, P5)
- **Failure.** The label rolls back and the line under the buttons offers Retry. (P7)

## Movies

### Movies: To watch

`mobile/src/app/(tabs)/(movies)/movies.tsx`

- **Log a film from its tick.** The sheet closes at once. The card carries the tick
  and your stars, then leaves; the summary rolls. (P6, P1, P4, P3)
- **Change sort or On my services.** The old content stays, dimmed after 250 ms, until the new is
  ready, then swaps with no movement. (P10)

### Movies: Upcoming

`mobile/src/app/(tabs)/(movies)/movies.tsx`

- **A film is released.** On the next open it is simply in To watch. No animation for changes made
  while you were away.

### Film

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/title/[kind]/[id].tsx`, `mobile/src/screens/TitleView.tsx`

- **Tap Watchlist.** The bookmark fills and the label rolls to "On watchlist" at once. (P1, P3)
- **Log.** The sheet closes at once. The count in Your watches rolls and the date
  updates; for a first watch the panel opens its own space. (P6, P3, P5)
- **Change country in Where to watch.** The list dims until the new one arrives. (P10)
- **Failure.** The button rolls back and offers Retry under it. (P7)

## You

### You

`mobile/src/app/(tabs)/(you)/you.tsx`, `mobile/src/screens/YouView.tsx`

- **Return after logging something.** Only the numbers that changed roll, once. (P3)
- **A plan breaks even.** The bar fills and turns green, and "paid off" appears. No confetti. (P2)

### Diary

`mobile/src/screens/DiaryView.tsx`, `mobile/src/screens/diary-parts.tsx`

- **A new watch arrives.** A waiting row becomes the real row in the same place, instead of
  vanishing and reappearing further down. (P5, P8)
- **Delete a watch, then come back.** The row leaves and the gap closes. (P4)
- **Ratings chart.** The one bar that changed grows. (P2)

### Collection

`mobile/src/screens/CollectionView.tsx`

- **Add a disc.** On return, its shelf opens a slot and the spine fades in; totals roll. (P5, P3)
- **Pull out a spine.** The spine lifts 14 px and its card fades in.
- **Filter.** The shelves fade.

### Disc

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/disc/[id].tsx`, `mobile/src/screens/DiscView.tsx`

- **Save your copy.** The form closes at once; changed values roll in place. (P6, P3)
- **Add a photo.** The picture opens a slot in the strip with a dashed edge until it is uploaded.
  (P5)
- **Remove.** Asks first. After the reply you go back and the spine's gap closes. (P4)

### Watch

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/watch/[id].tsx`, `mobile/src/screens/WatchView.tsx`

- **Save an edit.** Changed lines roll; a new fact opens its own line. (P3, P5)
- **Delete.** Asks first and waits for the reply. Then back to the list, where the row leaves.
  (P4)

### Detailed stats

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/stats.tsx`, `mobile/src/screens/stats-parts.tsx`

- **Change period or measure.** Bars move over 320 ms; the caption rolls. (P2, P3)

### Subscriptions

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/subscriptions.tsx`

- **Return after logging a covered film.** The bar fills one step and the amount rolls. (P2, P3)

### Settings

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/settings.tsx`

- **Pick a chip or flip a switch.** The choice moves at once; if saving fails it moves back and
  says why. (P7)
- **End another session.** The row leaves after the reply. (P4)

## Search, log and sheets

### Search tab

`mobile/src/app/(tabs)/(search)/find.tsx`, `mobile/src/screens/DiscoverRails.tsx`

- **Start typing.** The rails swap to results with no movement; typing is a frequent action. (P10)

### Search results

`mobile/src/app/search.tsx`, `mobile/src/screens/SearchResults.tsx`

- **Tap a bookmark.** It fills in place at once. (P1)
- **Results change as you type.** The old results stay until the new ones are ready; the spinner
  no longer pushes the list down. (P10)

### Log sheet

`mobile/src/app/log.tsx`, `mobile/src/log/sections.tsx`

- **Tap Log.** The sheet leaves at once. The row or page underneath shows the
  result. (P6)
- **Rate.** Stars fill under your finger with a light tick per half star.
- **Edit an existing watch.** Still waits for the reply, because edits are not queued offline. The
  label shows a spinner after 200 ms.

### Log sheet: More details

`mobile/src/log/sections.tsx`

- **Change Where.** Fields fade over 200 ms. (P8)

### Share into metareel

`mobile/src/app/share.tsx`

- **Add to watchlist.** The label rolls to "On your watchlist" for 400 ms, then the sheet closes.
  (P1, P3)

### Add a disc

`mobile/src/app/scan-disc.tsx`

- **A barcode is read.** The reticle settles on the code and the result fades in below it. (P8)
- **Added.** "Added ..." arrives with a drawn tick, ready for the next scan. (P1)

### Sign in

`mobile/src/app/sign-in.tsx`

- **Sign in.** Button spinner after 200 ms; Tonight then cross-fades in. (P8)

## Outside the app, and shared states

### Now showing and widgets

- **Anything you log in the app.** The widget updates with the system's own transition. We add
  none.

### Loading

`mobile/src/components/Skeleton.tsx`

- **Data arrives.** Blocks cross-fade to content in 200 ms. Quicker loads show no skeleton. (P8)

### Waiting and failed

`mobile/src/components/OutboxBanner.tsx`

- **Waiting.** The row keeps its drawn tick with a dashed outline and says "Watched · waiting to
  sync". One floating line gives the total. (P9)
- **Refused.** The row itself offers Retry and Discard. The floating line only appears if the row
  is off screen. (P7, P9)
