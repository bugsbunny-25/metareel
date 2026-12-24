# Design specs

Design work the owner has approved. Read this table, then only the file for your task. The current
look is in [docs/apps.md](../apps.md), the motion rules in [docs/motion.md](../motion.md).

| Order | Work | Status | Read |
| --- | --- | --- | --- |
| 1 | Watched titles say so everywhere | Built; phone seen on the Android emulator with order 2 | [watched-state.md](watched-state.md) |
| 2 | Follow-through motion, with accessibility (N10) | Built; seen on simulators with TalkBack, not on real phones (order 5) | [follow-through.md](follow-through.md) |
| 3 | Undo | Built; not checked on real phones (order 5) | [undo.md](undo.md) |
| 4 | N1 Tonight's lead card, N2 Discover's groups, N3 watch ticket, N4 season map, N5 year picture, N6 artwork on film and show pages, N7 stats headline, N8 empty pages, N9 widget tick | Built; seen on the iPhone simulator except N2, N8 and the iOS widget | [changes.md](changes.md) |
| 5 | The checks by hand on an iPhone and an Android phone (N10) | Done on an Android emulator; real phones and VoiceOver left | [proposals.md](proposals.md) |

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
