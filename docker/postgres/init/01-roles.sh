#!/usr/bin/env bash
# Creates least-privilege roles and schemas on first database initialization (STACK.md §9).
# Runs once, as the bootstrap owner, via /docker-entrypoint-initdb.d.
# Passwords come from environment variables and are passed as psql variables (never interpolated
# into SQL by the shell).
set -euo pipefail

: "${POSTGRES_MIGRATOR_PASSWORD:?POSTGRES_MIGRATOR_PASSWORD is required}"
: "${POSTGRES_APP_PASSWORD:?POSTGRES_APP_PASSWORD is required}"
: "${POSTGRES_READONLY_PASSWORD:?POSTGRES_READONLY_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v db_name="$POSTGRES_DB" \
  -v migrator_password="$POSTGRES_MIGRATOR_PASSWORD" \
  -v app_password="$POSTGRES_APP_PASSWORD" \
  -v readonly_password="$POSTGRES_READONLY_PASSWORD" <<'SQL'
-- Roles ------------------------------------------------------------------------------------
CREATE ROLE forgestack_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE forgestack_app      LOGIN PASSWORD :'app_password';
CREATE ROLE forgestack_readonly LOGIN PASSWORD :'readonly_password';

-- Nobody but the owner may create objects in public; nobody may connect unless granted.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO forgestack_migrator, forgestack_app, forgestack_readonly;
-- The migrator runs DDL. PostgreSQL checks CREATE on the database even for
-- CREATE SCHEMA IF NOT EXISTS (used by drizzle's migrator), so grant it to the migrator only.
GRANT CREATE ON DATABASE :"db_name" TO forgestack_migrator;

-- Schemas: owned by the migrator, which runs all DDL --------------------------------------
CREATE SCHEMA app AUTHORIZATION forgestack_migrator;
CREATE SCHEMA drizzle AUTHORIZATION forgestack_migrator;   -- migration bookkeeping only

GRANT USAGE ON SCHEMA app TO forgestack_app, forgestack_readonly;

-- Future tables/sequences created by the migrator in "app" get least-privilege grants.
ALTER DEFAULT PRIVILEGES FOR ROLE forgestack_migrator IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forgestack_app;
ALTER DEFAULT PRIVILEGES FOR ROLE forgestack_migrator IN SCHEMA app
  GRANT USAGE, SELECT ON SEQUENCES TO forgestack_app;
ALTER DEFAULT PRIVILEGES FOR ROLE forgestack_migrator IN SCHEMA app
  GRANT SELECT ON TABLES TO forgestack_readonly;

-- Session guards and search_path per role -----------------------------------------------
ALTER ROLE forgestack_app SET search_path = app;
ALTER ROLE forgestack_app SET statement_timeout = '5s';
ALTER ROLE forgestack_app SET lock_timeout = '3s';
ALTER ROLE forgestack_app SET idle_in_transaction_session_timeout = '10s';

ALTER ROLE forgestack_readonly SET search_path = app;
ALTER ROLE forgestack_readonly SET default_transaction_read_only = on;
ALTER ROLE forgestack_readonly SET statement_timeout = '30s';

ALTER ROLE forgestack_migrator SET search_path = app;
ALTER ROLE forgestack_migrator SET lock_timeout = '5s';
SQL

echo "ForgeStack roles and schemas created."
