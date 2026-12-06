// Writes data/github.json: the GitHub data the site falls back to when the
// live API is rate-limited. Run by .github/workflows/refresh-snapshot.yml.
//
//   node scripts/snapshot.mjs
//
// Set GITHUB_TOKEN to raise the rate limit (the Action provides one automatically).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchState } from '../lib/github-data.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'data', 'github.json');

const state = await fetchState();
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(state, null, 2) + '\n');
console.log('snapshot written: ' + state.repos.length + ' repos, ' + state.commits.length + ' commits');
