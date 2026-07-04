// threat-demo.js — concretely demonstrates the env-inheritance exfiltration
// surface the protocol closes. Spawns a REAL child process (offline, `node -e`)
// exactly the way a worker spawns the AI coder, and shows that a token placed in
// the environment is visible to that child — but the same token, projected as a
// file and read at use-time by the runner, is not. No network, no real creds.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawn } from 'node:child_process';
import { buildChildEnv } from './core.js';

const FAKE = 'FAKE-token-that-must-not-leak-9999';

// A child that prints any credential-shaped env it can see. Stands in for
// AI-generated code under auto-accept: it can read the full inherited env and
// write it anywhere (a commit, a network call, a file).
const SNITCH = 'const hit=Object.entries(process.env).filter(([k])=>/TOKEN|SECRET|PASSWORD|_KEY$|_PAT$/i.test(k)).map(([k,v])=>k+"="+v); console.log(JSON.stringify(hit));';

function run(env) {
  return new Promise((res) => {
    const p = spawn(process.execPath, ['-e', SNITCH], { env });
    let out = ''; p.stdout.on('data', (d) => (out += d));
    p.on('close', () => res(out.trim()));
  });
}

// SYNTHETIC parent env — deliberately NOT process.env, so this demo can never
// surface a real machine credential. Only PATH (so the child `node` resolves)
// plus two FAKE tokens standing in for what a worker pod would carry.
const parentEnv = { PATH: process.env.PATH, GITHUB_TOKEN: FAKE, REPO_TOKEN_TENANT_A: FAKE };

console.log('\n-- A) NAIVE spawn: { ...process.env } (the vulnerable pattern) --');
const leaked = await run({ ...parentEnv });
console.log('child saw credential-shaped keys:', leaked);
console.log(leaked.includes(FAKE) ? 'LEAK — the AI child can exfiltrate the token' : 'no leak');

console.log('\n-- B) PROTECTED spawn: buildChildEnv(parentEnv) (env-exclusion) --');
const safe = await run(buildChildEnv(parentEnv, { extra: { AGENT_ID: 'coder-1' } }));
console.log('child saw credential-shaped keys:', safe);
console.log(safe.includes(FAKE) ? 'LEAK' : 'CLOSED — no credential visible to the AI child; token stays in a 0400 file read at use-time by the runner only');
