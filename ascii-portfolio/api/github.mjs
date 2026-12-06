// GET /api/github
// Returns the public GitHub data the page renders. The response is cached on
// Vercel's CDN for 15 minutes, so visitors share a handful of GitHub requests
// instead of hitting GitHub's per-IP rate limit from their own connection.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchState } from '../lib/github-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshotFile = path.join(here, '..', 'data', 'github.json');

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method not allowed' });
  }

  let body;
  try {
    body = await fetchState();
    body.source = 'live';
  } catch (err) {
    // GitHub rate-limited or unreachable: serve the snapshot committed to the repo.
    try {
      body = JSON.parse(await readFile(snapshotFile, 'utf8'));
      body.source = 'snapshot';
    } catch (e2) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({
        error: 'github unavailable',
        detail: String(err && err.message ? err.message : err)
      });
    }
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=900, stale-while-revalidate=3600');
  return res.status(200).send(JSON.stringify(body));
}
