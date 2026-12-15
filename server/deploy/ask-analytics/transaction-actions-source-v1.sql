\set ON_ERROR_STOP on
-- Mainnet publisher: adds orchard_actions and ironwood_actions to the reviewed
-- public.transactions column list. Real production metadata change; owner
-- approval only. Apply transaction-actions-v1.sql on the analytics store FIRST.
-- No source rows, writers, indexer or API change. Rollback:
-- transaction-actions-source-v1-rollback.sql.
-- PostgreSQL 16 has no per-table column-list ALTER: public.transactions is
-- dropped and re-added in this one transaction, so the subscriber never sees it
-- unpublished. Its pg_subscription_rel row stays 'r': no REFRESH PUBLICATION is
-- needed, and a REFRESH would not re-copy it. Rows already replicated keep NULL
-- actions until the transaction-actions.md backfill.
BEGIN;
SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='5s';
DO $$BEGIN
 IF current_database()<>'zcash_explorer_mainnet' OR pg_is_in_recovery()
 OR NOT EXISTS(SELECT FROM pg_publication WHERE pubname='ask_public_core_v1' AND NOT puballtables)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ask_core_replicator' AND rolreplication AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole)
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname IN('orchard_actions','ironwood_actions') AND atttypid='integer'::regtype AND NOT attisdropped)<>2
 OR has_column_privilege('ask_core_replicator','public.transactions','orchard_actions','SELECT')
 OR has_column_privilege('ask_core_replicator','public.transactions','ironwood_actions','SELECT')
 -- The reviewed 13 columns, no row filter (attnames follow table order).
 OR (SELECT array_agg(a::text ORDER BY a) FROM pg_publication_tables p CROSS JOIN unnest(p.attnames) a WHERE p.pubname='ask_public_core_v1' AND p.schemaname='public' AND p.tablename='transactions')
    IS DISTINCT FROM ARRAY['block_hash','block_height','block_time','fee','has_ironwood','has_orchard','has_sapling','has_sprout','is_coinbase','size','txid','value_balance_ironwood','value_balance_orchard']
 OR EXISTS(SELECT FROM pg_publication_tables WHERE pubname='ask_public_core_v1' AND schemaname='public' AND tablename='transactions' AND rowfilter IS NOT NULL)
 THEN RAISE EXCEPTION 'Existing reviewed mainnet source feed with the original transaction columns required'; END IF;
END$$;
GRANT SELECT(orchard_actions,ironwood_actions) ON public.transactions TO ask_core_replicator;
ALTER PUBLICATION ask_public_core_v1 DROP TABLE public.transactions;
ALTER PUBLICATION ask_public_core_v1 ADD TABLE public.transactions(txid,block_height,block_hash,size,fee,value_balance_orchard,is_coinbase,block_time,has_sapling,has_orchard,has_sprout,has_ironwood,value_balance_ironwood,orchard_actions,ironwood_actions);
COMMIT;
