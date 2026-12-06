// Whether a transaction carries NU8 post-quantum (Bonsai) entries, as a SQL
// boolean expression for transaction-list queries. Bonsai outputs are indexed
// as `script_type = 'pq_bonsai'` (migration 054's partial index on txid, empty
// before NU8, keeps this cheap); Bonsai inputs carry their `tu…` PQ address.
function hasBonsaiSql(alias = 't') {
  return `(EXISTS (SELECT 1 FROM transaction_outputs bonsai_out
             WHERE bonsai_out.txid = ${alias}.txid AND bonsai_out.script_type = 'pq_bonsai')
          OR EXISTS (SELECT 1 FROM transaction_inputs bonsai_in
             WHERE bonsai_in.txid = ${alias}.txid AND bonsai_in.address LIKE 'tu%'))`;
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

module.exports = { hasBonsaiSql, bonsaiTxidsSql };
