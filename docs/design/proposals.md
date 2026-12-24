# Approved, not finished

Every design change (N1 to N9) is built: see [changes.md](changes.md). What is left is N10, whose checks need real
devices and a screen reader. Remove it when they are done.

## N10 Accessibility

- Tests cover the spoken text and focus after a row leaves
- Checked by hand on one iPhone and one Android phone
- Pending, saved and failed can be told apart in greyscale: dashed outline, tick, "!" and words
- Each change is spoken once ("Watched", "Didn't save, retry available")
- When a row leaves, focus goes to the next row's tick, not the top of the page
- Rolling lines never clip at the largest text size; targets, Retry and Undo included, are 44 pt
