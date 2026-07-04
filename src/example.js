// example.js — offline driver for the Credential-Isolation Protocol reference.
// No network, no real providers, no real credentials. `node example.js`.
// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  classifyRepoRoute, buildChildEnv, assertNoTokenInEnv, readRepoToken,
  authInjected, redactSecrets, assertPushTarget, normalizeRepoUrl,
} from './core.js';

// In-memory 0400 cred projection (no real fs, no real secrets).
const PROJECTED = {
  '/var/run/repo-creds/tenant-a': 'FAKE-fine-grained-pat-for-tenant-a-0000\n',
  '/var/run/repo-creds/tenant-b': 'FAKE-fine-grained-pat-for-tenant-b-1111\n',
};
const readFileSync = (p) => { if (!(p in PROJECTED)) throw new Error(`ENOENT: ${p}`); return PROJECTED[p]; };
const deps = { readFileSync, homeToken: 'FAKE-home-token', credsRoot: '/var/run/repo-creds' };

const REG = {
  default:    { tenant_id: 'default',  is_monorepo: true,  owner_repo: 'org/home',    clone_url: 'https://git.example/org/home.git' },
  'tenant-a': { tenant_id: 'tenant-a', is_monorepo: false, owner_repo: 'org-a/proj-a', clone_url: 'https://git.example/org-a/proj-a.git' },
  'tenant-b': { tenant_id: 'tenant-b', is_monorepo: false, owner_repo: 'org-b/proj-b', clone_url: 'https://git.example/org-b/proj-b.git' },
};
const pass = (c, m) => console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`);

console.log('\n== 1. Fail-closed routing matrix (pure, no I/O) ==');
const cap = true;
pass(classifyRepoRoute({ isDefaultTenant: true,  repoCtx: REG.default,     capabilityEnabled: cap }).action === 'home',     'default tenant -> home');
pass(classifyRepoRoute({ isDefaultTenant: false, repoCtx: REG['tenant-a'], capabilityEnabled: cap }).action === 'external', 'external tenant + capability on -> external');
pass(classifyRepoRoute({ isDefaultTenant: false, repoCtx: REG.default,     capabilityEnabled: cap }).action === 'block',    'external tenant resolved to home -> BLOCK');
pass(classifyRepoRoute({ isDefaultTenant: true,  repoCtx: REG['tenant-a'], capabilityEnabled: cap }).action === 'block',    'default tenant resolved to external -> BLOCK');
pass(classifyRepoRoute({ isDefaultTenant: false, repoCtx: REG['tenant-a'], capabilityEnabled: false }).action === 'block',  'external tenant + capability DARK -> BLOCK (guardrail unconditional)');

console.log('\n== 2. Env-exclusion: no token ever reaches the AI child ==');
const parentEnv = { PATH: '/usr/bin', HOME: '/home/dev', GITHUB_TOKEN: 'FAKE-oauth-should-never-propagate-2222', REPO_TOKEN_TENANT_A: 'FAKE-should-never-propagate-3333', CLAUDE_MODEL: 'opus' };
const childEnv = buildChildEnv(parentEnv, { extra: { AGENT_ID: 'coder-1' } });
pass(!('GITHUB_TOKEN' in childEnv), 'GITHUB_TOKEN stripped from child env');
pass(!('REPO_TOKEN_TENANT_A' in childEnv), 'REPO_TOKEN_TENANT_A stripped from child env');
pass(childEnv.CLAUDE_MODEL === 'opus' && childEnv.AGENT_ID === 'coder-1', 'non-secret vars preserved');
try { assertNoTokenInEnv(childEnv); pass(true, 'assertNoTokenInEnv passes the scrubbed env'); }
catch (e) { pass(false, `guard should pass: ${e.message}`); }
try { assertNoTokenInEnv(parentEnv); pass(false, 'guard should have thrown on raw env'); }
catch { pass(true, 'assertNoTokenInEnv THROWS on an env that still carries a token'); }

console.log('\n== 3. Use-time file-projected token + per-op URL splice + redaction ==');
const tokA = readRepoToken(REG['tenant-a'], deps);
pass(tokA.startsWith('FAKE-fine-grained-pat-for-tenant-a'), 'per-repo token read at use-time from projected 0400 file');
const url = authInjected(REG['tenant-a'].clone_url, REG['tenant-a'], deps);
pass(url.includes('x-access-token:') && url.includes('@git.example'), 'token spliced into URL for a single op');
pass(redactSecrets(url) === 'https://***@git.example/org-a/proj-a.git', 'redactSecrets scrubs the inline credential');
try { readRepoToken({ tenant_id: 'tenant-z', is_monorepo: false }, deps); pass(false, 'missing cred should throw'); }
catch { pass(true, 'missing projected cred -> throws (fail closed, never home-token fallback)'); }
pass(readRepoToken(REG.default, deps) === 'FAKE-home-token', 'home repo uses home token (back-compat)');

console.log('\n== 4. Pre-push target re-verification (runner-side, outside the sandbox) ==');
const okOrigin = { getOriginUrl: async () => 'https://x-access-token:FAKE@git.example/org-a/proj-a.git' };
const badOrigin = { getOriginUrl: async () => 'https://x-access-token:FAKE@git.example/org/home.git' };
await assertPushTarget(REG['tenant-a'], okOrigin).then(() => pass(true, 'push allowed when origin matches target'));
await assertPushTarget(REG['tenant-a'], badOrigin).then(() => pass(false, 'should have aborted')).catch((e) => pass(/push-target-mismatch/.test(e.message), 'push ABORTED when origin != target (cross-repo mis-push blocked)'));

console.log(`\nnormalizeRepoUrl demo: ${normalizeRepoUrl('https://x-access-token:tok@git.example/Org-A/Proj-A.git')}`);
console.log('\nAll checks executed.');
