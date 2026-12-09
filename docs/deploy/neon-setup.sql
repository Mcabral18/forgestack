-- ForgeStack: least-privilege roles and schemas on Neon (PostgreSQL 18).
-- Mirrors docker/postgres/init/01-roles.sh for the managed database.
--
-- Run ONCE in the Neon SQL Editor, connected to database "neondb" as the project owner
-- (neondb_owner). Replace the three REPLACE_ME passwords first. Generate each one with:
--   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
--
-- Roles are created with SQL on purpose: roles created in the Neon Console become members of
-- neon_superuser, which would defeat least privilege.

-- Roles --------------------------------------------------------------------------------
CREATE ROLE forgestack_migrator LOGIN PASSWORD 'REPLACE_ME_MIGRATOR_PASSWORD';
CREATE ROLE forgestack_app      LOGIN PASSWORD 'REPLACE_ME_APP_PASSWORD';
CREATE ROLE forgestack_readonly LOGIN PASSWORD 'REPLACE_ME_READONLY_PASSWORD';

-- The migrator runs DDL (drizzle's migrator uses CREATE SCHEMA IF NOT EXISTS).
GRANT CREATE ON DATABASE neondb TO forgestack_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Temporarily let the owner act as the migrator to create schemas it owns ----------------
GRANT forgestack_migrator TO neondb_owner WITH SET TRUE, INHERIT FALSE;
SET ROLE forgestack_migrator;

CREATE SCHEMA app;
CREATE SCHEMA drizzle;   -- migration bookkeeping only

GRANT USAGE ON SCHEMA app TO forgestack_app, forgestack_readonly;

ALTER DEFAULT PRIVILEGES IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forgestack_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA app
  GRANT USAGE, SELECT ON SEQUENCES TO forgestack_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA app
  GRANT SELECT ON TABLES TO forgestack_readonly;

RESET ROLE;
REVOKE forgestack_migrator FROM neondb_owner;

-- Session guards and search_path per role ----------------------------------------------
ALTER ROLE forgestack_app SET search_path = app;
ALTER ROLE forgestack_app SET statement_timeout = '5s';
ALTER ROLE forgestack_app SET lock_timeout = '3s';
ALTER ROLE forgestack_app SET idle_in_transaction_session_timeout = '10s';

ALTER ROLE forgestack_readonly SET search_path = app;
ALTER ROLE forgestack_readonly SET default_transaction_read_only = on;
ALTER ROLE forgestack_readonly SET statement_timeout = '30s';

ALTER ROLE forgestack_migrator SET search_path = app;
ALTER ROLE forgestack_migrator SET lock_timeout = '5s';

-- Verify: should list the three roles and NOT show neon_superuser membership for them.
SELECT r.rolname,
       ARRAY(SELECT b.rolname FROM pg_auth_members m JOIN pg_roles b ON b.oid = m.roleid
             WHERE m.member = r.oid) AS member_of
FROM pg_roles r
WHERE r.rolname LIKE 'forgestack_%'
ORDER BY 1;
