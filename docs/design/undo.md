# Undo

Shipped on the web and the phone. [docs/motion.md](../motion.md) has the rule behind it: Undo never
deletes more than the action added. The decisions to keep:

- The floating line names what happened and offers Undo for 6 seconds. It covers a tick, a log, a
  watchlist change and removing one entry. Not "up to here", a whole season or an episode with several
  watches, so those still say that they can't be undone.
- The time stops while the pointer or keyboard focus is on the line. On the phone it doesn't run at all
  while a screen reader is on (the app can't tell where its cursor is), and the line gets a Dismiss.
- The phone shows one Undo, for the last thing you did, as the bottom row of the floating box: the box
  grows upwards, so "waiting to sync" never moves Undo from under your finger. The web stacks its lines,
  each with its own Undo.
- A tick or a log is taken back by the ids the server says it stored, never by the episode. The status
  the title had before (`previous_state`) is put back too, because a watch takes a title off the
  watchlist and deleting the watch doesn't return it.
- With two ticks on one show, undoing the earlier leaves the status to the later one.
- A deleted watch is logged again with everything it said and its old id (`restore_id`), so it returns to
  its place in the day. Its link to an import isn't kept: undoing that import later leaves the watch.
- On the phone, a change still in the queue is taken out and nothing is sent. One already on its way is
  taken back when its answer comes. If the connection drops at exactly that moment, the server may have
  stored it without the phone knowing; the next refresh then shows it, and it can be removed there.
