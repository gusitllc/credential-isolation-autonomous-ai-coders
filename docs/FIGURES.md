# Figures

This companion collects the diagrams referenced by the disclosure with expanded captions. All diagrams are Mermaid and render in any Mermaid-aware viewer.

## Figure 1 — Ticket lifecycle through the protocol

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

The two diamonds are the fail-closed choke points. Both execute in the runner, outside the AI child. Note that the credential (`readRepoToken`) is materialized only on the `external` branch and only after routing has been decided — a blocked ticket never reads a token.

## Figure 2 — The env-inheritance exfiltration surface and its closure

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
  R->>R: assertNoTokenInEnv(childEnv)
  R->>C: spawn(cmd, { env: childEnv })
  C->>C: read process.env.GITHUB_TOKEN -> undefined
  Note over C: no credential reachable
```

This is the load-bearing novelty. In the conventional CI model the code author is trusted, so (A) is acceptable. When the author is an AI under auto-accept, (A) is an open channel and (B) is mandatory. The `assertNoTokenInEnv` step converts the discipline into a fail-closed invariant.

## Figure 3 — Per-operation URL splice and redaction gate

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

The credential exists in a materialized form only inside one git operation. Every string leaving that operation passes the redaction gate before it can be logged, emitted, or stored — so a spliced URL cannot leak through diagnostics.

## Figure 4 — The routing state machine (fail-closed)

```mermaid
stateDiagram-v2
  [*] --> Resolve
  Resolve --> Classify: repoCtx (allowlist)
  Classify --> Home: default -> home
  Classify --> Blocked: external -> home (route-mismatch)
  Classify --> Blocked: default -> external (route-mismatch)
  Classify --> Blocked: external -> external, capability DARK
  Classify --> External: external -> external, capability ON
  Blocked --> [*]: status=blocked, zero commits
  Home --> [*]
  External --> [*]
```

Every mismatch and the capability-dark case terminate in `Blocked` with zero commits. Crucially, `Blocked` is reachable even while the capability is off — the guardrail does not depend on the feature flag.

## Figure 5 — The push-target assertion sits outside the sandbox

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

The harness deny-list constrains only the AI child's own commands. The invariant that actually protects the push is enforced in the runner, after the child has exited, where nothing the AI wrote can disable it.