# How the agent instructions learn

How coding agents working on metareel turn repeated mistakes into tests, checks and short rules,
and how stale guidance is removed. The procedure is the `learn` skill
([SKILL.md](../.claude/skills/learn/SKILL.md)).

## The loop

| Step | What happens | Where |
| --- | --- | --- |
| Notice | A hook logs each check that failed, then passed after files changed. It never blocks, and stores check, test and file names, never output | [lessons.mjs](../.github/scripts/lessons.mjs), log in `.git/agent-learning/` |
| Repeat | The same test in 2 sessions, or the same area in 3, within 90 days, is worth a look. New sessions mention it until it is reviewed | `make lessons` |
| Review | `/learn` finds the cause in the code, looks for a counterexample, and may conclude "no change" | `learn` skill |
| Approve | The user sees each change as a diff with its evidence. Nothing shared changes without that | |
| Apply | The smallest fix that works: test or type, then lint or hook, then a rule, then a skill, then `AGENTS.md` | |
| Check | The decision is recorded; the group returns if it repeats, which shows the fix didn't work | `lessons.mjs close` |
| Prune | Broken paths, commands and names (in the design specs too), lessons without evidence, and files over their size limit are reported | `make guidance-check` |

Only Claude Code runs the hook, so other agents' repairs aren't logged; any agent can follow the
`learn` skill and run the make targets. The log is a list of hints. It misses mistakes no check catches, so user corrections and review
findings count as evidence too. Personal preferences stay in Claude's own memory; the repo is public.

## What goes where

| Kind | Place | Loaded |
| --- | --- | --- |
| Needed for every task | `AGENTS.md` | Always |
| Lessons for certain files | `.claude/rules/*.md` with `paths:` | With those files |
| Procedures | `.claude/skills/` | On demand |
| Mobile rules | `mobile/AGENTS.md` | With `mobile/` |
| Shared by all agents | `AGENTS.md`; each `CLAUDE.md` only imports it, and `AGENTS.md` points other agents to the rules and skills | |
| Personal preferences, machine facts | Claude's auto memory (not in the repo) | Index always |
| Approved designs, one file per task, pruned as they ship | [design/README.md](design/README.md) | Before UI work |
| Open work and decisions | [roadmap.md](roadmap.md), [motion.md](motion.md) | When read |

## Replaying past bugs

A rule that sounds right can still make results worse. Before changing `AGENTS.md` or a whole
skill, replay these with and without the change: check out the parent commit in a clean clone, give
a fresh session only the symptom, then add the fix's test file and run it. Each test fails on
the parent and passes on the fix (checked 2026-12-22). Compare passes, then tokens. Repeat each
at least three times: single runs vary too much. Don't tune a rule to these tasks.

| Symptom to give | Parent | Fix | Test |
| --- | --- | --- | --- |
| Importing a watch of a film on my watchlist leaves it there | `8c7a000f5` | `bbaba9be3` | `TestImportCompletesWatchlistedMovies` (`internal/service`) |
| A chunked disc picture over the size limit gets the wrong error status | `21724e97b` | `a9baaea01` | `TestDiscImageTooLargeChunked` (`internal/router`) |

## Why it works this way

- **Automatic capture, separate review.** Anthropic's work on
  [agent memory](https://www.anthropic.com/research/components-of-agent-memory) separates noting
  things during work from organising them later, and found that "record only failures" weakened
  strong models' memory. So the hook adds to Claude's own memory rather than replacing it.
- **A failed check that then passes is the signal, and a person admits the lesson.** From
  [S-Code](https://arxiv.org/abs/2612.07455).
- **"No change" is a valid result, and every lesson cites a real failure.** Loops told to fix
  failures [invent them](https://arxiv.org/abs/2607.13083).
- **The loop can't change its own checks.** Self-editing harnesses can gain by
  [weakening them](https://arxiv.org/abs/2609.00069). This is an instruction plus your review of
  the diff, not a technical block.
- **Small edits, not rewrites.** Rewriting context wholesale [loses detail](https://arxiv.org/abs/2510.04618).
- **Few, specific lines.** Evidence on instruction files is mixed: one study found
  [no general gain and about 20% more cost](https://arxiv.org/abs/2602.11988), another
  [shorter runs](https://arxiv.org/abs/2601.20404). Overviews don't help; non-obvious practices do.
- **Repeats before rules, and regular pruning.** As the
  [Claude Code team](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) does with its verification rules. Newer models also
  need [fewer instructions](https://claude.dev/blog/getting-the-most-out-of-opus-5-6/).
