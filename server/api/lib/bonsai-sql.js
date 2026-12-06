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

module.exports = { hasBonsaiSql };
