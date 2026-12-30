-- Public API role: read everything, write only the fork-monitor tables and mempool expiries.
-- Run as postgres with -v db=<database>; expects :'pw' set by the include.
\set ON_ERROR_STOP on
\i /run/zecblock-api-pw.psql
BEGIN;
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zecblock_api') AS need_role \gset
\if :need_role
  CREATE ROLE zecblock_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 60;
\endif
ALTER ROLE zecblock_api PASSWORD :'pw';
COMMENT ON ROLE zecblock_api IS 'Public API: read all, write only tip_reports, fork_monitor_nodes and mempool_expiries (2026-12-05 data-integrity review)';
-- Server-side safety net behind the API's own 15 s limit. The heaviest API
-- queries average about 91 MB of temporary files per run (2026-12-22).
ALTER ROLE zecblock_api SET statement_timeout = '15s';
ALTER ROLE zecblock_api SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE zecblock_api SET temp_file_limit = '2GB';
-- Per sort or hash step. Above 32 MB the planner drops the parallel plan of the
-- mining pool queries (6.1 s instead of 1.7 s). The few larger joins ask for
-- more themselves: server/api/lib/query-memory.js.
ALTER ROLE zecblock_api SET work_mem = '32MB';
GRANT CONNECT ON DATABASE :"db" TO zecblock_api;
GRANT USAGE ON SCHEMA public TO zecblock_api;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO zecblock_api;
ALTER DEFAULT PRIVILEGES FOR ROLE zcash_user IN SCHEMA public GRANT SELECT ON TABLES TO zecblock_api;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO zecblock_api;
GRANT INSERT ON tip_reports TO zecblock_api;
GRANT USAGE ON SEQUENCE tip_reports_id_seq TO zecblock_api;
GRANT INSERT, UPDATE, DELETE ON fork_monitor_nodes TO zecblock_api;
-- Migration 069, mainnet only.
SELECT to_regclass('public.mempool_expiries') IS NOT NULL AS has_expiries \gset
\if :has_expiries
  GRANT INSERT ON mempool_expiries TO zecblock_api;
\endif
COMMIT;
