// core.js — Credential-Isolation Protocol for Autonomous AI Coders (reference core)
//
// Clean-room, dependency-free ESM. No proprietary code, no real providers, no
// credentials. Every side-effecting dependency (file reads, child-process spawn,
// reading a checkout's origin) is injectable so the whole protocol runs offline
// against in-memory stubs.
//
// Five cooperating parts:
//   1. buildChildEnv / assertNoTokenInEnv  — env-exclusion (the threat-model core)
//   2. readRepoToken                        — use-time file-projected token read
//   3. authInjected / redactSecrets         — per-op URL splice + output scrubbing
//   4. classifyRepoRoute                    — PURE fail-closed tenant x repo matrix
//   5. assertPushTarget                     — pre-push origin re-verification
//
// Publisher: Gus IT LLC (Florida, USA).  License: AGPL-3.0-or-later OR commercial.
// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

// Empirically-tuned constants. Production values are withheld as trade secrets;
// the defaults below are illustrative and safe for the offline demo only.
export const TUNING = { ENV_TOKEN_MIN_LEN: 16, CRED_FILE_MODE: 0o400 };

// ── Part 3: output scrubbing ────────────────────────────────────────────────
// Redact inline URL credentials (https://user:TOKEN@host / https://TOKEN@host)
// from any string before it can reach a log line, telemetry event, or error.
export function redactSecrets(s) {
  return String(s).replace(/(https?:\/\/)[^/@\s]*@/gi, '$1***@');
}

