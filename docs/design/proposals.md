# Approved design changes

Each is approved and separate. Build them in this order, after Follow-through and Undo: N5, N7, N9.
N10 (accessibility) is part of Follow-through, not a later extra. Read only the one you're building,
and remove it when it ships. The look stays Screening Room.

## N10 Accessibility

- Tests cover the spoken text and focus after a row leaves
- Checked by hand on one iPhone and one Android phone
- Pending, saved and failed can be told apart in greyscale: dashed outline, tick, "!" and words
- Each change is spoken once ("Watched", "Didn't save, retry available")
- When a row leaves, focus goes to the next row's tick, not the top of the page
- Rolling lines never clip at the largest text size; targets, Retry and Undo included, are 44 pt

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
