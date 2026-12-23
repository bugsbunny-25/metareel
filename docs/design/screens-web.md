# Follow-through in the admin console

The patterns (P1 to P10) are in [follow-through.md](follow-through.md).
The user app is built; a page there without motion was left still on purpose. Remove a line when it ships.

## Admin console

A work tool: most changes wait for the server on purpose, so every admin page follows these.

- **Any button that starts a job.** Disables at once, spinner after 200 ms. The new run's
  row then opens in the table. (P5)
- **Looks right, in the review queue.** After the reply the row leaves and the gap closes. (P4)
- **Edit in a drawer.** After the reply, changed values roll in the drawer and the row behind it. (P3, P8)
- **Auto-refresh.** Only values that changed settle. The table never jumps or loses its place. (P8)
- **Delete.** Asks first; after the reply the row leaves. (P4)
- **Filters, sorting, paging.** No motion: the old rows stay until the new ones are ready. (P10)
