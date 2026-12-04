#!/usr/bin/env node
// Deploy only what passed (BLO-74): the "checks" job of Deploy Pages runs this before anything is built or published.
// It waits until the Check links and Lighthouse runs of the same commit have finished and exits 0 only when both
// passed. When one of them fails (or is cancelled, or never starts) it exits 1 and names it, so the deploy job, which
// needs this one, does not run and the live site stays as it was.
//
// For each workflow it takes the newest run of the commit that is not a pull_request run (push, or a manual run).
// A run being re-run counts as unfinished again, so re-running Deploy Pages after a check was re-run green publishes.
// While a run is still going it also reads that attempt's jobs (BLO-75): one job that already ended failed, cancelled
// or timed out fails the check at once, without waiting for its slowest sibling (the run can no longer pass).
//
//   node scripts/wait-for-checks.js [--sha <commit>] [--workflows check-links.yml,lighthouse.yml]
//                                   [--interval 20] [--wait 3000] [--missing 300]
// Needs GITHUB_REPOSITORY and a token with actions: read in GITHUB_TOKEN (the workflow passes github.token).
// --wait: seconds to wait in total; --missing: seconds a workflow may have no run of the commit yet.
import { fileURLToPath } from 'url';

export const WORKFLOWS = ['check-links.yml', 'lighthouse.yml'];

// The run that decides for one workflow: newest non-PR run of the commit, or null.
export function latestRun(runs, sha) {
  const mine = runs.filter((r) => r.head_sha === sha && r.event !== 'pull_request');
  mine.sort((a, b) => (Date.parse(b.created_at) - Date.parse(a.created_at)) || (b.id - a.id));
  return mine[0] || null;
}

// A job that ended this way makes its run fail whatever the other jobs do. Skipped (an `if:` that was false) and
// neutral do not; a job still running has no conclusion yet.
const JOB_OK = new Set(['success', 'skipped', 'neutral']);
export function failedJobs(jobs) {
  return (jobs || []).filter((j) => j.status === 'completed' && !JOB_OK.has(j.conclusion));
}

// state of one workflow: 'missing' | 'pending' | 'passed' | 'failed'. run.jobs, when read, are the jobs of the
// run's current attempt.
export function stateOf(run) {
  if (!run) return 'missing';
  if (run.status !== 'completed') return failedJobs(run.jobs).length ? 'failed' : 'pending';
  return run.conclusion === 'success' ? 'passed' : 'failed';
}

// Overall verdict from { workflow: run|null }: 'pass' when every run passed, 'fail' as soon as one finished without
// passing, else 'wait'.
export function verdict(byWorkflow) {
  const states = Object.values(byWorkflow).map(stateOf);
  if (states.includes('failed')) return 'fail';
  return states.every((s) => s === 'passed') ? 'pass' : 'wait';
}

export function describe(wf, run) {
  const s = stateOf(run);
  if (s === 'missing') return `${wf}: no run of this commit yet`;
  const what = run.status !== 'completed' ? run.status : run.conclusion;
  const jobs = run.status !== 'completed' ? failedJobs(run.jobs).map((j) => `; job "${j.name}" ${j.conclusion}${j.html_url ? ` ${j.html_url}` : ''}`).join('') : '';
  return `${wf}: ${run.name || wf} ${what} (attempt ${run.run_attempt || 1}) ${run.html_url || ''}${jobs}`.trim();
}

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([\w-]+)$/.exec(argv[i]);
    if (m) o[m[1]] = argv[++i];
  }
  return o;
}

async function get(url, token) {
  const res = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function fetchRuns(api, repo, token, wf, sha) {
  return (await get(`${api}/repos/${repo}/actions/workflows/${wf}/runs?head_sha=${sha}&per_page=100`, token)).workflow_runs || [];
}

// The jobs of the attempt that is running now (an earlier attempt's red job must not fail a re-run)
async function fetchJobs(api, repo, token, run) {
  return (await get(`${api}/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs?per_page=100`, token)).jobs || [];
}

async function main() {
  const o = args(process.argv.slice(2));
  const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const sha = o.sha || process.env.GITHUB_SHA;
  const workflows = (o.workflows ? o.workflows.split(',') : WORKFLOWS).filter(Boolean);
  const interval = Number(o.interval ?? 20) * 1000;
  const wait = Number(o.wait ?? 3000) * 1000;
  const missing = Number(o.missing ?? 300) * 1000;
  if (!repo || !sha) {
    console.error('wait-for-checks: GITHUB_REPOSITORY and --sha (or GITHUB_SHA) are required');
    process.exit(2);
  }
  console.log(`Deploying ${sha} only after ${workflows.join(' and ')} pass on it`);
  const start = Date.now();
  let errors = 0;
  for (;;) {
    const by = {};
    try {
      for (const wf of workflows) {
        const run = latestRun(await fetchRuns(api, repo, token, wf, sha), sha);
        if (run && run.status !== 'completed') run.jobs = await fetchJobs(api, repo, token, run);
        by[wf] = run;
      }
      errors = 0;
    } catch (e) {
      // A passing blip of the API is not a failed check; give up only when it keeps failing.
      if (++errors >= 5) {
        console.error(`wait-for-checks: GitHub API keeps failing: ${e.message}`);
        process.exit(1);
      }
      console.log(`GitHub API error (${errors}/5), retrying: ${e.message}`);
      await new Promise((r) => setTimeout(r, interval));
      continue;
    }
    const elapsed = Date.now() - start;
    const v = verdict(by);
    const lines = workflows.map((wf) => describe(wf, by[wf]));
    console.log(`[${Math.round(elapsed / 1000)}s] ${lines.join(' | ')}`);
    if (v === 'pass') {
      console.log('All checks passed: deploying.');
      return;
    }
    const stuck = workflows.filter((wf) => !by[wf] && elapsed >= missing);
    if (v === 'fail' || stuck.length || elapsed >= wait) {
      const why = v === 'fail'
        ? 'a check did not pass'
        : stuck.length ? `no run of ${stuck.join(', ')} for this commit after ${missing / 1000}s` : `checks still running after ${wait / 1000}s`;
      console.error(`::error::Not deployed: ${why}. The live site is unchanged.`);
      for (const l of lines) console.error(`  ${l}`);
      console.error('If a re-run of the check passes, re-run this Deploy Pages run (gh run rerun <id>) to publish it; the next push to main deploys anyway.');
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
