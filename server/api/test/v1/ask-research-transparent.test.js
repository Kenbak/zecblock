'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {compileResearchSQL,instructionsFor}=require('../../v1/lib/ask-research-sql');
const {researchUnitsFor}=require('../../v1/lib/ask-research-plan-quality');
const {catalogueFor,isPublished,canonicalIds,coreGatedIds}=require('../../../../lib/ask/research-catalogue');
const {examplesFor}=require('../../../../lib/ask/sql-examples');
const {coreViews}=require('../../v1/lib/ask-core-catalogue');
const {cases}=require('../../v1/lib/ask-research-eval-cases');
const deploy=name=>fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8');
const ids=['transparent_outputs','transparent_inputs'];
const entry=id=>catalogueFor(true).find(d=>d.id===id);

test('both transparent datasets are published extended datasets behind their own readiness',async()=>{
 for(const id of ids){
  assert.equal(isPublished(id),true,id);
  assert.ok(entry(id)&&!catalogueFor(false).some(d=>d.id===id),id);
  assert.ok(canonicalIds.includes(id)&&!coreGatedIds.includes(id),id);
  assert.ok(coreViews.includes(`${id}_query`),id);
  assert.ok(cases.some(c=>(c.requires||[]).includes(id)),id);
  await assert.rejects(compileResearchSQL({version:3,sql:`SELECT * FROM ${id}`,limit:1}),/not admitted/);
  assert.deepEqual((await compileResearchSQL({version:3,sql:`SELECT * FROM ${id}`,limit:1},{extended:true})).datasets,[id]);
 }
});
test('catalogue columns are the view columns; the export-only counts view stays unreachable',async()=>{
 const columns=(file,id)=>new RegExp(`VIEW analytics_public\\.${id}_query[\\s\\S]*?\\n SELECT ([^\\n]+)\\n`).exec(deploy(file))[1].split(',').map(p=>p.trim().split(/ AS |\./).pop());
 assert.deepEqual(columns('transparent-v1.sql','transparent_outputs'),entry('transparent_outputs').columns.split(', '));
 for(const file of ['transparent-v1.sql','transparent-inputs-view-v1.sql','transparent-inputs-view-v1-rollback.sql'])
  assert.deepEqual(columns(file,'transparent_inputs'),entry('transparent_inputs').columns.split(', '),file);
 const details=['version','expiry_height','inputs','outputs','sapling_spends','sapling_outputs','sprout_joinsplits'];
 assert.deepEqual(catalogueFor(false).find(d=>d.id==='transactions').columns.split(', ').slice(-7),details);
 for(const name of ['transparent_counts','transparent_counts_query','transaction_outputs','transaction_inputs'])
  await assert.rejects(compileResearchSQL({version:3,sql:`SELECT * FROM ${name}`,limit:1},{extended:true}),undefined,name);
});
test('meaning and size limits are stated where SQL is written',()=>{
 assert.match(entry('transparent_outputs').description,/change returns to the sender, so summed value is not payment volume/);
 assert.match(entry('transparent_outputs').description,/bound by timestamp or height to at most a few days/);
 assert.match(entry('transparent_inputs').description,/unspent at the covered height/);
 assert.match(instructionsFor(true),/transparent_inputs WHERE prev_txid equals its txid/);
 assert.match(instructionsFor(true),/a subquery bound scans the whole table and times out/);
 assert.doesNotMatch(instructionsFor(false),/transparent_outputs/);
});
test('values are zatoshis; positions and transaction details are counts',async()=>{
 const units=async sql=>(await researchUnitsFor(sql)).targets.map(t=>t.unit);
 assert.deepEqual(await units('SELECT max(value) AS value,max(output_index) AS position FROM transparent_outputs WHERE height>3700000'),['zatoshi','count']);
 assert.deepEqual(await units('SELECT sum(value) AS value FROM transparent_inputs WHERE height>3700000'),['zatoshi']);
 assert.deepEqual(await units('SELECT sum(inputs) AS inputs,sum(sapling_outputs) AS outputs FROM transactions WHERE height>3700000'),['count','count']);
});
test('examples pass the research policy',async()=>{
 const examples=examplesFor(true).filter(e=>(e.datasets||[]).some(id=>ids.includes(id)));
 assert.deepEqual(examples.map(e=>e.id),['largest-transparent-outputs','spent-by']);
 for(const e of examples)assert.deepEqual([...(await compileResearchSQL({version:3,sql:e.sql,limit:100},{extended:true})).datasets].sort(),[...e.datasets].sort(),e.id);
});
