#!/usr/bin/env node
// Collect this account's upstream open-source activity into a JSON file the
// site renders at build time.
//
//   GITHUB_TOKEN=... node scripts/fetch-contributions.mjs
//
// Everything here is already public on GitHub. Nothing private is read or
// written: no notes, no scoring, no internal assessments of anyone's issue.
//
// Runs in CI on each deploy, so the published site reflects the state of the
// PRs at build time rather than whenever it was last edited by hand.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const USER = process.env.GH_USER || 'alexandrosang21';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

if (!TOKEN) {
  console.error('No GITHUB_TOKEN. Unauthenticated search is 10 req/min and will rate-limit.');
  process.exit(1);
}

const API = 'https://api.github.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GitHub's secondary rate limit trips well below the documented search budget,
// so requests are serialised with generous spacing rather than parallelised.
let lastSearch = 0;
async function gh(path, params = {}, { search = false } = {}) {
  if (search) {
    const gap = Date.now() - lastSearch;
    if (gap < 8000) await sleep(8000 - gap);
    lastSearch = Date.now();
  }
  const url = new URL(path.startsWith('http') ? path : API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'oss-contributions-site',
      },
    });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) {
      const wait = Math.min(2 ** attempt * 5000, 45000);
      console.error(`  ${res.status} on ${url.pathname}, waiting ${wait / 1000}s`);
      await sleep(wait);
      continue;
    }
    throw new Error(`GitHub ${res.status} ${url.pathname}`);
  }
  throw new Error(`exhausted retries for ${url.pathname}`);
}

const repoOf = (item) => item.repository_url?.split('/').slice(-2).join('/') ?? '';

/**
 * `-user:USER` excludes their own repos: self-merged PRs are not contributions.
 * `is:public` keeps private repos out even when the token could read them, as a
 * local run with a personal token can.
 */
const UPSTREAM = `is:public -user:${USER}`;

// Public repos to keep off the site, comma separated. Private ones never reach
// this point (`is:public` above), so don't name them here: this file is public.
const EXCLUDE = new Set(
  (process.env.EXCLUDE_REPOS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
const excluded = (repo) => EXCLUDE.has(repo.toLowerCase());

async function pullRequests() {
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const res = await gh(
      '/search/issues',
      { q: `is:pr author:${USER} ${UPSTREAM}`, sort: 'created', order: 'desc', per_page: 100, page },
      { search: true },
    );
    const items = res?.items ?? [];
    for (const it of items) {
      const repo = repoOf(it);
      if (excluded(repo)) continue;
      // The search payload lacks merge state, so ask the PR endpoint directly.
      const pr = await gh(`/repos/${repo}/pulls/${it.number}`);
      out.push({
        type: 'pr',
        repo,
        number: it.number,
        title: it.title,
        url: it.html_url,
        createdAt: it.created_at,
        state: pr?.merged_at ? 'merged' : it.state,
        mergedAt: pr?.merged_at ?? null,
        additions: pr?.additions ?? null,
        deletions: pr?.deletions ?? null,
        changedFiles: pr?.changed_files ?? null,
      });
    }
    if (items.length < 100) break;
  }
  return out;
}

/**
 * Issues this account opened or commented on. Two searches, because `commenter:`
 * leaves out an issue whose author never replied in their own thread.
 */
async function issueThreads() {
  const found = new Map();
  for (const role of ['author', 'commenter']) {
    const res = await gh(
      '/search/issues',
      { q: `is:issue ${role}:${USER} ${UPSTREAM}`, sort: 'updated', order: 'desc', per_page: 100 },
      { search: true },
    );
    for (const it of res?.items ?? []) found.set(it.html_url, it);
  }

  const out = [];
  for (const it of found.values()) {
    const repo = repoOf(it);
    if (excluded(repo)) continue;
    const opened = it.user?.login === USER;
    // Only surface threads actually contributed to, and record when.
    const comments = await gh(`/repos/${repo}/issues/${it.number}/comments`, { per_page: 100 });
    const mine = (Array.isArray(comments) ? comments : []).filter((c) => c.user?.login === USER);
    if (!opened && !mine.length) continue;
    // An issue they opened starts with the issue itself, not a later reply.
    const first = opened ? it : mine[0];
    out.push({
      type: 'issue',
      repo,
      number: it.number,
      title: it.title,
      url: first.html_url,
      createdAt: first.created_at,
      state: it.state,
      commentCount: mine.length,
    });
  }
  return out;
}

async function repoMeta(names) {
  const meta = {};
  for (const name of names) {
    const r = await gh(`/repos/${name}`);
    if (r) {
      meta[name] = {
        stars: r.stargazers_count,
        description: r.description,
        language: r.language,
      };
    }
  }
  return meta;
}

console.error(`Collecting upstream activity for ${USER}...`);
const prs = await pullRequests();
console.error(`  ${prs.length} pull requests`);
const issues = await issueThreads();
console.error(`  ${issues.length} issue threads`);

const items = [...prs, ...issues].sort(
  (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
);

const repos = [...new Set(items.map((i) => i.repo))];
console.error(`  ${repos.length} distinct repos, fetching metadata...`);
const meta = await repoMeta(repos);

const data = {
  user: USER,
  generatedAt: new Date().toISOString(),
  totals: {
    prs: prs.length,
    merged: prs.filter((p) => p.state === 'merged').length,
    open: prs.filter((p) => p.state === 'open').length,
    issues: issues.length,
    repos: repos.length,
    stars: repos.reduce((n, r) => n + (meta[r]?.stars ?? 0), 0),
  },
  repos: meta,
  items,
};

mkdirSync(join(ROOT, 'src', 'data'), { recursive: true });
writeFileSync(join(ROOT, 'src', 'data', 'contributions.json'), JSON.stringify(data, null, 2));
console.error(`\nWrote src/data/contributions.json`);
console.error(
  `  ${data.totals.prs} PRs (${data.totals.merged} merged, ${data.totals.open} open), ` +
    `${data.totals.issues} issue threads, ${data.totals.repos} repos`,
);
