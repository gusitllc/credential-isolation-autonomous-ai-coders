# Prior Art

This note lists the real, publicly-documented mechanisms nearest to the disclosed protocol and states precisely where the protocol diverges. The purpose is honesty about what is known and clarity about the novelty being placed into the public domain.

## References (public, real)

1. **GitHub Actions encrypted secrets and `GITHUB_TOKEN`.** Secrets are delivered to jobs as environment variables/inputs and are masked in logs. Documented behavior: secrets are *not* passed to workflows triggered from forks by default, and masking redacts registered values from log output. The model assumes the workflow code is authored by trusted maintainers.
2. **GitLab CI/CD variables and masked/protected variables.** Same shape: environment delivery plus log masking, with "protected" scoping to protected branches. Again predicated on trusted job code.
3. **HashiCorp Vault Agent injector / secret file sinks.** Vault Agent can render secrets to files (tmpfs) consumed by an application, as an alternative to environment injection. This is a real, deployable "secret as a file" primitive.
4. **GitHub App installation tokens and fine-grained PATs.** Short-lived, repository-scoped credentials; installation tokens expire in an hour, fine-grained PATs can be pinned to a single repository with minimal permissions. The canonical username `x-access-token` is used for git-over-HTTPS with these tokens.
5. **Git URL credential embedding.** `https://<user>:<token>@host/owner/repo.git` authenticates a git operation without a stored credential — a widely-used pattern, including in CI bootstrap scripts.
6. **Git `credential.helper store` and CLI host configuration.** Host-keyed credential caches: one credential per protocol+host, documented as such.
7. **Agent/tool sandboxing and permission systems for AI coding assistants.** Permission modes and allow/deny lists that constrain which shell commands and file operations an assistant may perform (e.g., denying pushes to protected branches, denying force-push).
8. **Prompt-injection and agent exfiltration research (2023–2026).** A growing body documenting that LLM agents can be steered to read and leak accessible secrets, motivating least-authority designs for agent environments.

## Delta table

| # | Reference gives | Protocol adds / differs |
|---|---|---|
| 1,2 | Env-delivered secrets + log masking for trusted job code | Recognizes the AI code-author as the untrusted principal that *inherits* the env; **excludes** all credentials from the child env and asserts it fail-closed |
| 3 | Secret rendered to a file | Ties the file to **use-time reads by the runner only**, per-tenant 0400 mounts, and a strict no-home-fallback throw for missing external creds |
| 4 | Repo-scoped, short-lived tokens | Ensures such a token **never reaches the AI**, and is spliced per-operation so single-host repos never collide |
| 5 | URL credential embedding | Pairs it with **redaction on every output path** and use-time file projection, as one part of a per-tenant isolation protocol |
| 6 | One credential per host | Deliberately **bypassed**: the host-keyed store is never consulted, because it *cannot* disambiguate same-host repos |
| 7 | Constrains the agent's own commands | Adds a **runner-side, out-of-sandbox** push-target invariant that the agent cannot disable, plus a pure fail-closed routing matrix |
| 8 | Shows agents can exfiltrate | Provides the concrete **env-exclusion** countermeasure and a runnable demonstration of the surface and its closure |

## The honest novelty nub

The prior-art posture is **moderate**: a Vault file sink (3) and a GitHub App/fine-grained token (4) are individually well-known and, in principle, *combinable* into "a repo-scoped token in a file." If someone had combined exactly those two for an AI runner, the file-projection idea alone would not be novel.

What is not anticipated by any single reference, and what this disclosure places in the public domain, is threefold. First, the **threat-model inversion**: the code-writing AI, running in-process and inheriting the environment under auto-accept, is the untrusted principal — which makes env-delivery (the CI default of references 1–2) *structurally* wrong, not merely weaker. Second, **env-exclusion as an enforced, fail-closed invariant** specifically guarding the AI child, rather than a mere "prefer files" recommendation. Third, the **assembled combination** for this threat model: use-time file projection + per-operation single-host URL splicing (which bypasses the store of reference 6 precisely because it cannot disambiguate) + a pure fail-closed tenant×repo routing matrix whose guardrail is unconditional even when the capability is dark + a pre-push target assertion enforced **outside** the agent sandbox (beyond reference 7's scope). The strongest, most defensible limitation is the **env-exclusion rationale** — the observation that the runner's spawn spreads its environment into the AI child, so any environment-resident token is an exfiltration surface, a fact that simply does not obtain in the human/external-attacker model the CI secret ecosystem was built around.