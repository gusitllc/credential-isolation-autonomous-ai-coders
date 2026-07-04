# Credential-Isolation Protocol for Autonomous AI Coders

**Defensive publication + clean-room reference implementation.**
Public prior art establishing, as of **2026-07-03**, a credential-isolation protocol purpose-built for a threat model that conventional CI secret handling does not cover: **the code-writing AI agent is the untrusted principal.**

> Author: **Gustavo Assuncao, PhD** · Publisher: **Gus IT LLC (Florida, USA)** · Contact: **gus@gusit.de**

---

## Why this exists

Autonomous AI coding fleets run one AI code-generation agent per engineering seat. The agent branches, commits, and pushes on behalf of the fleet. It is spawned as a child of a small controller process and — under the ordinary `spawn(cmd, { env: { ...process.env } })` pattern — **inherits the controller's entire environment.** Because the agent authors and executes arbitrary code under an auto-accept edit mode, **any credential in that environment is an exfiltration surface.**

Conventional CI secret handling (environment variables + log masking) was designed for a world where the code author is trusted and the threats are external attackers and accidental log disclosure. That model is not merely weaker against an AI insider — it is *structurally inapplicable*: log masking does not stop an agent from embedding a token in a commit or a network call, and env-delivery hands the token straight to the untrusted author.

This repository publishes, as enabling public prior art, a protocol that treats the AI as an insider and isolates credentials accordingly — **to bar others from patenting the disclosed mechanism** and to make it freely usable under the license below.

## The mechanism in one paragraph

Per-repository tokens are projected as **read-only (0400) files** and read **only at the instant of use** by the controller — never placed in any environment inherited by the AI child (**env-exclusion**, enforced by a build-child-env filter and a fail-closed pre-spawn guard). Each git operation **splices** its own token into a single remote URL, bypassing the host-keyed credential store (which cannot disambiguate multiple repositories on one host), with **inline-credential redaction** on every output path. A **pure, fail-closed tenant-class × repository-class routing matrix** classifies every work item into `home | external | block`; every cross-class combination blocks, and the guardrail runs **unconditionally** even while the build capability is dark. Immediately before push, an **`assertPushTarget`** re-verifies the checkout's origin host/owner/repository — in the controller, **outside** the AI harness's permission rules, so nothing the AI does can disable it.

## What's here

| Path | Contents |
|---|---|
| [`DEFENSIVE-PUBLICATION.md`](./DEFENSIVE-PUBLICATION.md) | The full ~5,000-word disclosure: threat model, mechanism, data model, worked example, prior-art delta, and claims. |
| [`docs/FIGURES.md`](./docs/FIGURES.md) | The Mermaid diagrams with expanded captions. |
| [`docs/PRIOR-ART.md`](./docs/PRIOR-ART.md) | Real references, a delta table, and the honest novelty nub. |
| [`docs/OPEN-SOURCE-APP.md`](./docs/OPEN-SOURCE-APP.md) | How the reference maps to a real app + an AKS/Kubernetes deployment sketch. |
| [`src/`](./src/) | Clean-room, dependency-free, offline-runnable Node.js (ESM) reference. |

## Run the reference (offline, no install, no secrets)

```bash
cd src
node example.js       # routing matrix, env-exclusion, use-time tokens, splice+redact, push-target
node threat-demo.js   # spawns a REAL child to show the env-inheritance surface and its closure
```

Requires only Node.js 18+. No network access, no providers, no credentials — every side-effecting dependency is injected against in-memory stubs. Any token strings in the demos are obvious fakes.

## Scope and non-goals

- This is a **prior-art disclosure**, not a product. The reference is illustrative and intentionally minimal.
- It isolates **credentials and push targets**; it does not sandbox *what code the AI writes*. It composes with agent task/file sandboxing.
- It is distinct from task/file-scoping schemes: those constrain the agent's actions, whereas this protocol keeps the credential and the push-target decision **out of the agent entirely**.

## License

Dual-licensed:

- **AGPL-3.0-or-later** — free/open-source use. Note the AGPL network clause: a network-served deployment must offer corresponding source under the same terms.
- **Commercial** — for use without AGPL obligations, obtain a commercial license from **Gus IT LLC**. Contact **gus@gusit.de**.

`SPDX-License-Identifier: AGPL-3.0-or-later`

## Citation

> Gustavo Assuncao, PhD. *Credential-Isolation Protocol for Autonomous AI Coders in Multi-Tenant Repositories.* Gus IT LLC (Florida, USA), 2026-07-03. Defensive publication (public prior art). Dual-licensed AGPL-3.0-or-later + commercial.

---

*Published 2026-07-03 to establish dated, enabling public prior art. No warranty; see LICENSE.*