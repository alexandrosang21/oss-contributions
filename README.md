# oss-contributions

A public record of upstream open-source contributions, built from the GitHub API
and published to GitHub Pages.

**https://alexandrosang21.github.io/oss-contributions**

## How it works

`scripts/fetch-contributions.mjs` queries the GitHub API for pull requests
authored and issues opened or commented on, then writes `src/data/contributions.json`.
Astro renders that at build time into a single static page.

The fetch runs on every deploy, so pull request states on the site reflect the
last build rather than whenever someone remembered to edit a list.

## What it excludes

- **Own repositories.** Searches use `-user:<username>`, since a self-merged PR
  in your own project is not an upstream contribution.
- **Private work.** Searches use `is:public`, so private repositories never
  appear, even in a local run with a token that can read them. `EXCLUDE_REPOS`
  (comma separated) can hide a public repo too.

Everything published is already public on GitHub. No private notes, no internal
scoring, no assessments of other people's issues.

## Running locally

```bash
npm install
GITHUB_TOKEN=$(gh auth token) npm run fetch
npm run dev
```

`npm run fetch` needs a token because unauthenticated search is 10 requests per
minute, which the script exhausts immediately.

## Deploying

Pushing to `main` triggers `.github/workflows/deploy.yml`, which fetches fresh
data, builds, and publishes to Pages. It also runs on a weekday schedule so the
site keeps up with PRs being merged or closed upstream.

GitHub turns off scheduled workflows after 60 days without repository activity.
To avoid that, the workflow commits a snapshot of `src/data/contributions.json`
once the repo has gone 30 days without a commit.

Requires **Settings → Pages → Source: GitHub Actions** enabled once on the repo.

`astro.config.mjs` sets `base: '/oss-contributions'`. Renaming the repository
means changing that too, or every asset 404s.
