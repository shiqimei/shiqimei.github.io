// scripts/wait-for-checks.js (BLO-74): Deploy Pages publishes only when Check links and Lighthouse both passed on
// the commit. The verdict on its own, then the script against a stand-in GitHub API whose runs change while it waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import { spawn } from 'child_process';
import { latestRun, verdict, WORKFLOWS } from '../wait-for-checks.js';

const SHA = 'a'.repeat(40);
const run = (o) => ({ id: 1, head_sha: SHA, event: 'push', status: 'completed', conclusion: 'success', created_at: '2026-12-04T01:00:00Z', ...o });

test('the newest push or manual run of the commit decides; pull request and other commits do not', () => {
  const runs = [
    run({ id: 1, conclusion: 'failure', created_at: '2026-12-04T01:00:00Z' }),
    run({ id: 2, event: 'workflow_dispatch', created_at: '2026-12-04T01:05:00Z' }),
    run({ id: 3, event: 'pull_request', conclusion: 'failure', created_at: '2026-12-04T01:09:00Z' }),
    run({ id: 4, head_sha: 'b'.repeat(40), conclusion: 'failure', created_at: '2026-12-04T01:10:00Z' }),
  ];
  assert.equal(latestRun(runs, SHA).id, 2);
  assert.equal(latestRun([runs[2], runs[3]], SHA), null);
});

test('deploy only when every check passed; any red, cancelled or timed-out check stops it', () => {
  const ok = run({});
  assert.equal(verdict({ a: ok, b: ok }), 'pass');
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', 'action_required', 'startup_failure', null]) {
    assert.equal(verdict({ a: ok, b: run({ conclusion }) }), 'fail', conclusion);
  }
  assert.equal(verdict({ a: ok, b: run({ status: 'in_progress', conclusion: null }) }), 'wait');
  assert.equal(verdict({ a: ok, b: run({ status: 'queued', conclusion: null }) }), 'wait');
  assert.equal(verdict({ a: ok, b: null }), 'wait');
  // a red check fails at once, without waiting for the other one
  assert.equal(verdict({ a: run({ status: 'in_progress', conclusion: null }), b: run({ conclusion: 'failure' }) }), 'fail');
});

test('it waits for Check links and Lighthouse, the two push checks of main', () => {
  assert.deepEqual(WORKFLOWS, ['check-links.yml', 'lighthouse.yml']);
  for (const wf of WORKFLOWS) {
    const yml = fs.readFileSync(`.github/workflows/${wf}`, 'utf8');
    assert.match(yml, /^on:\n {2}push:\n {4}branches: \[main\]\n/m, `${wf} runs on every push to main (no path filter)`);
  }
  const pages = fs.readFileSync('.github/workflows/pages.yml', 'utf8');
  assert.match(pages, /^ {2}deploy:\n {4}needs: \[checks, build\]$/m, 'deploy needs the checks job');
  assert.match(pages, /^ {2}checks:\n[\s\S]*?node scripts\/wait-for-checks\.js/m);
});

// Stand-in API: state[wf] is a list of runs; poll n (one request per workflow) first applies timeline[n].
async function withApi(timeline, fn) {
  const state = { 'check-links.yml': [], 'lighthouse.yml': [] };
  let calls = 0;
  const server = http.createServer((req, res) => {
    const m = /\/repos\/o\/r\/actions\/workflows\/([^/]+)\/runs\?head_sha=([0-9a-f]+)/.exec(req.url);
    if (!m || !(m[1] in state)) { res.writeHead(404); return res.end('{}'); }
    calls++;
    const step = timeline[Math.min(Math.floor((calls - 1) / 2), timeline.length - 1)];
    step(state);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ workflow_runs: state[m[1]] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

function runScript(api, extra = []) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['scripts/wait-for-checks.js', '--sha', SHA, '--interval', '0.05', '--wait', '5', ...extra], {
      env: { ...process.env, GITHUB_API_URL: api, GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 't' },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

const pending = (o) => run({ status: 'in_progress', conclusion: null, ...o });

test('waits while the checks run, then lets the deploy go when both pass', async () => {
  const { code, out } = await withApi([
    (s) => { s['check-links.yml'] = [pending({ name: 'Check links' })]; },
    (s) => { s['lighthouse.yml'] = [pending({ name: 'Lighthouse' })]; },
    (s) => { s['lighthouse.yml'] = [run({ name: 'Lighthouse' })]; },
    (s) => { s['check-links.yml'] = [run({ name: 'Check links' })]; },
  ], runScript);
  assert.equal(code, 0, out);
  assert.match(out, /no run of this commit yet/);
  assert.match(out, /in_progress/);
  assert.match(out, /All checks passed: deploying/);
});

test('a failed check stops the deploy and is named', async () => {
  const { code, out } = await withApi([
    (s) => { s['check-links.yml'] = [pending({ name: 'Check links' })]; s['lighthouse.yml'] = [run({ name: 'Lighthouse' })]; },
    (s) => { s['check-links.yml'] = [run({ name: 'Check links', conclusion: 'failure', html_url: 'https://x/runs/9' })]; },
  ], runScript);
  assert.equal(code, 1, out);
  assert.match(out, /Not deployed: a check did not pass/);
  assert.match(out, /Check links failure .*https:\/\/x\/runs\/9/);
  assert.doesNotMatch(out, /deploying/);
});

test('a check that never starts, or never finishes, stops the deploy', async () => {
  let r = await withApi([(s) => { s['lighthouse.yml'] = [run({})]; }], (api) => runScript(api, ['--missing', '0.3']));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /no run of check-links\.yml for this commit/);
  r = await withApi([(s) => { s['lighthouse.yml'] = [run({})]; s['check-links.yml'] = [pending({})]; }],
    (api) => runScript(api, ['--wait', '0.5']));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /checks still running after 0\.5s/);
});

test('a re-run that turns green counts: the newest attempt decides', async () => {
  const { code, out } = await withApi([
    (s) => { s['check-links.yml'] = [pending({ run_attempt: 2 })]; s['lighthouse.yml'] = [run({})]; },
    (s) => { s['check-links.yml'] = [run({ run_attempt: 2 })]; },
  ], runScript);
  assert.equal(code, 0, out);
  assert.match(out, /attempt 2/);
});
