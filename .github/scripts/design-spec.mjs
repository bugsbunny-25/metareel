// The design spec as text, without its pictures (make design-spec). The file is about 10 MB, so
// agents read it through this: no argument lists the sections, an id or part of a name prints them.
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../docs/design/app-spec.html', import.meta.url), 'utf8');
const text = (h) =>
  h
    .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>|<button\b[\s\S]*?<\/button>|<img[^>]*>/g, '')
    .replace(/<(h[1-5]|p|li|tr|div)\b[^>]*>/g, (_, t) => (t === 'li' ? '\n- ' : t[0] === 'h' ? '\n\n## ' : '\n'))
    .replace(/<\/t[dh]>/g, ' | ')
    .replace(/<a class="pt"[^>]*>([^<]*)<\/a>/g, '$1, ')
    .replace(/<br>|<\/b>|<\/span>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/(, )?( \| )+(?=\n|$)/g, '').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();

const parts = [];
for (const [, id, body] of html.matchAll(/<section id="([\w-]+)">([\s\S]*?)<\/section>/g)) {
  const screens = [...body.matchAll(/<article class="scr[^"]*" id="(\w+)">([\s\S]*?)<\/article>/g)];
  if (!screens.length) parts.push({ id, name: id === 'found' ? 'Foundations' : text(body.match(/<h2>(.*?)<\/h2>/)[1]), body });
  // A screen's words come after its drawing.
  for (const [, sid, b] of screens) {
    const words = b.slice(b.lastIndexOf('<h3>'));
    parts.push({ id: sid, name: text(words.match(/<h3>(.*?)<\/h3>/)[1]), body: words });
  }
}

const q = process.argv.slice(2).join(' ').trim().toLowerCase();
const found = parts.filter((p) => p.id.toLowerCase() === q);
const show = found.length ? found : parts.filter((p) => q && p.name.toLowerCase().includes(q));
if (!q) console.log(parts.map((p) => `${p.id.padEnd(7)} ${p.name}`).join('\n'));
else if (show.length) console.log(show.map((p) => `[${p.id}] ${text(p.body)}`).join('\n\n'));
else {
  console.error(`Nothing called "${q}". Run it without a name for the list.`);
  process.exit(1);
}
