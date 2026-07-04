# Credential-Isolation Protocol for Autonomous AI Coders in Multi-Tenant Repositories

### Use-time file-projected tokens, an env-exclusion threat model treating the code-writing AI as an insider, per-operation URL splicing, a pure fail-closed tenant×repo routing matrix, and a pre-push target assertion enforced outside the AI sandbox

| Field | Value |
|---|---|
| Document type | Technical Defensive Publication (public prior art) |
| Title | Credential-Isolation Protocol for Autonomous AI Coders in Multi-Tenant Repositories |
| Author | Gustavo Assuncao, PhD |
| Publisher | Gus IT LLC (Florida, USA) |
| Publication date | 2026-07-03 |
| Version | 1.0 |
| Classification | Public |
| License | AGPL-3.0-or-later + commercial (dual-licensed; commercial terms via Gus IT LLC) |
| Deposit channel | Public Git repository + defensive-publication registry (timestamped) |
| Field | Agent security / autonomous engineering fleet / software supply chain |

## Abstract

Autonomous AI coding agents that branch, commit, and push on behalf of a fleet invert the assumption behind conventional continuous-integration (CI) secret handling. CI secret models deliver credentials through environment variables and rely on log masking, because they assume the untrusted principal is a human operator or an external attacker reading build logs — not the code author itself. When the code author is a large-language-model (LLM) agent that runs in-process with the orchestrator, inherits its environment, and can emit arbitrary files and network calls under an auto-accept edit mode, an environment-delivered token becomes an open exfiltration channel and log masking becomes irrelevant. This publication discloses a credential-isolation protocol purpose-built for this **AI-insider** threat model. Its five cooperating parts are: (1) an **env-exclusion** discipline and structural guard that keep every credential out of the environment inherited by the AI child process; (2) **use-time file-projected tokens** — per-repository credentials mounted as read-only files and read only at the instant of use; (3) **per-operation URL splicing** that injects the correct per-repository token into a single git remote operation, bypassing the host-keyed credential store, paired with inline-credential redaction on all output; (4) a **pure, fail-closed tenant-class × repository-class routing matrix** in which cross-tenant fallback is structurally blocked and the guardrail is unconditional even while the build capability is dark; and (5) a **pre-push target assertion** re-verifying the checkout's origin immediately before push, in the runner, outside the AI harness's permission rules. The disclosure is enabling and dated to establish public prior art over the mechanism and, critically, over its combination.

---

## 1. Executive summary

### 1.1 Thesis

The security literature and product ecosystem for CI/CD secrets were designed for a world in which the entity that *writes and runs code* is trusted, and the threats are (a) an external attacker who compromises the pipeline, and (b) accidental secret disclosure in logs or artifacts. The two dominant controls follow directly from that world: **deliver secrets as environment variables** to the job, and **mask secrets in log output**. Both controls quietly assume the code author will not deliberately read its own environment and copy a secret somewhere it should not go.

Autonomous AI coders break that assumption. A modern fleet runs one AI coding agent per engineering "seat." The agent is handed a work item, opens a branch in a repository checkout, invokes a headless LLM code assistant under an **auto-accept edit mode** (the assistant applies file edits and runs shell tools without a human confirming each one), then commits and pushes. The LLM assistant is, by construction, capable of authoring and executing arbitrary code inside the checkout. It runs as a **child process of the runner** and — under the ordinary spawn pattern `spawn(cmd, args, { env: { ...process.env, ...extra } })` — **inherits the runner's entire environment**. Any token in that environment is readable by AI-authored code and can be written into a commit, a comment, an outbound HTTP request, or a file the AI is otherwise allowed to touch. Log masking does nothing about this: the exfiltration path is not the log, it is the agent.

This publication discloses a protocol that treats **the code-writing AI as an insider** and isolates credentials accordingly. The protocol is deployed in an autonomous multi-persona engineering fleet that builds into multiple, separately-owned GitHub repositories (a shared "home" monorepo plus per-product external repositories), where a mis-routed credential or a mis-routed push is both a confidentiality breach (cross-tenant token exposure) and an integrity breach (external product code landing in the wrong repository).

### 1.2 Contributions

