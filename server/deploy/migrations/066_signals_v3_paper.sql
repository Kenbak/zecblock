-- networks: mainnet
-- 066: One forward-only paper run. The job runs as the migration owner.
-- Keep it outside public (the API role has default SELECT there).
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '120s';

CREATE SCHEMA IF NOT EXISTS paper_v3;
REVOKE ALL ON SCHEMA paper_v3 FROM PUBLIC;

CREATE TABLE IF NOT EXISTS paper_v3.paper_runs (
    run_id smallint PRIMARY KEY DEFAULT 1 CHECK (run_id = 1),
    rule text NOT NULL DEFAULT 'v3.1-sma50' CHECK (rule = 'v3.1-sma50'),
    activated_at timestamptz NOT NULL,
    start_date date NOT NULL,
    initial_usd numeric NOT NULL DEFAULT 10000 CHECK (initial_usd = 10000),
    fee_rate numeric NOT NULL DEFAULT 0.0015 CHECK (fee_rate = 0.0015),
    slippage_rate numeric NOT NULL DEFAULT 0.0010 CHECK (slippage_rate = 0.0010)
);

-- READY freezes both averages and yesterday's observation before requesting spot.
CREATE TABLE IF NOT EXISTS paper_v3.paper_attempts (
    attempt_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id smallint NOT NULL REFERENCES paper_v3.paper_runs,
    decision_date date NOT NULL,
    committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    status text NOT NULL CHECK (status IN ('READY','INCOMPLETE','SETTLED','MISSED_EXPIRED')),
    reason text,
    signal_price_usd numeric,
    sma50 numeric,
    sma200 numeric,
    CHECK (status <> 'READY' OR (signal_price_usd IS NOT NULL AND sma50 IS NOT NULL AND sma200 IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS paper_one_snapshot ON paper_v3.paper_attempts(run_id, decision_date)
    WHERE status = 'READY';
CREATE UNIQUE INDEX IF NOT EXISTS paper_one_outcome ON paper_v3.paper_attempts(run_id, decision_date)
    WHERE status IN ('SETTLED','MISSED_EXPIRED');

CREATE TABLE IF NOT EXISTS paper_v3.paper_quotes (
    run_id smallint NOT NULL REFERENCES paper_v3.paper_runs,
    decision_date date NOT NULL,
    source text NOT NULL,
    price_usd numeric NOT NULL CHECK (price_usd > 0 AND price_usd < 'Infinity'),
    source_updated_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL,
    committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (run_id, decision_date),
    CHECK (source_updated_at BETWEEN received_at - interval '10 minutes' AND received_at),
    CHECK ((received_at AT TIME ZONE 'UTC')::date = decision_date)
);

CREATE TABLE IF NOT EXISTS paper_v3.paper_decisions (
    run_id smallint NOT NULL,
    account_id text NOT NULL CHECK (account_id IN ('v3.1-sma50','buy_and_hold','sma200')),
    decision_date date NOT NULL,
    signal_date date NOT NULL CHECK (signal_date = decision_date - 1),
    price_convention text NOT NULL DEFAULT 'utc_00_open' CHECK (price_convention = 'utc_00_open'),
    target text NOT NULL CHECK (target IN ('LONG','CASH')),
    PRIMARY KEY (run_id, account_id, decision_date),
    FOREIGN KEY (run_id, decision_date) REFERENCES paper_v3.paper_quotes
);

CREATE TABLE IF NOT EXISTS paper_v3.paper_fills (
    run_id smallint NOT NULL,
    account_id text NOT NULL,
    decision_date date NOT NULL,
    side text NOT NULL CHECK (side IN ('BUY','SELL')),
    quantity_zec numeric NOT NULL CHECK (quantity_zec > 0),
    fee_usd numeric NOT NULL CHECK (fee_usd > 0),
    slippage_usd numeric NOT NULL CHECK (slippage_usd > 0),
    PRIMARY KEY (run_id, account_id, decision_date),
    FOREIGN KEY (run_id, account_id, decision_date) REFERENCES paper_v3.paper_decisions
);

CREATE TABLE IF NOT EXISTS paper_v3.paper_equity (
    run_id smallint NOT NULL,
    account_id text NOT NULL,
    decision_date date NOT NULL,
    cash_usd numeric NOT NULL CHECK (cash_usd >= 0),
    quantity_zec numeric NOT NULL CHECK (quantity_zec >= 0),
    equity_usd numeric NOT NULL CHECK (equity_usd > 0),
    PRIMARY KEY (run_id, account_id, decision_date),
    FOREIGN KEY (run_id, account_id, decision_date) REFERENCES paper_v3.paper_decisions
);

-- Queue and delivery receipts are separate events. Claim failure alerts before I/O.
CREATE TABLE IF NOT EXISTS paper_v3.paper_notifications (
    run_id smallint NOT NULL REFERENCES paper_v3.paper_runs,
    decision_date date NOT NULL,
    event text NOT NULL CHECK (event IN ('REPORT','SENT','ALERT')),
    body text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (run_id, decision_date, event),
    CHECK ((event = 'SENT') = (body IS NULL))
);

CREATE OR REPLACE FUNCTION paper_v3.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Paper records are append-only';
END;
$$;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['paper_runs','paper_attempts','paper_quotes','paper_decisions',
                             'paper_fills','paper_equity','paper_notifications'] LOOP
        EXECUTE format('CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE
            ON paper_v3.%I FOR EACH STATEMENT EXECUTE FUNCTION paper_v3.reject_change()', t);
    END LOOP;
END;
$$;
COMMIT;
