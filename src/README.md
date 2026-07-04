# Reference Implementation — clean-room, illustrative

**Clean-room notice.** This code is an original, clean-room reformulation of the protocol described in [`../DEFENSIVE-PUBLICATION.md`](../DEFENSIVE-PUBLICATION.md). It contains **no proprietary source**, **no real providers**, and **no credentials**. Every side-effecting dependency — file reads, child-process spawning, reading a git checkout's `origin` — is **injected**, so the protocol runs deterministically against in-memory stubs. It is written to be *enabling* (a skilled engineer can reproduce the mechanism from it), not to be a production library. Any token-looking strings are obvious fakes (e.g. `FAKE-...`); do not treat them as secrets.

**Requirements.** Node.js 18+ only. No `npm install`, no network, no environment setup.

## Run

```bash
node example.js       # asserts the mechanism end-to-end, offline
node threat-demo.js   # spawns a real child to demonstrate env-inheritance and its closure
```

`example.js` prints a `PASS`/`FAIL` line for each check; all should be `PASS`.

## Files

| File | Purpose |
|---|---|
| `core.js` | The protocol as small functions: `buildChildEnv` / `assertNoTokenInEnv` (env-exclusion), `readRepoToken` (use-time 0400 file projection), `authInjected` + `redactSecrets` (per-op URL splice + redaction), `classifyRepoRoute` (pure fail-closed tenant×repo matrix), `assertPushTarget` (pre-push origin re-verification), and URL normalization helpers. Injectable deps throughout. |
| `example.js` | Offline driver exercising the routing truth table, env-exclusion filter + guard, use-time token reads (incl. a fail-closed missing-cred case), URL splice + redaction, and push-target match/mismatch. |
| `threat-demo.js` | Spawns a real child process (`node -e`, offline) with a **synthetic** parent env (never the real `process.env`) to show a token visible under the naive `{ ...process.env }` spawn and absent under `buildChildEnv`. |
| `schema.sql` | Allowlist repository registry DDL with the single-home integrity constraint and the nullable per-ticket routing columns. |

## Constants

Empirically-tuned production values (e.g. the minimum length at which a credential-shaped variable is treated as a live secret, and the exact production name pattern) are **withheld as trade secrets** and represented in the disclosure as `[WITHHELD — trade secret]`. The defaults in `core.js` are illustrative and safe for the offline demo only.

## License

`SPDX-License-Identifier: AGPL-3.0-or-later` — dual-licensed AGPL-3.0-or-later + commercial (Gus IT LLC, gus@gusit.de). See [`../README.md`](../README.md).