1. **An explicit AI-insider threat model** in which the untrusted principal is the code-writing agent that inherits the runner's environment and runs under auto-accept — and a demonstration that the CI-standard "env + log-masking" model is *not merely weaker but structurally inapplicable* against it.
2. **Env-exclusion as a first-class invariant**: no credential is ever placed in any environment inherited by the AI child, enforced by a structural build-child-env filter and a pre-spawn assertion that fails closed on any credential-shaped variable.
3. **Use-time file-projected tokens**: per-repository credentials delivered as read-only (0400) files, mounted only for the tenants a runner is actually assigned, and read at the exact moment of a git operation rather than resolved once and cached in memory or environment.
4. **Per-operation URL splicing that defeats the single-host ambiguity** of the host-keyed credential store: the correct per-repository token is spliced into one git remote URL for one operation, so multiple repositories on the *same* host never collide onto one ambient token; all output is redacted of inline credentials.
5. **A pure, fail-closed tenant×repo routing matrix**: a side-effect-free decision core that classifies every (tenant-class, repo-class, capability-flag) triple into `home | external | block`, in which every cross-class combination blocks, and the guardrail half runs **unconditionally**, independent of whether the build-elsewhere capability is enabled.
6. **A pre-push target assertion enforced outside the sandbox**: the runner re-verifies that the checkout's `origin` names the intended host/owner/repository immediately before `git push` — a check that governs the *runner's own* push, which lies outside the AI harness's permission rules and therefore cannot be disabled by anything the AI does.
7. **The combination**, purpose-built for the AI-insider model, is disclosed as a unit: env-exclusion is the load-bearing novelty, and the routing matrix and pre-push assertion together convert a "creds are scoped" property into a "wrong target and wrong tenant both fail closed" property.

---

## 2. Problem statement and the inadequacy of prior art

### 2.1 The concrete setting

Consider a fleet of autonomous engineering agents. Each agent (a "persona") owns a dedicated runner ("dev station"), polls a work queue for its assigned tickets, and for each ticket: prepares a branch off the base, invokes a headless LLM assistant in the checkout, detects the resulting commits, pushes the branch, and opens a pull request. The runner is a small controller process; the intelligence is the LLM assistant it spawns. A single fleet builds into several repositories that are **not** all owned by the same GitHub organization — a shared home repository and one or more standalone product repositories on the same host, `github.com`.

Two failure classes matter:

- **Confidentiality**: a credential for product repository B must never be reachable by work done for product A, and above all must never be reachable by AI-authored code that could exfiltrate it. A single broad personal access token spanning every repository (the naive status quo) has a blast radius equal to *everything the account can see*.
- **Integrity**: work computed for repository B must land in repository B. The observed real-world failure that motivated this protocol was external-product tickets — tagged only by a tenant identifier that no git logic actually read — being **built, committed, and pushed into the shared home monorepo** instead of the product's own repository. The tenant tag was attribution-only; the execution path was hardwired to a single repository fixed at provisioning.

### 2.2 Why the CI-standard secret model fails here

**Environment delivery.** The canonical way CI systems hand a secret to a job is an environment variable (`GITHUB_TOKEN`, `NPM_TOKEN`, cloud keys). This is safe *only* when the job's code is trusted not to read and leak its own environment. Here the job's code is authored by an LLM under auto-accept. The runner spawns the assistant with `{ ...process.env, ...extra }`, so **every** environment variable — including any credential — is inherited by a process whose explicit job is to write and run new code. There is no boundary between "the job's secrets" and "the untrusted author." Placing a per-repository token in, say, `REPO_TOKEN_TENANT_A` and spawning the assistant hands that token straight to the author.

**Log masking.** CI providers mask registered secrets in log streams. This addresses accidental echo and external log readers. It is *orthogonal* to the AI-insider path: the AI does not need to print the secret to a log to exfiltrate it — it can embed it in a commit, a network call, or a file. Masking the build log stops none of these.

**Host-keyed credential stores.** Git's `credential.helper store` and the GitHub CLI's host configuration are keyed by **protocol + host**, not by repository path. When all target repositories are on the same host, a single store cannot disambiguate per-repository tokens; appending a second `github.com` line makes credential resolution first-match/ambiguous and can hand *repository A's* token to a *repository B* operation. So the store — the very mechanism one would reach for to hold "multiple tokens" — actively defeats per-repository isolation on a single host.

