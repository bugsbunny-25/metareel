// Fails when a generated file is out of date with its source: the API types
// (internal/openapi/spec/public.yaml), the theme tokens (app/src/tokens.css) or the
// open source licence list (the dependencies under node_modules).
// Used by CI. It regenerates them, so after a failure review and commit the changes.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = ['src/api/schema.ts', 'src/theme/tokens.ts', 'src/data/licenses.json'];
const read = () => files.map((file) => readFileSync(file, 'utf8'));

// Compared with what was on disk, not with git: a regenerated file you haven't committed is fine.
const before = read();
execSync('npm run --silent gen:api', { stdio: 'inherit' });
execSync('npm run --silent gen:theme', { stdio: 'inherit' });
execSync('npm run --silent gen:licenses', { stdio: 'inherit' });
const after = read();
const stale = files.filter((_, i) => before[i] !== after[i]);
if (stale.length) {
  console.error(`\nGenerated files were out of date and are now regenerated: ${stale.join(', ')}. Review and commit them.`);
  process.exit(1);
}
console.log('generated files are up to date');
