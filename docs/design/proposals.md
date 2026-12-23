# Approved design changes

Each is approved and separate. Build them in this order, after Follow-through and Undo: N1, N2, N4, N3, N8, N6, N5, N7, N9.
N10 (accessibility) is part of Follow-through, not a later extra. Read only the one you're building,
and remove it when it ships. The look stays Screening Room.

## N1 Tonight opens with one answer

- One lead card, picked in this order: a film now showing; an episode that aired in the last 2
  days; the show you ticked most recently; a watchlist film on a service you pay for
- The card always says why it was picked
- "Something else" steps to the next pick; it never repeats in one visit
- Log a film moves into the header as a + button
- With nothing to suggest, Up next comes first
- Motion: Log from the card follows P6. The next pick rolls in (P3). The card keeps its height, so
  nothing below moves.

## N2 Discover: ten tabs become four

- Four groups by the question they answer
- Every existing page and address keeps working
- The last page used in each group is remembered
- Arrow keys move between groups
- Motion: The underline moves to the new group. Pages swap with P10.
- The groups: Watch next (New and upcoming, Episode calendar, Hidden gems, Popular elsewhere), Charts
  (Leaderboards, Netflix Top 10), People, Insights (Trends, Patterns, Which services to pay for)

## N4 A map of the seasons on the phone

- One square per episode, one line per season; long seasons wrap
- Tap a season's line to open that season
- VoiceOver reads "Season 1, 3 of 15 watched", not 15 squares
- Motion: A tick fills its square at the same moment as the bar (P2). Mark up to here fills them
  together.

## N3 A watch looks like a ticket

- Cinema watches use the ticket; streaming and disc watches use the same layout in the normal dark
  panel
- Only facts you recorded appear
- It stays selectable text, not a picture
- Motion: None on opening. After Save, changed values roll (P3).
- The ticket is the one light surface in the app

## N8 Empty pages offer a next step

- One heading, one sentence, one button
- Posters come from data already loaded; none if there is none
- When a filter causes the emptiness, the button clears that filter
- When data is still being collected, it says so, with no button
- Motion: When the first item arrives, it opens its own space (P5) and the message fades.

## N10 Accessibility

- Tests cover the spoken text and focus after a row leaves
- Checked by hand on one iPhone and one Android phone
- Pending, saved and failed can be told apart in greyscale: dashed outline, tick, "!" and words
- Each change is spoken once ("Watched", "Didn't save, retry available")
- When a row leaves, focus goes to the next row's tick, not the top of the page
- Rolling lines never clip at the largest text size; targets, Retry and Undo included, are 44 pt

## N6 Film and show pages open on artwork

- Artwork fades into the background colour; text never sits on a bright part
- The poster stays, so the current poster move from list to page keeps working
- With no artwork, the tinted card returns
- Actions stay above the fold on the smallest supported phone
- Motion: The artwork fades in once loaded, in space
  already reserved.

## N5 Your year, as a picture to share

- Made on the phone; nothing is uploaded
- Your name is off by default; prices and places are never included
- Two shapes: tall and square
- Opens from You all year, with a prompt in December
- Motion: None on the picture. The preview changes with P10.

## N7 Stats: one headline, then detail

- The headline is a plain number, never a judgement
- Each line opens its panel in place
- Every panel stays reachable
- Motion: Bars move over 320 ms. A panel opens over 200 ms.

## N9 Tick from the Up next widget

- A tick queues the same way as in the app
- It must never look saved when it isn't
- Try it first: nothing in the expo-widgets 59.0.5 docs says whether a button press reaches the app
  while it is closed
- Motion: The system's own widget transition only.