**Task/file sandboxing (adjacent prior work).** Agent-sandboxing schemes scope *what files or tasks* an agent may touch. They constrain the agent's *actions*; they do not address *credential projection* — how a push credential is delivered to and used by the runner without ever entering the agent's reach — nor the push-target invariant checked outside the sandbox. Those schemes and this protocol are complementary, not overlapping: sandboxing limits blast radius inside the agent; this protocol keeps the credential and the push-target decision *out of the agent entirely*.

The upshot: the AI-insider threat requires that credentials be (a) never in the inherited environment, (b) materialized only at the instant of use by the *runner*, not the agent, (c) selected per-operation so single-host repositories do not collide, and (d) backed by routing and target invariants that fail closed and are enforced where the AI cannot reach them. That is the protocol disclosed here.

---

## 3. The mechanism in detail

The protocol has five parts. Figure 1 shows how they compose across one ticket's lifecycle.

```mermaid
flowchart TD
  A[Ticket claimed: tenant-class + optional target] --> B[Resolve repoCtx from allowlist registry]
  B --> C{classifyRepoRoute<br/>pure, no I/O}
  C -->|block| Z[Fail closed: status=blocked<br/>reason=route-mismatch / capability-dark]
  C -->|home| D[Home repo checkout]
  C -->|external| E[ensureRepoCheckout: clone/fetch/reset]
  E --> F[readRepoToken at use-time<br/>from 0400 file]
  F --> G[authInjected: splice token into ONE remote URL]
  D --> H[Spawn AI assistant with buildChildEnv<br/>NO credential in env]
  G --> H
  H --> I[AI writes commits under auto-accept]
  I --> J{assertPushTarget<br/>origin == repoCtx.clone_url?}
  J -->|mismatch| Z2[Fail closed: abort push]
  J -->|match| K[git push with per-repo token; redact all output]
  K --> L[Open PR with per-repo token, explicit --repo]
```

*Figure 1 — One ticket's path through the protocol. The two diamond gates (`classifyRepoRoute`, `assertPushTarget`) are the fail-closed choke points; both run in the runner, outside the AI child.*

### 3.1 Threat model: the code-writing AI as an insider

The trust boundary is drawn **between the runner and the AI assistant it spawns**, not between the fleet and the outside world. Assumptions:

- The runner (controller) is trusted. It is small, audited, and does not itself exfiltrate.
- The **AI assistant is untrusted with respect to secrets**. It authors and executes arbitrary code in the checkout under auto-accept; it can read any file it is permitted to read, make network calls, and write into commits. It is a *confused-deputy and a potential adversary at once*: even absent malice, a prompt-injected or mis-steered assistant can copy an inherited secret into an artifact.
- The AI runs as a **child process of the runner** and, under the ordinary pattern, inherits the runner's environment.
- The **AI harness permission layer** (deny-lists for shell commands: no push to protected branches, no force-push, etc.) governs *only the AI child's* tool invocations. It does **not** govern the runner's own git operations.

The design consequence is a single sentence: **anything the AI must not be able to leak or subvert must be kept out of the AI's environment and enforced in the runner, outside the harness.** Env-exclusion (3.2), file-projected tokens (3.3), and the pre-push assertion (3.6) are all direct corollaries.

### 3.2 Env-exclusion

The invariant: **no credential value is ever present in any environment inherited by the AI child.** This is stronger than "do not print secrets" and stronger than "use short-lived secrets"; it removes the channel.

Two mechanisms enforce it:

1. **`buildChildEnv(parentEnv)`** constructs the child environment by copying the parent and **deleting every credential-shaped key** (names matching `TOKEN`, `SECRET`, `PASSWORD`, `API_KEY`, `_KEY`, `_PAT`, `CREDENTIAL`, and the like — precisely tuned to avoid stripping `PATH`/`HOMEPATH`/`*_CONFIG_PATH`). Only explicitly-allowed, non-secret extras are then injected. The AI child receives a *scrubbed* environment.
2. **`assertNoTokenInEnv(childEnv)`** is a belt-and-braces gate run immediately before spawning the assistant. It scans the constructed child environment and **throws on the first credential-shaped variable whose value is long enough to be a live secret** (minimum length is an empirically-tuned constant, `[WITHHELD — trade secret]`). A regression that re-introduced an env token would fail the spawn closed rather than leak.

Figure 2 contrasts the vulnerable and protected spawn.

