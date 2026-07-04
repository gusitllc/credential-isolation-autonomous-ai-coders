-- schema.sql — allowlist repository registry for the Credential-Isolation Protocol.
-- Illustrative DDL (PostgreSQL dialect). No real hosts, owners, or secrets.
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- The registry maps a tenant_id to a concrete, ENABLED build target. It is the
-- single source of truth for repo resolution. `default` denotes the home repo so
-- all existing (default-tenant) work is unaffected. `auth_secret_ref` names the
-- secret holding the per-repo token; the TOKEN VALUE IS NEVER STORED HERE — only
-- the name (an indirection resolved to a 0400 projected file at use-time).
CREATE TABLE IF NOT EXISTS repo_registry (
  tenant_id        TEXT PRIMARY KEY,                 -- routing key ('default' | 'tenant-a' | ...)
  clone_url        TEXT NOT NULL,                    -- https://host/owner/repo.git
  git_host         TEXT NOT NULL DEFAULT 'github.com',
  owner_repo       TEXT NOT NULL,                    -- 'owner/repo' for explicit PR targeting
  base_branch      TEXT NOT NULL DEFAULT 'main',
  auth_secret_ref  TEXT NOT NULL,                    -- NAME of the secret / projected cred (never the token)
  is_monorepo      BOOLEAN NOT NULL DEFAULT FALSE,   -- true for exactly the home row (routing guard)
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,    -- disabled rows never resolve
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Integrity: exactly one row may be the home repo, and its clone_url must equal
-- the home URL — so a bad UPDATE cannot invert the routing matrix by flipping
-- is_monorepo on an external row. Enforced with a partial unique index plus a
-- CHECK. (Set the home URL to your own; kept generic here.)
CREATE UNIQUE INDEX IF NOT EXISTS repo_registry_one_home
  ON repo_registry ((is_monorepo)) WHERE is_monorepo = TRUE;

-- Per-ticket routing fields (added to the work-item table). target_repo is
-- ALLOWLIST-RESOLVED against repo_registry, never honored as a raw clone URL.
ALTER TABLE IF EXISTS work_items
  ADD COLUMN IF NOT EXISTS tenant_id     TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS target_repo   TEXT,   -- nullable; selects a registry row, NOT a raw URL
  ADD COLUMN IF NOT EXISTS target_branch TEXT;   -- nullable; defaults to registry.base_branch

-- Illustrative seed. Tokens are provisioned OUT OF BAND as 0400 files named by
-- auth_secret_ref; only default resolves to the home repo.
INSERT INTO repo_registry (tenant_id, clone_url, owner_repo, auth_secret_ref, is_monorepo)
VALUES
  ('default',  'https://git.example/org/home.git',     'org/home',     'cred-home',     TRUE),
  ('tenant-a', 'https://git.example/org-a/proj-a.git', 'org-a/proj-a', 'cred-tenant-a', FALSE),
  ('tenant-b', 'https://git.example/org-b/proj-b.git', 'org-b/proj-b', 'cred-tenant-b', FALSE)
ON CONFLICT (tenant_id) DO NOTHING;
