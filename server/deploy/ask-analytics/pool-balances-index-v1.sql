\set ON_ERROR_STOP on
-- Two very small partial indexes for post_quantum_address_changes_query. Built
-- without blocking replication: do not wrap in a transaction.
-- Rollback: DROP INDEX CONCURRENTLY for both.
SET lock_timeout='5s';SET statement_timeout=0;
SET ROLE analytics_owner;
CREATE INDEX CONCURRENTLY transaction_outputs_post_quantum_idx ON public.transaction_outputs(address) WHERE address LIKE 'tu1%';
CREATE INDEX CONCURRENTLY transaction_inputs_post_quantum_idx ON public.transaction_inputs(address) WHERE address LIKE 'tu1%';
RESET ROLE;
