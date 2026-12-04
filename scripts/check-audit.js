#!/usr/bin/env node
// Known vulnerabilities in the npm dependencies (BLO-77). The "Dependency audit" workflow runs this on every push to
// main, on pull requests and every Monday, because a package that was clean when it was added can get an advisory any
// day. It reads package-lock.json (nothing is installed), asks the registry's audit endpoint (`npm audit --json`) and
// fails when a package has a high or critical advisory. Each one is listed with the installed version, why it is in
// the tree, the advisory, the version that fixes it (GitHub's advisory database) and what to run. Lower severities
// are listed but do not fail.
//
// Not a Deploy Pages gate on purpose: an advisory published upstream must not stop a post from going out. The
// workflow turns red on its own and is fixed by the next commit (see CLAUDE.md, "Dependencies").
//
//   node scripts/check-audit.js [--dir <folder with package-lock.json>] [--level low|moderate|high|critical]
// Exit 0 clean (below --level, default high), 1 a vulnerability at or above it, 2 the audit could not run.
// npm_config_registry points the audit at another registry (the test uses a stand-in); CHECK_AUDIT_ADVISORY_API
// replaces https://api.github.com for the "fixed in" lookup, GITHUB_TOKEN is sent to it when set.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';

export const LEVELS = ['info', 'low', 'moderate', 'high', 'critical'];
const rank = (s) => LEVELS.indexOf(s);

// `npm audit --json`: its exit status says only "something was found", so the JSON decides. Rejects when npm gave
// no report (no lockfile, registry down), so a broken audit is never read as a clean one.
export function runAudit(dir) {
  return new Promise((resolve, reject) => {
    execFile('npm', ['audit', '--json'], { cwd: dir, maxBuffer: 64 << 20, env: process.env }, (err, stdout, stderr) => {
      let report;
      try { report = JSON.parse(stdout); } catch {
        return reject(new Error(`npm audit gave no JSON report${err ? ` (exit ${err.code})` : ''}: ${(stderr || stdout).trim().slice(0, 600)}`));
      }
      if (report.error || !report.vulnerabilities || !report.metadata) {
        return reject(new Error(`npm audit failed: ${JSON.stringify(report.error || report).slice(0, 600)}`));
      }
      resolve(report);
    });
  });
}

// One entry per vulnerable package, most severe first: its own advisories (`via` objects) and the vulnerable
// packages it is only in the list because of (`via` strings, for a package that depends on a vulnerable one).
export function findings(report, lock = {}) {
  const pkgs = lock.packages || {};
  return Object.values(report.vulnerabilities)
    .map((v) => ({
      name: v.name,
      severity: v.severity,
      direct: v.isDirect,
      range: v.range,
      versions: [...new Set((v.nodes || []).map((n) => pkgs[n]?.version).filter(Boolean))],
      dev: (v.nodes || []).every((n) => pkgs[n]?.dev),
      advisories: (v.via || []).filter((x) => typeof x === 'object')
        .map((a) => ({ title: a.title, url: a.url, severity: a.severity, range: a.range, ghsa: (a.url || '').match(/GHSA-[\w-]+/)?.[0] })),
      through: (v.via || []).filter((x) => typeof x === 'string'),
      fix: v.fixAvailable,
      requiredBy: requiredBy(pkgs, v.nodes || []),
    }))
    .sort((a, b) => rank(b.severity) - rank(a.severity) || a.name.localeCompare(b.name));
}