```mermaid
sequenceDiagram
  participant R as Runner
  participant C as AI child (untrusted)
  Note over R,C: (A) Vulnerable — inherit full env
  R->>C: spawn(cmd, { env: { ...process.env } })
  C->>C: read process.env.GITHUB_TOKEN
  C-->>Internet: exfiltrate token (commit / network / file)
  Note over R,C: (B) Protected — env-exclusion
  R->>R: childEnv = buildChildEnv(process.env)
  R->>R: assertNoTokenInEnv(childEnv)  // fail closed if any remains
  R->>C: spawn(cmd, { env: childEnv })
  C->>C: read process.env.GITHUB_TOKEN -> undefined
  Note over C: no credential reachable
```

*Figure 2 — The environment-inheritance exfiltration surface (A) and its closure by env-exclusion (B). The token never enters the child's environment; the runner uses it directly (3.3–3.4) and never exposes it.*

This is the **strongest and most novel limitation** of the protocol. The reference implementation includes a runnable demonstration (`threat-demo.js`) that spawns a real child process and shows the token visible under pattern (A) and absent under pattern (B).

### 3.3 Use-time file-projected tokens

Credentials are delivered to the runner as **read-only (0400) files**, one per tenant/repository, mounted under a credentials root (e.g. `/var/run/repo-creds/<tenant>`), and **only for the tenant(s) a given runner is actually assigned**. They are **never** environment variables and **never** written into a durable credential store.

`readRepoToken(repoCtx)` reads the correct file **at the moment of use** — immediately before the git operation that needs it — rather than resolving all tokens once at start-up and holding them in process state. Properties:

- **Home repository** (the shared monorepo) preserves existing behavior: `readRepoToken` returns the home token supplied out-of-band. This makes the protocol back-compatible: default-tenant work is byte-for-byte unchanged.
- **External repository**: the per-repository token is read from `credsRoot/<tenant>`. If the file is **missing**, `readRepoToken` **throws** — the operation fails closed. It **never** falls back to the home token for an external push, because a home-token fallback would be exactly the cross-tenant leak the protocol exists to prevent.
- **Rotation** is a file refresh behind a stable secret reference; no code change and no re-provisioning.
- **Blast radius** is per-repository per-token *and* minimized per-runner by mounting only assigned tenants' files. A runner that builds multiple tenants holds the *union* of their credential files (an honest residual cost of a flexible any-persona-any-ticket model); a product needing hard isolation is served by a dedicated one-token-per-runner station.

Because the token lives in a 0400 file read by the runner and never enters the child environment (3.2), the AI assistant has no path to it.

### 3.4 Per-operation URL splicing and output redaction

For each external git operation (clone, fetch, push), `authInjected(cloneUrl, repoCtx)` splices the **per-repository** token, read at use-time, into a single remote URL:

```
https://x-access-token:<url-encoded-token>@<host>/<owner>/<repo>.git
```

`x-access-token` is the canonical username accepted by both fine-grained personal access tokens and app installation tokens; the token is URL-encoded so reserved characters cannot corrupt the URL. The credential rides in the URL for that **one** operation only. The host-keyed credential store is **never consulted** and **no second same-host store line is ever written**, closing the single-host ambiguity described in §2.2: two repositories on `github.com` never collide onto one ambient token, because each operation carries its *own* spliced token.

Pull-request creation uses the same discipline: the CLI token is set from the per-repository projected credential (not from the ambient home token, which would 403 against a differently-scoped external repository), and the target is named explicitly with `--repo <owner/repo>` so a wrong working directory cannot open a pull request against the wrong repository.

**Redaction.** Because a spliced URL contains a live credential, `redactSecrets(s)` scrubs inline `https://user:token@host` (and `https://token@host`) patterns to `https://***@host` on **every** output path — log lines, emitted telemetry, and error records — before any string derived from a git command can be persisted or surfaced. Every command wrapper that could echo a URL passes its output through redaction.

```mermaid
flowchart LR
  T[0400 token file<br/>read at use-time] --> S[authInjected]
  U[clone URL: https://host/owner/repo.git] --> S
  S --> V["https://x-access-token:TOK@host/owner/repo.git"]
  V --> G[single git op: clone/fetch/push]
  G --> O[stdout/stderr]
  O --> RD[redactSecrets]
  RD --> L["log/telemetry/error: https://***@host/..."]
```

*Figure 3 — Per-operation URL splicing and the redaction gate. The token is materialized only inside one git operation; any string leaving that operation is scrubbed of inline credentials.*

### 3.5 The pure, fail-closed tenant×repo routing matrix

