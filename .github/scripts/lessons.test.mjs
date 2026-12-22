import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { check } from './guidance.mjs';
import { checksIn, covers, failures, groups } from './lessons.mjs';

const script = join(import.meta.dirname, 'lessons.mjs');
let repo;
const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
const write = (f, s, later = false) => {
  mkdirSync(join(repo, f, '..'), { recursive: true });
  writeFileSync(join(repo, f), s);
  if (later) utimesSync(join(repo, f), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
};
const run = (...args) => spawnSync('node', [script, ...args], { cwd: repo, encoding: 'utf8' });
const hook = (event) => {
  const r = spawnSync('node', [script, 'hook'], { cwd: repo, encoding: 'utf8', input: typeof event === 'string' ? event : JSON.stringify({ cwd: repo, tool_name: 'Bash', ...event }) });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  return r.stdout;
};
const fail = (session_id, command, error) => hook({ hook_event_name: 'PostToolUseFailure', session_id, tool_input: { command }, error: `Exit code 1\n${error}` });
const pass = (session_id, command, stdout = '') => hook({ hook_event_name: 'PostToolUse', session_id, tool_input: { command }, tool_response: { stdout, stderr: '' } });
const log = () => { try { return readFileSync(join(repo, '.git/agent-learning/log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const GO_FAIL = '--- FAIL: TestUpload (0.00s)\n    secret-token-123\nFAIL\nFAIL\texample.com/m/internal/handler\t0.1s';

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'lessons-')));
  git('init', '-q');
  write('internal/handler/a.go', 'package handler\n');
  git('add', '.');
  git('commit', '-qm', 'x');
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

function repair(session, body) {
  fail(session, 'go test ./internal/handler', GO_FAIL);
  write('internal/handler/a.go', `package handler // ${body}\n`, true);
  pass(session, 'go test ./internal/handler', 'ok  \texample.com/m/internal/handler\t0.1s');
}

test('a failed check that passes after an edit is logged, without its output', () => {
  repair('s1', 'one');
  const [e] = log();
  assert.deepEqual([e.check, e.tests, e.files], ['go-test', ['TestUpload'], ['internal/handler/a.go']]);
  assert.doesNotMatch(JSON.stringify(log()), /secret-token/);
});

test('a pass without a change, other checks and background runs are not repairs', () => {
  fail('s1', 'go test ./internal/handler', GO_FAIL);
  pass('s1', 'go vet ./...');
  pass('s1', 'go test ./internal/other', 'ok  \texample.com/m/internal/other\t0.1s');
  hook({ hook_event_name: 'PostToolUse', session_id: 's1', tool_input: { command: 'go test ./internal/handler' }, tool_response: { backgroundTaskId: 'b1' } });
  pass('s1', 'go test ./internal/handler', 'ok');
  assert.deepEqual(log(), []);
});

test('a failure hidden by a pipe still counts as a failure', () => {
  pass('s1', 'go test ./internal/handler | tail -5', GO_FAIL);
  write('internal/handler/a.go', 'package handler // fixed\n', true);
  pass('s1', 'go test ./internal/handler | tail -5', 'ok');
  assert.equal(log().length, 1);
});

test('unrelated commands and broken input leave no trace and never fail', () => {
  pass('s1', 'ls -la');
  fail('s1', 'cd /elsewhere && go test ./x', GO_FAIL);
  fail('s1', 'cd $CLONE; go test ./x', GO_FAIL);
  assert.equal(hook('not json'), '');
  assert.throws(() => readFileSync(join(repo, '.git/agent-learning')), { code: 'ENOENT' });
});

test('a repeat is announced, closed with a reason, and returns only if it repeats again', () => {
  const start = () => hook({ hook_event_name: 'SessionStart', session_id: 'n', source: 'startup' });
  repair('s1', '1');
  repair('s1', '2');
  assert.equal(start(), '', 'one session is not a pattern');
  repair('s2', '3');
  assert.match(start(), /1 repeated repair logged/);
  assert.equal(run('close', 'go-test:Nope', 'none', 'x').status, 1);
  assert.equal(run('close', 'go-test:TestUpload', 'fixed', 'added a rule').status, 0);
  assert.equal(start(), '');
  repair('s3', '4');
  repair('s4', '5');
  assert.match(run('list').stdout, /came back after "fixed": added a rule/);
});

test('an area needs three sessions, and old repairs expire', () => {
  const now = Date.now();
  const e = (session, at = now) => ({ at, session, check: 'npm-test', tests: [], files: ['app/src/lib/cache.js'] });
  assert.equal(groups([e('a'), e('b')], []).length, 0);
  assert.equal(groups([e('a'), e('b'), e('c')], [])[0].key, 'npm-test:app/src/lib');
  assert.equal(groups([e('a'), e('b'), e('c', now - 91 * 86_400_000)], []).length, 0);
});

test('commands and results are parsed', () => {
  assert.deepEqual(checksIn('cd app && CI=1 npm test 2>&1 | tail -3; echo ok', '/r').map((c) => [c.check, c.dir, c.text]), [['npm-test', '/r/app', 'npm test']]);
  assert.deepEqual(failures(' FAIL  src/lib/cache.test.js > keeps\n FAIL  src/lib/cache.test.js > drops').targets, ['src/lib/cache.test.js']);
  const failed = { check: 'go-test', dir: '.', text: 'go test ./internal/...', tests: ['TestA'], targets: ['m/internal/x'] };
  const r = (text) => ({ check: 'go-test', dir: '.', text });
  assert.equal(covers(r('go test -run TestA ./internal/x'), 'ok  \tm/internal/x', failed), true);
  assert.equal(covers(r('go test -run TestB ./internal/x'), 'ok  \tm/internal/x', failed), false);
});

test('stale guidance is reported', () => {
  write('Makefile', 'test:\n\ttrue\n');
  write('CLAUDE.md', 'Run `make test`, `make gone` and `npm run nope`; see `internal/handler/a.go` and `internal/handler/b.go`.\n');
  write('.claude/rules/ok.md', '---\npaths:\n  - "internal/**"\n---\n\n- Mind the `handler`. (#12)\n');
  write('.claude/rules/bad.md', '---\npaths:\n  - "nowhere/**"\n---\n\n- Use `oldHelper`.\n');
  write('AGENTS.md', 'Read `.claude/rules/ok.md`.\n');
  const out = check(repo).problems.join('\n');
  for (const want of ['make target "gone"', 'npm script "nope"', 'path "internal/handler/b.go"', 'glob "nowhere/**"', '"oldHelper" isn\'t', 'no PR or commit cited', 'must contain only "@AGENTS.md"', "doesn't list .claude/rules/bad.md"]) assert.ok(out.includes(want), want);
  assert.doesNotMatch(out, /rules\/ok\.md|make target "test"|a\.go/);
});
