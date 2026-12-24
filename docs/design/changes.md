# Design changes built from proposals.md

What was decided while building each, and why. Read the section for the part you're changing.

## N1 Tonight opens with one answer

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

## N2 Discover in four groups

Web only. The groups are in `app/src/lib/discover-pages.js`, the tabs in `app/src/components/Tabs.svelte`.

- **Addresses didn't change:** a page is still its `?tab=`, and the bare address is New & upcoming. The group
  follows from the page, so old links open in the right one.
- **A group opens on the page last used in it,** remembered per browser. The Discover link in the top bar
  still opens New & upcoming.
- **Groups are underlined, the pages under them are pills,** so the two rows read as two levels. People is one
  page, so it has no second row.
- **The arrow keys, Home and End open the tab they move to,** in both rows.
- **The old page stays as a picture until the new one has something to show** (`HeldPage`,
  `app/src/lib/hold-page.svelte.js`). A live old page would react to the new address. After 3 seconds the new page
  shows anyway, with its own loading blocks.

## N4 A map of the seasons on the phone

Built in `mobile/src/data/season-map.ts` and `mobile/src/components/SeasonMap.tsx`, above the season chips.

- **Four looks, not only colours:** filled is watched, a bold outline is the next one, a plain outline has
  aired, a dashed one hasn't. A ticked square fills at the tap, like the bar; "up to here" fills when the
  reply is in.
- **A season is a few SVG paths,** not a view per square: some shows have a thousand episodes.
- **Lines are lower than a full-size target (44 pt)** so the map reads as one picture. The season chips right
  under it open the same seasons at full size.

## N3 A watch looks like a ticket

Phone only, in `mobile/src/components/WatchTicket.tsx`; what goes on it is decided in `WatchView.tsx`.

- **Cream paper is only for the cinema,** the same in the dark and light themes (`ticketPaper` in the theme). Everything
  else has the same layout in the normal panel.
- **Short facts first, in columns, then the long ones** and those with a logo, a line each. A logo always has its
  name beside it.
- **The place and your notes go under the cut.** With neither, there is no cut.
- **Text can be selected,** so only the poster and the name open the title's page, not the whole card.
- An edited value rolls when the log sheet closes, and a new fact fades in. Rows no longer fold: in columns a
  closing gap would push facts sideways.

## N8 Empty pages offer a next step

`EmptyPage` in both apps (`mobile/src/components/EmptyPage.tsx`, `app/src/components/EmptyPage.svelte`): one heading,
one sentence, at most one button, up to three posters.

- **Use it for a page or a tab with nothing on it,** not for one empty card or section among others.
- **The button clears the filter that emptied the page;** otherwise it is the way to the first item. Data metareel
  still has to collect gets a sentence and no button. A failed load is not an empty page: it says so, with a retry.
- **Posters are only for pages waiting for a first item,** from what the app has already loaded (charts, then your own
  titles). They are picked as the page opens, so a late one doesn't push the words down.
- **The first item arrives only if the page was seen empty** and no filter was on. On the phone the message fades and
  the row comes in (`useFirstArrival`), waiting while another screen covers the page. On the web the message fades and
  its space closes. A first load, another tab or a cleared filter just shows.
- iOS's search tab has no "Clear the search": the system field has its own.

## N6 Film and show pages open on artwork

Phone only: `Hero` in `mobile/src/screens/title-parts.tsx`, for films and shows alike.

- **The artwork's space is held from the first frame,** filled with the poster's colour, so nothing moves when the
  artwork is in, and an artwork that never loads doesn't leave a hole. Only a title known to have none gets the card.
- **The poster starts where the fade is nearly solid,** so words beside it are readable however tall they get.
- **Beside the poster: name, facts and where you stand.** The buttons are under both. Network and genres are left to
  About; the card, which has the room, still lists them.
- **A title that never charted has artwork too:** the catalogue doesn't know it, so it comes from `/me/titles`
  (`backdrop_path`). The nightly tracked-titles job fills it in for titles tracked before this.
- **The buttons stay on the first screen of a 320 × 568 phone:** the artwork is at most 30% of the window's height
  and a name takes at most three lines, in a smaller size if it must.

## N5 Your year, as a picture to share

Phone only: `mobile/src/components/YearPicture.tsx` draws it, `YearView.tsx` shows and shares it.

- **What can be on it is a short list** in `mobile/src/data/year-picture.ts`: hours, films, episodes, longest streak,
  the most watched title and up to four posters. Prices, places and notes never reach the drawing.
- **It is always drawn at one size and always dark,** whatever the phone, theme or text size; the preview is that
  drawing scaled. The saved file is 1080 × 1920 or 1080 × 1080.
- **Shows and films get a poster in turn,** starting with the most watched, or a show's episodes push out every film.
- **"Share picture" waits for the posters,** and your name is off again each time the page opens.
- "This year" on You opens it all year; in December You also has a card for it. In January, with nothing logged yet,
  it shows last year.
- It uses `react-native-view-shot`, so it needs a new build of the app, not only an update.

## N7 Stats: one headline, then detail

Phone only: `mobile/src/screens/StatsView.tsx`, with the lines in `mobile/src/components/OpenLine.tsx`.

- **The headline is the week the orange bar stands for:** this week, or the one you tapped. A tap shows at once; other
  changes roll. The tapped week stays when you switch between Shows and Movies.
- **Every panel of the old page is one line,** the drawn ones first. Lines open independently and stay open across the
  tabs. "All time" holds the totals and streaks, "Months and years" the rest of the trend, and the catch-up date sits
  under "Time left to watch". A line with nothing behind it isn't shown.
- **While the other tab loads, the old numbers stay and the words describe them,** not the tab (P10).
- **A panel is built only while it's open,** and opens once its height is known.

## N9 Tick from the Up next widget

`mobile/src/widgets/`: a file per platform draws it, `sync.ts` moves the ticks.

- **A press doesn't reach a closed app** (expo-widgets 59): it runs the widget's own code, which can only change what
  the widget holds. So a tick is kept there, and the app queues it when it next runs: on opening, in its background
  task (every 30 minutes at best), or at once if it is still running (Android only).
- **Until it is saved the row says "Watched · waiting to sync"** with a dashed ring. There is no "saved" look: a saved
  episode makes way for the next one, a refused one gets its plain tick back and shows as refused in the app.
- **The watch has the time of the press,** not of the sync.
- **The app takes the ticks before it redraws the widget, and before a sign-out blanks it,** or they would be lost.
- **Each tick is named after its episode,** so a press on a row that has just changed does nothing.
- Ticks need a wide widget: iOS's medium size, or three cells on Android. Smaller ones look as before.
- **In widget code never import a component under another name:** the widget's process knows only the real ones, and
  draws an error instead (`widgets-props.test.ts` checks the imports). So Break-even has a file per platform too.
- Android can only read a widget back through `mobile/modules/widget-props`, so it needs a new build of the app.