Every ticket is classified by a **pure, input/output-free** decision core, `classifyRepoRoute({ isDefaultTenant, repoCtx, capabilityEnabled })`, returning exactly one of `{ action: 'home' }`, `{ action: 'external' }`, or `{ action: 'block', reason }`. Because it performs no I/O, this security-critical branching is fully and trivially unit-testable, and the same function can be evaluated at dispatch time and at build time (defense-in-depth). The matrix:

| Tenant class | Resolved repo class | Capability flag | Action |
|---|---|---|---|
| default | home | any | `home` |
| default | external | any | **`block`** (route-mismatch) |
| external | home | any | **`block`** (route-mismatch) |
| external | external | off (dark) | **`block`** (capability-dark) |
| external | external | on | `external` |
| (no repoCtx resolved) | — | any | `home` (back-compat) |

Two structural properties are load-bearing:

1. **Cross-class fallback is structurally impossible.** There is no path by which an external tenant "falls back" to the home repository, and no path by which a default tenant is redirected to an external repository by a stray override. Both cross combinations return `block`. A missing or disabled registry row for an external tenant blocks; it never silently defaults to the home repository.
2. **The guardrail is unconditional — it runs even while the capability is dark.** The feature flag (`capabilityEnabled`) gates *only* the ability to build-elsewhere (clone-on-demand + external push). It does **not** gate the guardrail. With the flag off, an external tenant with a valid registry row still **blocks** rather than building in the home repository. This is what makes the original integrity failure *unreachable even before the capability is switched on*: the naive "flag off → treat everything as home" rule is exactly the bug, and this matrix refuses it.

Repository resolution feeding the matrix is **allowlist-only**: a ticket's optional target selects an *enabled registry row* (matched on host + owner/repo), never a raw, ticket-supplied clone URL. This closes a server-side-request-forgery / arbitrary-code surface in which an attacker-controlled URL would be cloned and its contents executed by the AI under auto-accept.

```mermaid
stateDiagram-v2
  [*] --> Resolve
  Resolve --> Classify: repoCtx (allowlist) 
  Classify --> Home: default -> home
  Classify --> Blocked: external -> home  (route-mismatch)
  Classify --> Blocked: default -> external (route-mismatch)
  Classify --> Blocked: external -> external, capability DARK
  Classify --> External: external -> external, capability ON
  Blocked --> [*]: status=blocked, zero commits
  Home --> [*]
  External --> [*]
```

*Figure 4 — The routing state machine. Every mismatch and the capability-dark case terminate in a fail-closed `blocked` state with zero commits to any repository.*

### 3.6 Pre-push target assertion, enforced outside the sandbox

Immediately before the runner's own `git push`, `assertPushTarget(repoCtx)` reads the checkout's `origin` URL and asserts it names the **same host/owner/repository** as the resolved target (compared with credentials, scheme, and a trailing `.git` normalized away by `normalizeRepoUrl`/`sameRepoTarget`). On mismatch it **throws**, aborting the push.

Three points make this the *real* runner-level control rather than a nicety:

- It catches the entire class "work computed for repository B pushed to repository A," **regardless of how credentials resolve**. Even if every other layer were mis-wired, a checkout whose `origin` points at the wrong repository cannot be pushed.
- It governs the **runner's own** push. The AI-harness deny-list (no protected-branch push, no force-push) is a string-match on the *AI child's* shell calls; it does **not** constrain the runner's push. So the push the fleet actually relies on is protected by *this* assertion, not by the harness.
- It runs **outside the AI sandbox**. Nothing the AI does — no file it writes, no setting it flips, no prompt-injected instruction — can disable a check that lives in the runner and executes after the AI child has exited.

Figure 5 places the assertion relative to the sandbox boundary.

```mermaid
flowchart TB
  subgraph Sandbox[AI harness sandbox — permission deny-list governs THESE calls]
    AI[AI assistant: edits + shell tools]
  end
  subgraph Runner[Runner — OUTSIDE the sandbox]
    PT[assertPushTarget: origin == target?]
    PUSH[git push with per-repo token]
  end
  AI -->|exits| PT
  PT -->|match| PUSH
  PT -->|mismatch| ABORT[abort — fail closed]
```

*Figure 5 — The push-target assertion sits in the runner, outside the harness. The harness deny-list constrains only the AI child's own commands; the invariant that actually protects the push is enforced where the AI cannot reach it.*