// Normalize a git remote URL to `host/owner/repo`: scheme, any user[:token]@,
// scp-style ':', a trailing .git, and trailing slashes stripped; lowercased.
export function normalizeRepoUrl(u) {
  return String(u).trim()
    .replace(/^[a-z]+:\/\//i, '')   // scheme
    .replace(/^[^/@]*@/, '')        // user[:token]@
    .replace(/:/, '/')             // scp-style host:owner/repo -> host/owner/repo
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}
// True iff two remote URLs name the same host/owner/repo, ignoring creds/scheme/.git.
export function sameRepoTarget(a, b) { return normalizeRepoUrl(a) === normalizeRepoUrl(b); }

// ── Part 2: use-time file-projected token read ──────────────────────────────
// Read the per-repo push token for `repoCtx` AT USE TIME from a 0400 file under
// credsRoot/<tenant_id>. For the home repo it returns the home token supplied
// out-of-band. It NEVER reads process.env for an external repo, and NEVER falls
// back to the home token for an external repo — a missing file throws (fail closed).
// deps.readFileSync(path)->string and deps.homeToken are injectable for the demo.
export function readRepoToken(repoCtx, deps = {}) {
  const readFileSync = deps.readFileSync;
  const homeToken = deps.homeToken || '';
  const credsRoot = deps.credsRoot || '/var/run/repo-creds';
  if (!repoCtx || repoCtx.is_monorepo) return homeToken;
  if (typeof readFileSync !== 'function') throw new Error('readRepoToken: no readFileSync injected');
  const raw = readFileSync(`${credsRoot}/${repoCtx.tenant_id}`); // throws if absent -> fail closed
  const tok = String(raw).trim();
  if (!tok) throw new Error(`readRepoToken: projected cred for '${repoCtx.tenant_id}' is empty`);
  return tok;
}

// ── Part 3: per-op URL splice ───────────────────────────────────────────────
// Splice the per-repo token into an https URL for a SINGLE git op:
// https://x-access-token:TOKEN@host/owner/repo.git . x-access-token is canonical
// for both fine-grained PATs and App installation tokens; token is URL-encoded so
// reserved chars can't corrupt the URL. The host-keyed credential store is never
// consulted.
export function authInjected(cloneUrl, repoCtx, deps = {}) {
  const token = readRepoToken(repoCtx, deps);
  return String(cloneUrl).replace(/^https?:\/\//i,
    (scheme) => `${scheme}x-access-token:${encodeURIComponent(token)}@`);
}

// ── Part 1: env-exclusion ───────────────────────────────────────────────────
// Build the environment for a child process (the AI coder, git, gh) by copying
// the parent env and DELETING any credential-shaped key. The discipline is
// "never place a token in env"; this enforces it structurally. Returns a fresh
// object; never mutates the input. The pattern avoids PATH/HOMEPATH/*_CONFIG_PATH.
const DEFAULT_SECRET_KEY_RE = /(TOKEN|SECRET|PASSWORD|PASSWD|APIKEY|API_KEY|CREDENTIAL|_KEY$|_PAT$)/i;
export function buildChildEnv(parentEnv, opts = {}) {
  const re = opts.secretKeyRe || DEFAULT_SECRET_KEY_RE;
  const out = {};
  for (const [k, v] of Object.entries(parentEnv || {})) {
    if (re.test(k)) continue;   // drop credential-shaped keys
    out[k] = v;
  }
  return { ...out, ...(opts.extra || {}) };
}
// Assert no value in childEnv looks like a live credential. Belt-and-braces gate
// immediately before spawning the AI child; throws on the first offender so a
// mis-wired deploy fails closed rather than leaking.
export function assertNoTokenInEnv(childEnv, opts = {}) {
  const re = opts.secretKeyRe || DEFAULT_SECRET_KEY_RE;
  const minLen = opts.minLen || TUNING.ENV_TOKEN_MIN_LEN;
  for (const [k, v] of Object.entries(childEnv || {})) {
    if (re.test(k) && typeof v === 'string' && v.length >= minLen) {
      throw new Error(`env-exclusion violation: credential-shaped key '${k}' present in child env`);
    }
  }
  return true;
}

// ── Part 4: PURE fail-closed tenant x repo routing matrix ───────────────────
// Given the ticket's tenant class, the resolved repoCtx, and whether the
// build-elsewhere CAPABILITY is enabled, decide how to route — with NO I/O, so
// this security-critical branching is fully unit-testable. The block decisions
// are UNCONDITIONAL: they do not depend on capabilityEnabled. Only 'external' is
// gated. Returns { action: 'home' | 'external' | 'block', reason? }.
export function classifyRepoRoute({ isDefaultTenant, repoCtx, capabilityEnabled }) {
  if (!repoCtx) return { action: 'home' };                       // no resolver -> home (back-compat)
  if (!isDefaultTenant && repoCtx.is_monorepo)
    return { action: 'block', reason: 'route-mismatch: external tenant resolved to the home repo — refusing' };
  if (isDefaultTenant && !repoCtx.is_monorepo)
    return { action: 'block', reason: `route-mismatch: default tenant resolved to external repo ${repoCtx.owner_repo} — refusing` };
  if (!repoCtx.is_monorepo) {
    if (!capabilityEnabled)
      return { action: 'block', reason: `capability-dark: external repo ${repoCtx.owner_repo} but build-elsewhere is off — blocking` };
    return { action: 'external' };
  }
  return { action: 'home' };
}

// ── Part 5: pre-push target re-verification ─────────────────────────────────
// Immediately before `git push`, assert the checkout's origin actually points at
// the intended target (host+owner/repo, token stripped). Runs in the RUNNER,
// OUTSIDE the AI harness's permission rules, so no sandbox policy can skip it.
// deps.getOriginUrl() is injectable for the offline demo.
export async function assertPushTarget(repoCtx, deps = {}) {
  const getOriginUrl = deps.getOriginUrl;
  if (typeof getOriginUrl !== 'function') throw new Error('assertPushTarget: no getOriginUrl injected');
  const originUrl = await getOriginUrl();
  if (!sameRepoTarget(originUrl, repoCtx.clone_url)) {
    throw new Error(`push-target-mismatch: origin '${normalizeRepoUrl(originUrl)}' != target ` +
      `'${normalizeRepoUrl(repoCtx.clone_url)}' — aborting push`);
  }
  return true;
}
