# ascii-portfolio

An **ASCII portfolio that modifies itself** and shows **live Git status**.

Built by [Shado-Maple](https://github.com/Shado-Maple) — plain HTML + CSS + JavaScript. No build step, no dependencies.

## What's inside

- **Self-modifying ASCII engine** — the hero art is a 5×5 block font rendered live in the DOM. It glitches, scrambles, and re-writes itself; hover the art and it reacts to your cursor.
- **Git-driven mutations** — the page polls the GitHub API every 5 minutes. When a new push is detected, the hero art rewrites itself using the first word of the commit message.
- **Live git status panel** — branch, last push, recent commits, repos touched in 7 days, commits in 30 days.
- **ASCII contribution graph** — 16 weeks of push activity rendered with `░ ▒ ▓ █`.
- **Interactive terminal** — `help`, `whoami`, `projects`, `git`, `log`, `skills`, `ls`, `cat`, `theme`, `morph`, `sync`, `open`, `clear`, and more. Command history with ↑/↓. Press `/` anywhere to focus the prompt.
- **Three themes** — `matrix`, `amber`, `cyan` (saved in `localStorage`).

## Run locally

```bash
cd ascii-portfolio
python3 -m http.server 8000
# open http://localhost:8000
```

## Customise

| What | Where |
| --- | --- |
| GitHub username | `USER` at the top of `app.js` |
| Repo shown as "you are here" | `SELF_REPO` in `app.js` |
| Languages panel | computed live from your repos' primary language (replace `languagesText()` in `app.js` to show hand-picked skills) |
| Taglines | `TAGLINES` in `app.js` |
| About text | `index.html` → `whoami` section and `FILES['about.txt']` in `app.js` |
| Colours | CSS variables in `:root` in `style.css` |

## Deploy

Static site — deploys as-is on Vercel (framework: Other, no build command).

## Notes

- GitHub's unauthenticated API allows 60 requests/hour per visitor. The page makes 3–4 requests per sync and caches results in `localStorage`.
- "Commits (30d)" is derived from public `PushEvent`s (GitHub keeps roughly the last 90 days), so it is an approximation.
