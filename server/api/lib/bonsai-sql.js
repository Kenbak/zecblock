// One-row probe: true when the subquery finds a row. Written as a LIMIT 1
// scalar subquery, not EXISTS: the planner may turn an EXISTS in a select
// list into a hashed subplan over every Bonsai output and input (seconds once
// Bonsai is busy), while this always runs as a per-row index lookup.
const probe = (from, where) => `COALESCE((SELECT true FROM ${from} WHERE ${where} LIMIT 1), false)`;

// Whether a transaction carries NU8 post-quantum (Bonsai) entries, as a SQL
// boolean expression for transaction-list queries. Bonsai outputs are indexed
// as `script_type = 'pq_bonsai'` (migration 054's partial index on txid, empty
// before NU8, keeps this cheap); Bonsai inputs carry their `tu…` PQ address.
function hasBonsaiSql(alias = 't') {
  return `(${probe('transaction_outputs bonsai_out', `bonsai_out.txid = ${alias}.txid AND bonsai_out.script_type = 'pq_bonsai'`)}
          OR ${probe('transaction_inputs bonsai_in', `bonsai_in.txid = ${alias}.txid AND bonsai_in.address LIKE 'tu%'`)})`;
}

// Txids of every transaction with Bonsai entries: those that create a Bonsai
// output, and those that spend one (spent_txid). Both read migration 054's
// partial index, so the set is computed from Bonsai rows only and is empty,
// and free, before NU8. Use inside `t.txid IN (...)`.
function bonsaiTxidsSql() {
  return `SELECT txid FROM transaction_outputs WHERE script_type = 'pq_bonsai'
          UNION
          SELECT spent_txid FROM transaction_outputs
          WHERE script_type = 'pq_bonsai' AND spent_txid IS NOT NULL`;
}

// Which way value moved relative to Bonsai coins, as a SQL text expression:
// NULL (no Bonsai), 'into' (creates Bonsai only), 'out' (spends Bonsai only)
// or 'within'. Change decides nothing, matching the transaction page
// (app/tx/[txid]/components/tx-classification.ts): Bonsai on both sides is
// 'out' when only the outputs have a legacy side, 'into' when only the
// inputs do, else 'within'. CASE evaluates lazily, so rows without Bonsai
// cost the same two index probes as hasBonsaiSql.
function bonsaiFlowSql(alias = 't') {
  const pqOut = probe('transaction_outputs o', `o.txid = ${alias}.txid AND o.script_type = 'pq_bonsai'`);
  const pqIn = probe('transaction_inputs i', `i.txid = ${alias}.txid AND i.address LIKE 'tu%'`);
  const legacyOut = probe('transaction_outputs o', `o.txid = ${alias}.txid AND o.address IS NOT NULL AND o.script_type IS DISTINCT FROM 'pq_bonsai'`);
  const legacyIn = probe('transaction_inputs i', `i.txid = ${alias}.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%'`);
  return `(CASE
    WHEN NOT ${pqOut} AND NOT ${pqIn} THEN NULL
    WHEN NOT ${pqIn} THEN 'into'
    WHEN NOT ${pqOut} THEN 'out'
    WHEN ${legacyOut} AND NOT ${legacyIn} THEN 'out'
    WHEN ${legacyIn} AND NOT ${legacyOut} THEN 'into'
    ELSE 'within' END)`;
}

module.exports = { hasBonsaiSql, bonsaiTxidsSql, bonsaiFlowSql };
