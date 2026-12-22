// Notices repairs worth learning from: a check that failed, then passed after files changed.
//   lessons.mjs hook      Claude Code hook (stdin: the event); never blocks, prints only at session start
//   lessons.mjs list      what repeated across sessions, and which past decisions didn't hold (make lessons)
//   lessons.mjs close <group> <fixed|none> "<reason>"   record a decision; the group returns if it repeats
// See docs/agent-learning.md. The log stays in the git directory: shared by worktrees, never
// committed. It holds check, test and file names only, never commands' text or output.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const DAY = 86_400_000;
const KEEP_DAYS = 90;
const CHECKS = [
  ['go-test', /^go test\b/],
  ['go-build', /^go (build|vet)\b/],
  ['make', /^make (test|vet|ci-local|test-cover|sqlc|tidy-check)\b/],
  ['npm-test', /^(npm (run )?test|npx (vitest|jest))\b/],
  ['npm-check', /^(npm run (build|lint|typecheck|check:[a-z]+)|npx (tsc|expo lint|expo-doctor))\b/],
];
// A check piped into tail or grep exits 0 even when it failed.
const FAILED = /^\s*(--- FAIL|FAIL\b)|^\s*Tests?:?\s+.*\b[1-9]\d* failed|\berror TS\d+:/m;

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const uniq = (xs) => [...new Set(xs)];
const lines = (s) => s.split('\n').filter(Boolean);