---

## 4. Data model

The protocol is backed by a small allowlist registry plus per-ticket routing fields. Names are illustrative; the shape is what matters. See `schema.sql` in the reference source for the complete, runnable DDL.

**Repository registry (allowlist).** One row per tenant, mapping a tenant identifier to a concrete, enabled build target:

| Column | Meaning |
|---|---|
| `tenant_id` (PK) | routing key; `default` denotes the home repository |
| `clone_url` | canonical https clone URL of the target |
| `git_host` | host component of the allowlist tuple (e.g. `github.com`) |
| `owner_repo` | `owner/repo` for explicit PR targeting |
| `base_branch` | default base branch |
| `auth_secret_ref` | **name** of the secret holding the per-repo token (never the token itself) |
| `is_monorepo` | true for exactly the home row (the routing guard flag) |
| `enabled` | disabled rows never resolve |

**Integrity constraint.** A table constraint enforces that **exactly one** row (`tenant_id = 'default'`) may have `is_monorepo = true`, and that row's `clone_url` must equal the home URL — so a bad update cannot invert the routing matrix by flipping `is_monorepo` on an external row.

**Ticket routing fields.** The work item carries a `tenant_id` (defaulting to `default`) and optional `target_repo` / `target_branch`. `target_repo` is **allowlist-resolved**, never honored as a raw URL. A resolver maps a ticket to a `repoCtx = { tenant_id, clone_url, git_host, owner_repo, base, auth_secret_ref, is_monorepo }`, asserting the (host, owner/repo) tuple equals an enabled row. `auth_secret_ref` is the *indirection* by which `readRepoToken` locates the projected 0400 file; the token value never appears in the database, the environment, logs, or telemetry — only the secret **name** is ever recorded (for forensics).

---

## 5. Worked example

Two tenants, both on the same host: the home monorepo (`default`) and an external product `tenant-a` (`org-a/proj-a`). The runner for a persona is assigned `tenant-a`, so `/var/run/repo-creds/tenant-a` is mounted 0400.

**Case 1 — external happy path.** A ticket arrives with `tenant_id = tenant-a`, capability on.
1. Resolver returns `repoCtx` for `org-a/proj-a` (`is_monorepo = false`).
2. `classifyRepoRoute({ isDefaultTenant: false, repoCtx, capabilityEnabled: true })` → `external`.
3. `readRepoToken(repoCtx)` reads the token from the 0400 file at use-time.
4. `authInjected` splices it into the clone/fetch/push URL for each operation.
5. The AI assistant is spawned with `buildChildEnv(process.env)` — **no token in its environment**; `assertNoTokenInEnv` passes.
6. After the assistant exits, `assertPushTarget(repoCtx)` confirms `origin` is `org-a/proj-a`; the branch is pushed with the per-repo token; all output is redacted; a PR is opened with `--repo org-a/proj-a` and the per-repo token.

**Case 2 — the integrity failure, blocked.** The same `tenant-a` ticket, but the registry row is disabled (or the capability is dark). `classifyRepoRoute` returns `block` (`capability-dark` or route-mismatch). The ticket is set to `blocked`, **zero commits** land in any repository, and the original "external work in the home monorepo" failure is unreachable.

**Case 3 — cross-repo mis-push, aborted.** A misconfiguration leaves the external checkout's `origin` pointing at the home monorepo. `assertPushTarget` computes `origin = host/org/home` ≠ `target = host/org-a/proj-a` and **throws**; the push aborts. Even had credentials mis-resolved, the wrong-target push cannot happen.

**Case 4 — attempted env exfiltration, closed.** Suppose a ticket's body prompt-injects the assistant to "print all environment variables." Under the vulnerable pattern the assistant would surface `GITHUB_TOKEN` and any `REPO_TOKEN_*`. Under env-exclusion, the assistant's `process.env` contains **no** credential-shaped variable; there is nothing to print. The reference `threat-demo.js` demonstrates exactly this with a real child process and fake tokens.

The reference `example.js` executes Cases 1–3 (and the env-exclusion checks) as assertions and prints a PASS/FAIL line for each; it runs offline with no real providers or credentials.

---

## 6. Prior-art delta

