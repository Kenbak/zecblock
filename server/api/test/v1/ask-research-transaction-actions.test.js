'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileResearchSQL,instructionsFor}=require('../../v1/lib/ask-research-sql');
const {researchUnitsFor}=require('../../v1/lib/ask-research-plan-quality');
const {catalogueFor}=require('../../../../lib/ask/research-catalogue');
// transaction-actions.md: per-transaction Orchard/Ironwood action counts on the
// public core transactions dataset (transaction-actions-v1.sql).
const daily=`SELECT to_char(to_timestamp(timestamp),'YYYY-MM-DD') AS day,
 sum(ironwood_actions) AS ironwood_actions,count(*) FILTER (WHERE ironwood) AS ironwood_txs
FROM transactions
WHERE height>=3428144 AND timestamp<EXTRACT(EPOCH FROM DATE '2026-12-15')::bigint
GROUP BY 1 ORDER BY 1`;
test('the core transactions dataset lists both action counts in every catalogue',()=>{
 for(const extended of [false,true]){
  const transactions=catalogueFor(extended).find(d=>d.id==='transactions');
  assert.deepEqual(transactions.columns.split(', ').slice(-2),['orchard_actions','ironwood_actions']);
  assert.match(transactions.description,/reveal no amounts/);
  assert.match(instructionsFor(extended),/transactions\([^)]*,orchard_actions,ironwood_actions\)/);
  assert.match(instructionsFor(extended),/never present actions as payments/);
 }
});
test('Ironwood actions per UTC day since activation passes the research policy',async()=>{
 for(const extended of [false,true]){
  const compiled=await compileResearchSQL({version:3,sql:daily,limit:200},{extended});
  assert.deepEqual(compiled.datasets,['transactions']);
  assert.match(compiled.text,/analytics_public\.transactions_query/);
  assert.match(compiled.text,/ironwood_actions/);
 }
});
test('summed actions carry a count unit, never a monetary one',async()=>{
 const {targets}=await researchUnitsFor('SELECT sum(orchard_actions) AS orchard_actions,sum(ironwood_actions) AS ironwood_actions FROM transactions');
 assert.deepEqual(targets.map(t=>t.unit),['count','count']);
});
