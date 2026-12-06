# ascii-portfolio

An **ASCII portfolio that modifies itself** and shows **live git status**.

Built by [Shado-Maple](https://github.com/Shado-Maple) — plain HTML + CSS + JavaScript, no build step, no dependencies.

## What's inside

- **Self-modifying ASCII engine** — the hero art is a 5×5 block font rendered live in the DOM. It glitches, scrambles and re-writes itself; hover the art and it reacts to your cursor. The blocks are drawn with CSS, not font glyphs, so the art stays solid on every device.
- **Git-driven mutations** — when a new commit shows up on GitHub, the hero art rewrites itself using the first word of the commit message.
- **Live git status panel** — branch, last commit, recent commits, repos active in the last 7 days, commits in the last 30 days.
- **ASCII contribution graph** — 16 weeks of commits rendered with `░ ▒ ▓ █`.
- **Interactive terminal** — `help`, `whoami`, `projects`, `git`, `log`, `skills`, `contrib`, `ls`, `cat`, `theme`, `morph`, `sync`, `open`, `clear` and more. Command history with ↑/↓. Press `/` anywhere to focus the prompt.
- **Three themes** — `matrix`, `amber`, `cyan` (saved in `localStorage`).

## How the git data reaches the page

Visitors often get rate-limited by GitHub's API (60 requests/hour per IP, shared by everyone on the same mobile carrier). So the page tries these sources in order:

1. **`/api/github`** — a Vercel function that fetches GitHub server-side and is cached on Vercel's CDN for 15 minutes, so all visitors share a few requests.
2. **GitHub's API from the browser** — the same module (`lib/github-data.mjs`) runs client-side as a fallback.
3. **`data/github.json`** — a snapshot committed to this repo, so the page still shows real data when everything else is rate-limited.
4. **`localStorage`** — the last successful response from this browser.

The snapshot is refreshed by [`.github/workflows/refresh-snapshot.yml`](.github/workflows/refresh-snapshot.yml): it runs on every push and every 30 minutes, and commits **only when the data actually changed** (new commits or repos). Each of those commits triggers a Vercel deploy, so the deployed snapshot stays current.

The commit list comes from the default branch of your three most recently pushed repos (up to 100 commits each).

## Run locally

```bash
cd ascii-portfolio
python3 -m http.server 8000
# open http://localhost:8000
```

Locally there is no `/api/github` function, so the page uses the browser's direct GitHub calls.

## Customise

| What | Where |
| --- | --- |
| GitHub username | `USER` in `lib/github-data.mjs` and `app.js` |
| Repo shown as "you are here" | `SELF_REPO` in `app.js` |
| Words the hero cycles through | `WORDS` in `app.js` |
| Taglines | `TAGLINES` in `app.js` |
| About text | `index.html` → `whoami` section |
| Languages panel | `languagesText()` in `app.js` (replace it with hand-picked skills if you prefer) |
| Colours | CSS variables in `:root` in `style.css` |

## Deploy

Static site with one serverless function — deploys as-is on Vercel (framework: Other, no build command).

Optional: add a `GITHUB_TOKEN` environment variable in Vercel to raise the function's GitHub rate limit from 60 to 5000 requests/hour.

## Credits

- [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (self-hosted in `fonts/`, MIT licence).