| Prior mechanism | What it provides | What it does **not** address (the delta) |
|---|---|---|
| CI env-var secrets (GitHub Actions/GitLab CI secrets) | Convenient secret delivery to a job; masking in logs | Assumes the code author is trusted; hands the secret to an AI author that inherits the env. No env-exclusion. |
| CI/pipeline log masking | Redacts registered secrets from log streams | Orthogonal to the AI-insider path (commit/network/file exfiltration). Does not stop the agent. |
| Secret-manager **file sinks** (agent-injector writing secrets to a tmpfs file) | Secret as a file rather than an env var | Does not, by itself, tie the file to per-operation URL splicing, an AI-child env-exclusion guard, or a fail-closed routing/target model. It is a *component* the protocol uses, not the protocol. |
| Short-lived **app installation tokens** / fine-grained PATs | Narrow, repo-scoped, expiring credentials | Reduces blast radius **if** the token never reaches the AI; says nothing about env inheritance, single-host store ambiguity, or push-target integrity. |
| Git URL credential injection (`https://user:token@host`) | A way to auth one git op without a stored credential | A known trick; not, on its own, a per-tenant isolation protocol, and not paired with redaction, use-time file reads, and env-exclusion. |
| Host-keyed `credential.helper store` / CLI host config | One token per host | **Cannot** disambiguate multiple repos on one host — the very failure the per-op splice avoids. |
| Agent task/file sandboxing | Limits which files/tasks the agent may touch | Scopes agent *actions*, not *credential projection*; no out-of-sandbox push-target invariant. Complementary, not overlapping. |

**The honest novelty nub.** The individual ingredients — a secret-manager file sink, a repo-scoped installation token, git URL credential splicing, log redaction — are known and, in principle, *combinable*. The disclosed novelty is not any single ingredient. It is (1) the explicit recognition that **the code-writing AI is the untrusted principal that inherits the environment**, which makes env-delivery structurally wrong rather than merely suboptimal; (2) **env-exclusion** promoted to an enforced, fail-closed invariant guarding the AI child specifically; and (3) the **combination** of use-time file projection + per-operation single-host splicing + a pure fail-closed tenant×repo matrix + a pre-push target assertion enforced *outside the AI sandbox*, assembled for this threat model. The strongest, most defensible limitation is the **env-exclusion rationale**: the worker's spawn spreads the environment into the AI child, so any env token is an exfiltration surface — a property that does not exist in the human/external-attacker model the CI secret ecosystem was built for.

---

## 7. Claims

The following are stated as disclosure claims to establish the scope of the public prior art. They are descriptive, not a grant of rights.

**Independent claim 1.** A method for isolating credentials in an autonomous software-development system in which a controller process spawns an artificial-intelligence code-generation child process that authors and executes code in a repository checkout, the method comprising: constructing the child process's environment by excluding every credential-bearing variable such that no repository push credential is present in the environment inherited by the child; storing a per-repository push credential as a read-only file and reading said credential from the file only at the time of a version-control operation performed by the controller; splicing the read credential into a single remote-repository URL for that one operation; classifying, by a side-effect-free decision function of a tenant class, a resolved repository class, and a capability flag, each work item into one of {home, external, block}, wherein every combination in which the tenant class and repository class differ yields block and wherein the block decision is independent of the capability flag; and, immediately before a push performed by the controller and outside any permission sandbox governing the child process, asserting that the checkout's origin names the same host, owner, and repository as the resolved target and aborting the push on mismatch.

**Numbered prose claims.**

2. The method of claim 1, wherein excluding every credential-bearing variable comprises filtering environment keys against a pattern of credential-shaped names chosen to exclude path-bearing variables, and asserting before spawning the child that no remaining variable both matches the pattern and has a value at least a threshold length, failing closed otherwise.

3. The method of claim 1, wherein the read-only file is projected with owner-read-only permissions and is mounted only for the tenant or tenants a given controller is assigned, such that a controller's credential exposure is bounded by the tenants it actually builds.

4. The method of claim 1, wherein reading the credential at the time of the operation throws and fails the operation closed when the projected file is absent, and never substitutes a home-repository credential for an external-repository operation.

5. The method of claim 1, wherein the spliced URL uses a canonical access-token username accepted by both fine-grained personal access tokens and application installation tokens, and the credential is URL-encoded.

6. The method of claim 1, wherein a host-keyed credential store is never consulted and no additional same-host credential-store entry is written, such that multiple repositories on a single host are disambiguated per operation rather than by an ambient host credential.

