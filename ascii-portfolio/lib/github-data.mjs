// Shared GitHub data helpers.
// Used by the Vercel function (api/github.mjs) and the snapshot script (scripts/snapshot.mjs).

export const USER = 'Shado-Maple';
const API = 'https://api.github.com';
const MAX_REPOS_WITH_COMMITS = 3; // most recently pushed repos
const COMMITS_PER_REPO = 100;
// Commits made by the snapshot workflow itself are noise on a page that shows
// the owner's git status, so they are kept out of the feed. Without this the
// newest commit is almost always "chore: refresh GitHub snapshot", which made
// the hero art rewrite itself to "CHORE" for every visitor.
const SNAPSHOT_COMMIT = /^chore: refresh GitHub snapshot/i;

async function gh(path) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ascii-portfolio'
  };
  // Optional: raises the rate limit from 60 to 5000 requests/hour when set.
  // (This module is also imported in the browser, where process is undefined.)
  if (typeof process !== 'undefined' && process.env && process.env.GITHUB_TOKEN) {
    headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  }
  const r = await fetch(API + path, { headers });
  if (!r.ok) throw new Error('GitHub API responded ' + r.status + ' for ' + path);
  return r.json();
}

// Keep only the fields the page renders so the payload stays small.
function trimUser(u) {
  return {
    login: u.login,
    name: u.name,
    bio: u.bio,
    public_repos: u.public_repos,
    followers: u.followers
  };
}

function trimRepo(r) {
  return {
    name: r.name,
    html_url: r.html_url,
    description: r.description,
    language: r.language,
    default_branch: r.default_branch,
    stargazers_count: r.stargazers_count,
    forks_count: r.forks_count,
    pushed_at: r.pushed_at
  };
}

function trimCommit(c, repo) {
  return {
    sha: c.sha.slice(0, 7),
    id: c.sha,
    msg: String(c.commit && c.commit.message ? c.commit.message : '').split('\n')[0],
    date: c.commit && c.commit.author ? c.commit.author.date : c.commit.committer.date,
    repo: repo.name,
    branch: repo.default_branch,
    url: c.html_url
  };
}

// The commit history is the most reliable "git status" source: unlike the
// events API it is not delayed and it covers every branch tip we ask for.
export async function fetchState() {
  const [user, repos] = await Promise.all([
    gh('/users/' + USER),
    gh('/users/' + USER + '/repos?per_page=100&sort=pushed')
  ]);
  const recent = repos.slice(0, MAX_REPOS_WITH_COMMITS);
  const lists = await Promise.all(recent.map((repo) =>
    gh('/repos/' + USER + '/' + repo.name + '/commits?per_page=' + COMMITS_PER_REPO).catch(() => [])
  ));
  const commits = [];
  lists.forEach((list, i) => {
    if (Array.isArray(list)) list.forEach((c) => commits.push(trimCommit(c, recent[i])));
  });
  commits.sort((a, b) => new Date(b.date) - new Date(a.date));
  return {
    user: trimUser(user),
    repos: repos.map(trimRepo),
    commits: commits.filter((c) => !SNAPSHOT_COMMIT.test(c.msg)),
    fetchedAt: Date.now()
  };
}
