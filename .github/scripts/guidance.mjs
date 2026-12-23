// Checks the instructions agents load (AGENTS.md, CLAUDE.md, rules, project skills, agents, design specs)
// against the repo, so they can't quietly go stale (make guidance-check):
// paths, make targets and npm scripts exist; each rule's globs match files; the names in a
// rule still exist in the files it covers and each lesson cites its evidence; sizes stay small.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, matchesGlob, resolve } from 'node:path';

const MAX_LINES = { 'AGENTS.md': 120, 'mobile/AGENTS.md': 100, rule: 40, skill: 400, spec: 300 };

export function check(root) {
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
  const top = new Set(tracked.map((f) => f.split('/')[0]));
  const dirs = new Set(tracked.flatMap((f) => f.split('/').map((_, i, p) => p.slice(0, i).join('/'))));
  const generated = (p) => /(^|\/)(node_modules|dist|ios|android|data|tmp|bin|\.tools)(\/|$)|\.env$|settings\.local/.test(p);

  const lock = existsSync(join(root, '.claude/skills/vendored.json')) ? JSON.parse(read('.claude/skills/vendored.json')) : { sources: [] };
  const vendored = new Set((lock.sources ?? []).flatMap((s) => (Array.isArray(s.skills) ? s.skills : Object.keys(s.skills ?? {})).map((k) => k.name ?? k)));
  const list = (d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)) : []);
  const files = [
    ...['AGENTS.md', 'CLAUDE.md', 'mobile/CLAUDE.md', 'mobile/AGENTS.md'].filter((f) => existsSync(join(root, f))),
    ...list('.claude/rules').filter((f) => f.endsWith('.md')).map((f) => `.claude/rules/${f}`),
    ...list('.claude/agents').filter((f) => f.endsWith('.md')).map((f) => `.claude/agents/${f}`),
    ...list('.claude/skills').filter((d) => !vendored.has(d) && existsSync(join(root, '.claude/skills', d, 'SKILL.md'))).map((d) => `.claude/skills/${d}/SKILL.md`),
    ...list('docs/design').filter((f) => f.endsWith('.md')).map((f) => `docs/design/${f}`),
  ];

  const targets = new Set([...read('Makefile').matchAll(/^([\w-]+):/gm)].map((m) => m[1]));
  const scripts = new Set(['app', 'web', 'mobile'].filter((d) => existsSync(join(root, d, 'package.json'))).flatMap((d) => Object.keys(JSON.parse(read(`${d}/package.json`)).scripts ?? {})));

  const problems = [];
  for (const file of files) {
    const text = read(file);
    const say = (msg) => problems.push(`${file}: ${msg}`);
    const rule = file.startsWith('.claude/rules/');
    const count = text.trimEnd().split('\n').length;
    const max = MAX_LINES[file] ?? (rule ? MAX_LINES.rule : file.startsWith('docs/design/') ? MAX_LINES.spec : MAX_LINES.skill);
    if (count > max) say(`${count} lines, over ${max}: cut or move something before adding`);

    const code = [...text.matchAll(/```[\s\S]*?```|`([^`\n]+)`/g)].map((m) => m[1] ?? m[0]);
    for (const c of code) {
      for (const [, t] of c.matchAll(/(?:^|[\s;&(])make ([a-z][\w-]*)/g)) if (!targets.has(t)) say(`no make target "${t}"`);
      for (const [, s] of c.matchAll(/npm run ([\w:-]+)/g)) if (!scripts.has(s)) say(`no npm script "${s}"`);
    }
    for (const [, span] of text.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)) {
      const path = span.replace(/:\d+$/, '').replace(/^\.\//, '').replace(/\/$/, '');
      if (!/^[\w.@()-]+(\/[\w.@(),-]+)+$/.test(path) || /NNN|[<*]/.test(path) || generated(path)) continue;
      const base = file.startsWith('mobile/') ? 'mobile' : '';
      const candidates = [path, join(base, path)];
      if (!top.has(path.split('/')[0]) && !(base && existsSync(join(root, base, path.split('/')[0])))) continue;
      if (!candidates.some((p) => existsSync(join(root, p)) || dirs.has(p))) say(`no such path "${path}"`);
    }
    for (const [, link] of text.matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)) {
      if (!existsSync(resolve(root, dirname(file), link))) say(`broken link "${link}"`);
    }
    if (rule) checkRule(text, say);
  }
  // Every agent reads AGENTS.md; Claude reads it through CLAUDE.md. Other agents don't load rules.
  for (const d of ['', 'mobile/']) {
    if (existsSync(join(root, `${d}AGENTS.md`)) && (!existsSync(join(root, `${d}CLAUDE.md`)) || read(`${d}CLAUDE.md`).trim() !== '@AGENTS.md')) {
      problems.push(`${d}CLAUDE.md: must contain only "@AGENTS.md"; put instructions in ${d}AGENTS.md`);
    }
  }
  for (const f of files.filter((f) => f.startsWith('.claude/rules/'))) {
    if (existsSync(join(root, 'AGENTS.md')) && !read('AGENTS.md').includes(f)) problems.push(`AGENTS.md: doesn't list ${f} for agents that don't load rules`);
  }
  return { files, problems };

  function checkRule(text, say) {
    const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
    const globs = [...front.matchAll(/^\s*-\s*["']?([^"'\n]+)["']?\s*$/gm)].map((m) => m[1]);
    if (!globs.length) return say('no paths: in the frontmatter, so it loads in every session');
    const covered = tracked.filter((f) => globs.some((g) => matchesGlob(f, g)));
    for (const g of globs) if (!tracked.some((f) => matchesGlob(f, g))) say(`paths glob "${g}" matches nothing`);
    const source = covered.filter((f) => /\.(go|js|ts|tsx|svelte|sql|css)$/.test(f) && existsSync(join(root, f))).map(read).join('\n');
    const body = text.slice(text.indexOf('\n---', 3) + 4);
    for (const [, name] of body.matchAll(/`([A-Za-z_][\w.]*)(?:\(\))?`/g)) {
      const last = name.split('.').at(-1);
      if (last.length > 3 && !/^(js|ts|go|md|svelte)$/.test(last) && !source.includes(last)) say(`"${name}" isn't in the files this rule covers`);
    }
    for (const lesson of body.split(/\n(?=- )/).filter((l) => l.startsWith('- '))) {
      if (!/#\d+|\b[0-9a-f]{8,}\b/.test(lesson)) say(`no PR or commit cited: "${lesson.slice(2, 60).replace(/\n/g, ' ')}…"`);
    }
  }
}

if (import.meta.main) {
  const { files, problems } = check(join(import.meta.dirname, '../..'));
  for (const p of problems) console.log(p);
  console.log(`${files.length} files checked, ${problems.length} problem${problems.length === 1 ? '' : 's'}.`);
  process.exit(problems.length ? 1 : 0);
}