// Names of the packages in the lockfile that depend on any of these nodes ('' for package.json itself).
function requiredBy(pkgs, nodes) {
  const names = new Set(nodes.map((n) => n.replace(/^.*node_modules\//, '')));
  const out = new Set();
  for (const [where, p] of Object.entries(pkgs)) {
    const deps = { ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies, ...p.peerDependencies };
    for (const n of names) if (n in deps) out.add(where === '' ? '' : where.replace(/^.*node_modules\//, ''));
  }
  return [...out].sort();
}

// First patched version of `name` for each advisory, from GitHub's advisory database. Missing on any failure: the
// listing then points at the advisory instead, and the verdict does not depend on it.
export async function patchedVersions(list, { api = process.env.CHECK_AUDIT_ADVISORY_API || 'https://api.github.com', token = process.env.GITHUB_TOKEN } = {}) {
  const ids = [...new Set(list.flatMap((f) => f.advisories.map((a) => a.ghsa)).filter(Boolean))];
  const out = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const res = await fetch(`${api}/advisories/${id}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'check-audit', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const adv = await res.json();
      for (const v of adv.vulnerabilities || []) {
        if (v.package?.ecosystem === 'npm' && v.first_patched_version) out[`${id} ${v.package.name}`] = v.first_patched_version;
      }
    } catch { /* lookup is best effort */ }
  }));
  return out;
}

function fixText(f) {
  if (f.fix === false) return 'no fixed version published yet: remove or replace the package, or wait for the fix';
  if (f.fix === true) return '`npm audit fix` (stays within the ranges in package.json)';
  if (f.fix && typeof f.fix === 'object') {
    return `${f.fix.isSemVerMajor ? 'major upgrade' : 'upgrade'} ${f.fix.name} to ${f.fix.version} (\`npm audit fix${f.fix.isSemVerMajor ? ' --force' : ''}\` or edit package.json)`;
  }
  return 'see the advisory';
}

// The version that clears every advisory of the package: the highest first-patched version, or null when one of
// them has none known (then only the advisories can say).
const parts = (v) => v.split(/[.+-]/).slice(0, 3).map(Number);
const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
export function fixedIn(f, patched) {
  const v = f.advisories.map((a) => patched[`${a.ghsa} ${f.name}`]);
  if (!v.length || v.some((x) => !x)) return null;
  return v.reduce((m, x) => (newer(x, m) ? x : m));
}

export function format(list, patched, level) {
  const lines = [];
  for (const f of list) {
    const fails = rank(f.severity) >= rank(level);
    const parents = f.requiredBy.filter(Boolean);
    const where = [f.direct && 'direct dependency', parents.length && `required by ${parents.join(', ')}`].filter(Boolean).join(', ') || 'dependency';
    lines.push(`${fails ? '✗' : '·'} ${f.severity.toUpperCase()} ${f.name} ${f.versions.join(', ') || f.range} (${where}${f.dev ? ', dev only' : ''})${fails ? '' : ' - below --level, not failing'}`);
    for (const a of f.advisories) {
      const fixed = patched[`${a.ghsa} ${f.name}`];
      lines.push(`    ${a.severity}: ${a.title}, affects ${a.range}; fixed in ${f.name} ${fixed ? `${fixed}` : '(see advisory)'} - ${a.url}`);
    }
    const all = f.advisories.length > 1 && fixedIn(f, patched);
    if (all) lines.push(`    every advisory above is fixed in ${f.name} ${all}`);
    if (f.through.length) lines.push(`    flagged because it depends on vulnerable ${f.through.join(', ')}`);
    lines.push(`    fix: ${fixText(f)}`);
  }
  return lines;
}

function summaryTable(list, patched, level) {
  const rows = list.map((f) => {
    const fixed = fixedIn(f, patched) || '-';
    const adv = f.advisories.map((a) => `[${a.ghsa || a.title}](${a.url})`).join(' ') || `through ${f.through.join(', ')}`;
    return `| ${rank(f.severity) >= rank(level) ? '✗' : '·'} ${f.severity} | ${f.name} ${f.versions.join(', ')} | ${adv} | ${fixed} | ${fixText(f).replace(/\|/g, '\\|')} |`;
  });
  return ['| | Package | Advisory | Fixed in | Fix |', '|---|---|---|---|---|', ...rows].join('\n');
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const dir = path.resolve(opt('--dir', process.cwd()));
  const level = opt('--level', 'high');
  if (rank(level) < 0) { console.error(`--level must be one of ${LEVELS.join(', ')}`); process.exit(2); }

  let report;
  try { report = await runAudit(dir); } catch (e) { console.error(`check-audit: ${e.message}`); process.exit(2); }
  let lock = {};
  try { lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')); } catch { /* versions then come from the ranges */ }

  const counts = report.metadata.vulnerabilities;
  const total = report.metadata.dependencies?.total;
  const list = findings(report, lock);
  const failing = list.filter((f) => rank(f.severity) >= rank(level));
  const patched = list.length ? await patchedVersions(list) : {};
  const countLine = `critical ${counts.critical}, high ${counts.high}, moderate ${counts.moderate}, low ${counts.low}`;

  for (const l of format(list, patched, level)) console.log(l);
  const verdict = failing.length
    ? `✗ ${failing.length} package${failing.length > 1 ? 's' : ''} with a ${level} or worse advisory (${countLine}; ${total ?? '?'} dependencies audited)`
    : `✓ No ${level === 'critical' ? 'critical' : `${level} or critical`} advisories in ${total ?? '?'} dependencies (${countLine})`;
  console.log(verdict);

  if (process.env.GITHUB_ACTIONS) {
    for (const f of failing) {
      const fixed = fixedIn(f, patched);
      console.log(`::error file=package-lock.json,title=${f.severity} advisory in ${f.name}::${f.name} ${f.versions.join(', ')}: ${f.advisories.map((a) => a.title).join('; ') || `through ${f.through.join(', ')}`}${fixed ? `; fixed in ${f.name} ${fixed}` : ''}; fix: ${fixText(f)}`);
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## npm audit\n\n${verdict}\n\n${list.length ? `${summaryTable(list, patched, level)}\n` : ''}`);
  }
  process.exit(failing.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