/** The checks a shell command runs: [{ check, dir, text }]. */
export function checksIn(command, dir = '.') {
  const found = [];
  for (const raw of command.split(/&&|\|\||[;\n|]/)) {
    const text = raw.trim().replace(/^\(\s*/, '').replace(/^(\w+=\S*\s+)+/, '').replace(/\s*\)?\s*(\d?>.*)?$/, '');
    const cd = text.match(/^cd\s+["']?([^"'\s]+)/);
    if (cd) { dir = resolve('/', dir, cd[1]); continue; }
    const hit = CHECKS.find(([, re]) => re.test(text));
    if (hit) found.push({ check: hit[0], dir, text });
  }
  return found;
}

/** Names of failing tests and of the packages or files they are in. */
export function failures(output) {
  const pick = (re) => uniq([...output.matchAll(re)].map((m) => m[1]));
  return {
    tests: pick(/^\s*--- FAIL: (\w+)/gm).slice(0, 20),
    targets: uniq([
      ...pick(/^FAIL\s+([\w./-]+\/[\w./-]+)/gm).filter((t) => !/\.test\./.test(t)),
      ...pick(/^\s*FAIL\s+(\S+\.test\.\w+)/gm),
    ]).slice(0, 20),
  };
}

/** Whether a passing run repeats the check that failed, so the pass means it was repaired. */
export function covers(run, output, failed) {
  if (run.check !== failed.check || run.dir !== failed.dir) return false;
  if (run.text === failed.text) return true;
  const filter = run.text.match(/\s-(?:run|t)[= ]["']?([^"'\s]+)/)?.[1];
  if (filter && !failed.tests.some((t) => t.includes(filter.replace(/[\^$]/g, '')))) return false;
  return failed.targets.length > 0 && failed.targets.every((t) => output.includes(t) || run.text.includes(basename(t)));
}

function changedSince(root, failed) {
  const names = uniq([
    ...lines(git(root, 'diff', '--name-only', failed.head)),
    ...lines(git(root, 'ls-files', '-o', '--exclude-standard')),
  ]);
  return names.filter((f) => existsSync(join(root, f)) && statSync(join(root, f)).mtimeMs > failed.at).slice(0, 12);
}

const store = (cwd) => join(resolve(cwd, git(cwd, 'rev-parse', '--git-common-dir')), 'agent-learning');
const readLog = (dir, name) =>
  existsSync(join(dir, name)) ? lines(readFileSync(join(dir, name), 'utf8')).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];

export function onCommand(event, now = Date.now()) {
  const command = event.tool_input?.command ?? '';
  if (!checksIn(command).length) return;
  const res = event.tool_response;
  if (event.is_interrupt || res?.interrupted || res?.backgroundTaskId) return; // no result to learn from
  const root = git(event.cwd, 'rev-parse', '--show-toplevel');
  // Checks run in another checkout (or behind a variable we can't resolve) say nothing about this one.
  const runs = checksIn(command, event.cwd).map((r) => ({ ...r, dir: relative(root, r.dir) || '.' })).filter((r) => !/^\.\.|\$/.test(r.dir));
  if (!runs.length) return;
  const output = event.error ?? (typeof res === 'string' ? res : `${res?.stdout ?? ''}\n${res?.stderr ?? ''}`);
  const dir = store(event.cwd);
  const file = join(dir, `open-${String(event.session_id).replace(/[^\w-]/g, '')}.json`);
  let open = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

  if (event.hook_event_name === 'PostToolUseFailure' || FAILED.test(output)) {
    // Which part of `a && b` failed isn't reported; a test failure names itself.
    const named = failures(output);
    const run = (named.tests.length || named.targets.length) && runs.find((r) => /test/.test(r.check + r.text)) || (runs.length === 1 && runs[0]);
    if (!run) return;
    const same = open.find((f) => f.check === run.check && f.dir === run.dir && f.text === run.text);
    if (same) { same.attempts++; same.tests = uniq([...same.tests, ...named.tests]); same.targets = uniq([...same.targets, ...named.targets]); }
    else open.push({ ...run, ...named, attempts: 1, at: now, head: git(root, 'rev-parse', 'HEAD') });
  } else {
    const repaired = open.filter((f) => runs.some((r) => covers(r, output, f)));
    if (!repaired.length) return;
    open = open.filter((f) => !repaired.includes(f));
    mkdirSync(dir, { recursive: true });
    for (const f of repaired) {
      const files = changedSince(root, f);
      if (!files.length) continue; // passed with no change: flaky or environmental, not a repair
      const { check, tests, targets, attempts } = f;
      appendFileSync(join(dir, 'log.jsonl'), `${JSON.stringify({ at: now, session: event.session_id, check, dir: f.dir, tests, targets, attempts, files })}\n`);
    }
  }
  mkdirSync(dir, { recursive: true });
  if (open.length) writeFileSync(file, JSON.stringify(open));
  else rmSync(file, { force: true });
}

const area = (f) => dirname(f).split('/').slice(0, 3).join('/');

/** Repairs that repeat: the same test in 2+ sessions, or the same area in 3+. */
export function groups(log, decisions, now = Date.now()) {
  const byKey = new Map();
  const add = (key, need, e) => byKey.set(key, { need, events: [...(byKey.get(key)?.events ?? []), e] });
  for (const e of log) {
    if (now - e.at > KEEP_DAYS * DAY) continue;
    for (const t of e.tests) add(`${e.check}:${t}`, 2, e);
    for (const a of uniq(e.files.map(area))) add(`${e.check}:${a}`, 3, e);
  }
  return [...byKey].flatMap(([key, { need, events }]) => {
    const past = decisions.findLast((d) => d.group === key);
    const recent = events.filter((e) => e.at > (past?.at ?? 0));
    const sessions = uniq(recent.map((e) => e.session)).length;
    return sessions >= need ? [{ key, sessions, past, files: uniq(recent.flatMap((e) => e.files)), last: Math.max(...recent.map((e) => e.at)) }] : [];
  }).sort((a, b) => b.sessions - a.sessions);
}

function onStart(event) {
  const dir = store(event.cwd);
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (f.startsWith('open-') && Date.now() - statSync(join(dir, f)).mtimeMs > 7 * DAY) rmSync(join(dir, f));
  }
  const n = groups(readLog(dir, 'log.jsonl'), readLog(dir, 'decisions.jsonl')).length;
  if (n) console.log(`${n} repeated repair${n > 1 ? 's' : ''} logged for this repo. After finishing the user's request, mention that /learn can review ${n > 1 ? 'them' : 'it'}; don't start it unasked.`);
}

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'hook') {
    try {
      const event = JSON.parse(readFileSync(0, 'utf8'));
      if (event.hook_event_name === 'SessionStart') onStart(event);
      else onCommand(event);
    } catch (err) {
      if (process.env.LESSONS_DEBUG) console.error(err); // observing must never get in the way of work
    }
  } else if (cmd === 'list') {
    const dir = store(process.cwd());
    const log = readLog(dir, 'log.jsonl');
    const found = groups(log, readLog(dir, 'decisions.jsonl'));
    console.log(`${log.length} repairs logged, ${found.length} repeated.`);
    for (const g of found) {
      console.log(`\n${g.key}  (${g.sessions} sessions, last ${new Date(g.last).toISOString().slice(0, 10)})`);
      if (g.past) console.log(`  came back after "${g.past.decision}": ${g.past.reason}`);
      console.log(`  files: ${g.files.slice(0, 8).join(', ')}`);
    }
  } else if (cmd === 'close' && args.length === 3 && ['fixed', 'none'].includes(args[1])) {
    const dir = store(process.cwd());
    const [group, decision, reason] = args;
    if (!groups(readLog(dir, 'log.jsonl'), readLog(dir, 'decisions.jsonl')).some((g) => g.key === group)) {
      console.error(`No repeated repair called "${group}" (see make lessons).`);
      process.exit(1);
    }
    appendFileSync(join(dir, 'decisions.jsonl'), `${JSON.stringify({ at: Date.now(), group, decision, reason })}\n`);
  } else {
    console.error('usage: lessons.mjs hook | list | close <group> <fixed|none> "<reason>"');
    process.exit(1);
  }
}
