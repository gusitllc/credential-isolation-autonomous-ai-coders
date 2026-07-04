# Open-Source Reference App and Deployment Sketch

## What the reference implementation is

The reference implementation (`src/`) is a clean-room, dependency-free, offline-runnable Node.js (ESM) distillation of the protocol. It is deliberately *not* a fork of any production system: it contains no proprietary code, no real providers, and no credentials. Every side-effecting dependency — file reads, child-process spawning, reading a checkout's `origin` — is injected, so the whole protocol executes against in-memory stubs on any machine with Node 18+ and nothing else installed.

- `core.js` exports the five mechanism parts as small, pure-where-possible functions: `buildChildEnv` / `assertNoTokenInEnv` (env-exclusion), `readRepoToken` (use-time file projection), `authInjected` + `redactSecrets` (per-op splice + redaction), `classifyRepoRoute` (pure routing matrix), and `assertPushTarget` (pre-push invariant), plus `normalizeRepoUrl` / `sameRepoTarget`.
- `example.js` exercises the routing matrix truth table, the env-exclusion filter and guard, use-time token reads with a fail-closed missing-cred case, URL splicing and redaction, and the push-target match/mismatch cases — printing a PASS/FAIL line per check.
- `threat-demo.js` spawns a *real* child process (offline, via `node -e`) to demonstrate concretely that a token placed in the environment is visible to the child under the naive spawn, and absent under `buildChildEnv`.
- `schema.sql` is the allowlist registry DDL with the single-home integrity constraint.

Run it with `node example.js` and `node threat-demo.js`. No network, no secrets, no install step.

## How it maps to a real open-source app

A minimal real deployment wraps `core.js` in a controller loop — one process per engineering "seat":

1. **Claim** a work item from a queue, carrying `tenant_id` and optional `target_repo`/`target_branch`.
2. **Resolve** `repoCtx` against the allowlist registry (a small table; `schema.sql`). Reject any `target_repo` not matching an enabled `(host, owner/repo)` row.
3. **Classify** with `classifyRepoRoute`. On `block`, mark the item blocked and stop — zero repository writes.
4. On `external`, **checkout** by splicing the use-time token (`authInjected` + `readRepoToken`) into clone/fetch URLs.
5. **Spawn** the AI assistant with `buildChildEnv(process.env)` and `assertNoTokenInEnv` before spawn — the assistant never sees a credential.
6. After the assistant exits, **`assertPushTarget`**, then push and open a PR with the per-repo token and explicit `--repo`. Pass all command output through `redactSecrets`.

The production system this is distilled from runs exactly this loop, one controller per persona, polling a work queue and building into a home monorepo plus per-product external repositories.

## AKS / Kubernetes deployment sketch

The controller runs as one pod per seat. Credential projection is the crux:

```yaml
# Illustrative — per-seat controller pod (one persona = one pod)
apiVersion: v1
kind: Pod
metadata:
  name: seat-<persona>
spec:
  containers:
    - name: controller
      image: registry.example/credential-isolation-controller:1.0
      env:
        - name: PERSONA_ID
          value: "<persona>"
        - name: REPO_CREDS_ROOT
          value: "/var/run/repo-creds"
        - name: SEPARATE_REPO_BUILD_ENABLED   # gates ONLY the capability; guardrail is unconditional
          value: "false"
        # NOTE: NO *_TOKEN / *_KEY here. Credentials are files, never env.
      volumeMounts:
        - name: repo-creds
          mountPath: /var/run/repo-creds
          readOnly: true
  volumes:
    - name: repo-creds
      projected:
        defaultMode: 0400            # owner-read-only projected files
        sources:
          # Mount ONLY the tenant(s) this seat is assigned — minimize aggregation
          - secret:
              name: repo-cred-tenant-a
              items: [{ key: token, path: tenant-a }]
```

Key deployment properties:

- **No credential is ever an environment variable.** The pod spec carries no `*_TOKEN`. Tokens arrive only as `0400` projected files under `/var/run/repo-creds/<tenant>`, read at use-time by the controller.
- **Least mounting.** A seat mounts only the tenants it is assigned, bounding a compromised pod's exposure to those tenants. A product needing hard isolation gets a dedicated seat with exactly one projected credential.
- **The capability flag is off by default.** Turning it on enables clone-on-demand + external push; the routing guardrail runs regardless, so a mis-tagged external ticket blocks even with the flag off.
- **Rotation** is a Secret update; the projected file refreshes with no code change. Only the secret *name* (the `auth_secret_ref` indirection) is ever recorded for audit.
- **Branch protection** on each target repository (required reviews + CI) remains in force as an independent layer; the push-target assertion protects only against wrong-target pushes.

The reference code is licensed AGPL-3.0-or-later (with a commercial option from Gus IT LLC), so a network-served deployment must offer its corresponding source under the same terms unless a commercial license is obtained.