\set ON_ERROR_STOP on
DO $$BEGIN IF current_database()<>'ask_analytics' THEN RAISE EXCEPTION 'ask_analytics required';END IF;END$$;
DROP INDEX CONCURRENTLY IF EXISTS public.ask_address_activity_height_idx;
