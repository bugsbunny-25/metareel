# Undo

Comes after Follow-through ships. [docs/motion.md](../motion.md) has the rule behind it: Undo never
deletes more than the action added.

- A floating line names what happened and offers Undo for 6 seconds. The time pauses while a screen
  reader or keyboard focus is on it.
- It covers a tick, a log, a watchlist change and removing one entry. Not "up to here" or a whole season.
- Undo plays the motion backwards: the row comes back to the same place.
- On the phone, a change still waiting to sync is removed from the queue, and nothing is sent.
- **Server first:** `POST /api/v1/me/shows/{id}/watched` replies only with a count, and its DELETE removes
  every watch of the episode. Add `watch_ids` to the reply (an added field, so tides keeps working) and
  undo each with `DELETE /api/v1/me/watches/{id}`.
