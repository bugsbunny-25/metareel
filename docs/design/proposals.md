# Approved, not finished

Every design change (N1 to N9) is built: see [changes.md](changes.md). What is left is N10, whose checks need real
devices and a screen reader. Remove it when they are done.

## N10 Accessibility

Covered by tests: the spoken text, and focus after a row leaves. Seen on the TV list of an Android emulator, with
TalkBack on and in greyscale: a tick, a slow one and a refused one are each spoken once and told apart without
colour, focus goes to the next row's tick, and nothing clips at Android's or iOS's largest text size.

Left, on one iPhone (VoiceOver) and one Android phone:

- Each change is spoken once ("Watched", "Didn't save, retry available")
- When a row leaves, focus goes to the next row's tick, not the top of the page
- Targets, Retry and Undo included, are easy to hit (44 pt)
- The Up next and Break-even widgets on an iPhone, and Up next's tick there