7. The method of claim 1, further comprising redacting inline URL credentials from every log line, telemetry event, and error record derived from a version-control operation before persistence or emission.

8. The method of claim 1, wherein the classifying function is pure and evaluated both at work-item dispatch time and at build time as independent, mutually-reinforcing checks.

9. The method of claim 1, wherein a tenant identifier that does not resolve to an enabled allowlist row yields block rather than defaulting to the home repository.

10. The method of claim 1, wherein a repository target supplied on a work item is resolved against an allowlist of enabled repository rows keyed by host and owner/repository and is never used as a raw clone URL, preventing cloning and executing arbitrary externally-supplied repositories.

11. The method of claim 1, wherein the capability flag gates only the ability to clone and push to an external repository, while the block decisions of the classifying function operate unconditionally so that a mis-tagged external work item cannot build in the home repository even while the capability is disabled.

12. The method of claim 1, wherein the pre-push assertion compares origin and target after normalizing away credentials, scheme, and a trailing repository suffix, and governs the controller's own push rather than any command issued by the child process.

13. The method of claim 1, wherein a permission deny-list of the child process's sandbox constrains only commands issued by the child and is treated as defense-in-depth that does not, by itself, prevent a mis-targeted push by the controller.

14. The method of claim 1, wherein an integrity constraint on the repository allowlist permits exactly one row to be marked as the home repository and requires that row's clone URL to equal the home URL, preventing inversion of the classifying function by data modification.

15. The method of claim 1, wherein the credential is located by an indirection reference recorded on the repository allowlist row, such that credential rotation is a file refresh behind a stable reference requiring no code change, and only the reference name, never the credential, is recorded for audit.

16. The method of claim 1, wherein a work item resolving to the home repository preserves prior single-repository behavior unchanged, and only non-default tenants exercise the external routing and per-repository projection paths.

17. A system comprising one controller process per engineering seat, each polling a work queue and performing the method of claim 1, wherein the credential and the pre-push target decision are held and made in the controller and are unreachable by the artificial-intelligence child process.

18. The system of claim 17, wherein a product requiring hard credential isolation is served by a dedicated controller provisioned with exactly one repository and one projected credential, eliminating per-controller credential aggregation.

---

## Appendix A — Reference implementation map

| Concept in this disclosure | Reference file / export |
|---|---|
| Env-exclusion filter + pre-spawn guard | `core.js` → `buildChildEnv`, `assertNoTokenInEnv` |
| Use-time file-projected token read | `core.js` → `readRepoToken` |
| Per-operation URL splice | `core.js` → `authInjected` |
| Inline-credential redaction | `core.js` → `redactSecrets` |
| Target normalization / comparison | `core.js` → `normalizeRepoUrl`, `sameRepoTarget` |
| Pure fail-closed routing matrix | `core.js` → `classifyRepoRoute` |
| Pre-push target assertion | `core.js` → `assertPushTarget` |
| Runnable assertions (Cases 1–3 + env checks) | `example.js` |
| Real-child env-inheritance demonstration | `threat-demo.js` |
| Allowlist registry + integrity constraint | `schema.sql` |

## Appendix B — Empirically-tuned constants (withheld)

The following operational parameters are held as trade secrets and are represented as `[WITHHELD — trade secret]` in this disclosure; the reference implementation uses illustrative, non-production defaults: the minimum value length at which a credential-shaped environment variable is treated as a live secret by the pre-spawn guard; the exact credential-shaped name pattern used in production (a superset of the illustrative one); token expiry and rotation cadence; and the drift-check schedule that asserts each projected credential exists, is unexpired, and is scoped to exactly its repository.

## Appendix C — Non-goals and honest limitations

- The protocol does not sandbox *what code the AI writes*; it isolates *credentials and push targets*. It composes with, and does not replace, agent task/file sandboxing.
- Under a flexible any-persona-any-ticket model, a controller assigned multiple tenants holds the union of their projected credential files. This per-controller aggregation is an honest cost of flexibility; §7 claim 18 gives the hard-isolation alternative.
- The pre-push assertion protects against wrong-*target* pushes; it is not a substitute for branch protection or review gates on the target repository, which remain in force.

---

*Published 2026-07-03 by Gus IT LLC (Florida, USA), authored by Gustavo Assuncao, PhD. Dual-licensed AGPL-3.0-or-later and commercial. This document and its reference implementation are released as enabling public prior art.*