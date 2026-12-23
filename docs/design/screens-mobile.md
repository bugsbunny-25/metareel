# Follow-through on each phone screen

Read only the screen you're changing. The patterns (P1 to P10) are in [follow-through.md](follow-through.md).
A screen that isn't here gets no new motion. Remove a screen's section when its motion ships.

Shipped, so no longer here: Tonight, Top 10, TV, Movies, Show, Episode, Film, and the waiting and failed
states.

Larger windows: the list row animates as below and the detail pane cross-fades to the next episode.
The log sheet is a panel on the right there, so it slides sideways instead of down. A half-folded
phone keeps the log form's split layout.

## People

### Person

`mobile/src/app/(tabs)/(home,tv,movies,you,search)/person/[id].tsx`, `mobile/src/screens/PersonView.tsx`

- **More / Less.** The text opens downward over 200 ms and the content below slides. (P8)
- **Films / TV.** The old content stays, dimmed after 250 ms, until the new is ready, then swaps
  with no movement. (P10)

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
