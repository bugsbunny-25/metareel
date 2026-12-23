# Design specs

Design work the owner has approved. Read this table, then only the file for your task. The current
look is in [docs/apps.md](../apps.md), the motion rules in [docs/motion.md](../motion.md).

| Order | Work | Status | Read |
| --- | --- | --- | --- |
| 1 | Watched titles say so everywhere | Built; phone seen on the Android emulator with order 2 | [watched-state.md](watched-state.md) |
| 2 | Follow-through motion, with accessibility (N10) | Phone: shared patterns, Tonight, Top 10, TV, Movies, Show, Episode and Film built. Other phone screens, web and admin not started | [follow-through.md](follow-through.md), then your screen in [screens-mobile.md](screens-mobile.md) or [screens-web.md](screens-web.md) |
| 3 | Undo | Approved, not started | [undo.md](undo.md) |
| 4 | Nine design changes, N1 to N9 | Approved, not started | One section of [proposals.md](proposals.md) |

## The visual spec

`app-spec.html` shows the final design of every screen, with the motion playable. It holds only approved
designs, in the owner's checkout. Open it in a browser to see a layout or a motion; don't read it as text
(about 10 MB), and don't commit it until the owner says so. If it differs from the text files, the text
files win.

## Keeping this useful

- **Before building:** a design that isn't here needs the owner's approval first. If a spec doesn't fit
  the code, say so and ask; don't quietly build something else.
- **When a part ships:** update its status and delete what the code now shows. Keep only decisions and
  the reasons behind them.
- **When the owner corrects a result:** fix the spec in the same change, so the next agent doesn't
  repeat it. A mistake that could happen elsewhere goes through the `learn` skill instead.
- **The repo is public:** no screenshots, titles or numbers from anyone's library.
