'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {compileResearchSQL,instructionsFor}=require('../../v1/lib/ask-research-sql');
const {catalogueFor,researchCatalogue,isPublished,coreGatedIds,canonicalIds}=require('../../../../lib/ask/research-catalogue');
const {coreViews}=require('../../v1/lib/ask-core-catalogue');
const {displaySQL}=require('../../../../lib/ask/sql-display');
const {sqlExamples,examplesFor}=require('../../../../lib/ask/sql-examples');
const deploy=name=>fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8');
const migration=deploy('post-quantum-v1.sql'),rollback=deploy('post-quantum-v1-rollback.sql'),grant=deploy('post-quantum-grant-v1.sql');
const source=deploy('post-quantum-source-v1.sql'),sourceRollback=deploy('post-quantum-source-v1-rollback.sql');
const poolsV3=deploy('value-pools-v3.sql'),poolsV4=deploy('value-pools-v4.sql'),poolsV4Rollback=deploy('value-pools-v4-rollback.sql');
const preview={preview:true};
const ids=['quantum_exposure_daily','post_quantum_blocks','post_quantum_sources','post_quantum_transactions'];
// Reviewed source columns per replicated table, in order.
const tables={
 quantum_exposure_daily:'day,height,exposed_zat,exposed_addresses,exposed_outputs,breakdown',
 post_quantum_flow_blocks:'height,block_hash,block_time,bonsai_txs,bonsai_bytes,bonsai_fees_zat',
 post_quantum_flow_amounts:'height,block_hash,kind,pool,amount_zat,tx_count',
 post_quantum_legacy_sources:'height,block_hash,address,amount_zat,key_was_exposed',
 post_quantum_tx_flows:'height,block_hash,txid,tx_index,flow,with_shielded',
};
const viewOf=(sql,id)=>new RegExp(`CREATE (?:OR REPLACE )?VIEW analytics_public\\.${id}_query[\\s\\S]*?;\\n`).exec(sql)[0];
// Output column names of the outermost SELECT list: the alias, or the bare column name.
function viewColumns(view){
 const list=/ AS\n (?:WITH[\s\S]*?\n )?SELECT ([\s\S]*?)\n FROM /.exec(view.replace(/^ WITH[\s\S]*?\n SELECT /m,' SELECT '))[1];
 let depth=0,part='';const parts=[];
 for(const ch of list){if(ch==='(')depth++;if(ch===')')depth--;if(ch===','&&depth===0){parts.push(part);part='';}else part+=ch;}
 parts.push(part);
 return parts.map(p=>{p=p.trim().replace(/\s+/g,' ');const alias=/\bAS\s+([a-z0-9_]+)$/i.exec(p);return alias?alias[1]:p.split('.').pop();});
}

test('post-quantum datasets stay unpublished until the host rollout is verified',async()=>{
 const {cases,pendingCases}=require('../../v1/lib/ask-research-eval-cases');
 for(const id of ids){
  assert.equal(isPublished(id),false,id);assert.equal(isPublished(id,preview),true,id);
  assert.ok(!catalogueFor(true).some(d=>d.id===id),id);
  assert.ok(catalogueFor(true,preview).some(d=>d.id===id)&&!catalogueFor(false,preview).some(d=>d.id===id),id);
  await assert.rejects(compileResearchSQL({version:3,sql:`SELECT * FROM ${id}`,limit:1},{extended:true}),/not admitted/);
  assert.deepEqual((await compileResearchSQL({version:3,sql:`SELECT * FROM ${id}`,limit:1},{extended:true,...preview})).datasets,[id]);
  assert.ok(!coreGatedIds.includes(id)&&!canonicalIds.includes(id),id);
  assert.ok(coreViews.includes(`${id}_query`),id);
 }
 // Guidance and examples wait with their datasets; only the CTE name list mentions them.
 assert.doesNotMatch(instructionsFor(true).split('CTE names must also avoid')[0],/quantum_exposure_daily|post_quantum_/);
 assert.match(instructionsFor(true,preview),/read quantum_exposure_daily \(one snapshot per UTC date from 2026-12-16\)/);
 assert.match(instructionsFor(true,preview),/never SUM its balances across dates/);
 assert.match(instructionsFor(true,preview),/from_exposed divided by from_legacy/);
 assert.ok(!examplesFor(true).some(e=>(e.datasets||[]).some(id=>ids.includes(id))));
 assert.deepEqual(pendingCases.map(c=>c.id),['post_quantum_exposed_moves_2026_12']);
 assert.ok(!cases.some(c=>(c.requires||[]).some(id=>ids.includes(id))));
 const reference=pendingCases[0].referenceSQL;
 assert.deepEqual((await compileResearchSQL({version:3,sql:reference,limit:10},{extended:true,...preview})).datasets,['post_quantum_blocks']);
});

test('catalogue columns are exactly the view columns and semantics are stated',()=>{
 for(const id of ids){
  const entry=researchCatalogue.find(d=>d.id===id);
  assert.deepEqual(viewColumns(viewOf(migration,id)),entry.columns.split(', '),id);
 }
 const describe=id=>researchCatalogue.find(d=>d.id===id).description;
 for(const re of [/from 2026-12-16/,/exchange is a minimum/,/sum to it/,/never sum them across dates/,/current date's row is the latest snapshot/])assert.match(describe('quantum_exposure_daily'),re);
 for(const re of [/from height 3684900/,/NU8/,/block rewards included/,/non-coinbase fees/,/a missing recent block is not zero/,/NULL if unknown/,/part of the transparent pool/,/can be summed over blocks/])assert.match(describe('post_quantum_blocks'),re);
 for(const re of [/sum to post_quantum_blocks\.from_legacy/,/in an earlier block/,/Join labels on address/])assert.match(describe('post_quantum_sources'),re);
 for(const re of [/into/,/within/,/Join transactions on txid/])assert.match(describe('post_quantum_transactions'),re);
});

test('units: zatoshi amounts, counts, bytes and flags',()=>{
 const quality=fs.readFileSync(path.join(__dirname,'../../v1/lib/ask-research-plan-quality.js'),'utf8');
 assert.match(quality,/post_quantum_blocks:\['bonsai_fees','from_shielded','from_legacy','from_exposed','from_mining','to_shielded','to_legacy','to_fee'\]/);
 assert.match(quality,/quantum_exposure_daily:\['exposed','exchange','mining','other_labelled','unlabelled','idle_lt_1y','idle_1_3y','idle_3_5y','idle_5y_plus'\]/);
 assert.match(quality,/post_quantum_sources:\['amount'\]/);
 assert.match(quality,/name==='bytes'\|\|name==='bonsai_bytes'\?'bytes'/);
 assert.match(quality,/key_was_exposed with_shielded'/);
 for(const name of ['addresses','outputs','exchange_addresses','bonsai_transactions'])assert.match(quality,new RegExp(`countFields=new Set\\('[^']*\\b${name}\\b`));
});

test('examples compile in preview; the raw tables stay unreachable',async()=>{
 const examples=sqlExamples.filter(e=>(e.datasets||[]).some(id=>ids.includes(id)));
 assert.deepEqual(examples.map(e=>e.id),['post-quantum-daily','quantum-exposure-latest']);
 for(const example of examples){
  const compiled=await compileResearchSQL({version:3,sql:example.sql,limit:50},{extended:true,...preview});
  assert.deepEqual(compiled.datasets,example.datasets,example.id);
  assert.equal(displaySQL(compiled.request.sql).includes('analytics_public'),false);
 }
 for(const sql of ['WITH post_quantum_blocks AS (SELECT 1) SELECT * FROM post_quantum_blocks',...Object.keys(tables).map(t=>`SELECT * FROM public.${t}`),...Object.keys(tables).filter(t=>!ids.includes(t)).map(t=>`SELECT * FROM ${t}`),'SELECT * FROM public.post_quantum_flow_state'])
  await assert.rejects(compileResearchSQL({version:3,sql,limit:1},{extended:true,...preview}),sql);
});

test('migrations are guarded, keep bookkeeping private and order destination before source',()=>{
 for(const sql of [migration,rollback,grant,source,sourceRollback,poolsV4,poolsV4Rollback]){assert.match(sql,/^\\set ON_ERROR_STOP on\n/);assert.match(sql,/COMMIT;\n$/);assert.equal(sql.match(/BEGIN;/g).length,1);}
 assert.match(migration,/current_database\(\)<>'ask_analytics' OR pg_is_in_recovery\(\)/);
 assert.match(migration,/to_regclass\('analytics_public\.utxo_daily_query'\) IS NULL/);
 assert.doesNotMatch(migration,/\bDROP\b|\bDELETE FROM\b|\bTRUNCATE\b|\bUPDATE\b|\bALTER\b/);
 assert.doesNotMatch(migration,/ask_public_reader/);
 assert.deepEqual(grant.match(/GRANT [^;]+;/g),['GRANT SELECT ON analytics_public.quantum_exposure_daily_query,analytics_public.post_quantum_blocks_query,analytics_public.post_quantum_sources_query,analytics_public.post_quantum_transactions_query TO ask_public_reader;']);
 // Destination columns are exactly the published source columns, in order.
 const created=table=>new RegExp(`CREATE TABLE public\\.${table}\\((.*?)\\);`).exec(migration)[1].replace(/,PRIMARY KEY\(.*$/,'').split(',').map(c=>c.trim().split(' ')[0]).filter(c=>c!=='PRIMARY').join(',');
 const added=/ADD TABLE ([^;]+);/.exec(source)[1];
 for(const [table,columns] of Object.entries(tables)){
  assert.equal(created(table),columns,table);
  assert.ok(added.includes(`public.${table}(${columns})`),table);
  assert.ok(source.includes(`GRANT SELECT(${columns}) ON public.${table} TO ask_core_replicator;`),table);
  assert.ok(sourceRollback.includes(`REVOKE SELECT(${columns}) ON public.${table} FROM ask_core_replicator;`),table);
  assert.ok(rollback.includes(`'public.${table}'::regclass`),table);
 }
 assert.equal(added.split('),').length,5);
 assert.doesNotMatch(source.match(/(?:GRANT|ADD TABLE)[^;]+;/g).join(''),/captured_at|exchange_zat|idle_5y_zat|post_quantum_flow_state/);
 assert.match(source,/Apply post-quantum-v1\.sql on\n-- the analytics store FIRST/);
 const admission=fs.readFileSync(path.join(__dirname,'../../scripts/ask-core-admission.js'),'utf8');
 assert.match(admission,/WHEN 'post_quantum_blocks' THEN ARRAY\['public\.post_quantum_flow_blocks','public\.post_quantum_flow_amounts','public\.post_quantum_legacy_sources'\]/);
 assert.match(admission,/WHEN 'quantum_exposure_daily' THEN ARRAY\['public\.quantum_exposure_daily'\]/);
 assert.match(admission,/'utxo_daily','quantum_exposure_daily','post_quantum_blocks','post_quantum_sources','post_quantum_transactions'\)/);
});

test('value-pools v4 only appends fdldf; its rollback restores v3 with the grant',()=>{
 const body=sql=>viewOf(sql,'value_pools_daily').replace('CREATE OR REPLACE VIEW','CREATE VIEW');
 assert.deepEqual(viewColumns(body(poolsV4)),[...viewColumns(body(poolsV3)),'fdldf']);
 assert.equal(body(poolsV4).replace(",\n  (o.pool_balances_zat->>'fdldf')::bigint AS fdldf",''),body(poolsV3));
 assert.match(poolsV4,/CREATE OR REPLACE VIEW analytics_public\.value_pools_daily_query/);
 assert.equal(body(poolsV4Rollback),body(poolsV3));
 assert.match(poolsV4Rollback,/DROP VIEW analytics_public\.value_pools_daily_query;\nSET LOCAL ROLE ask_public_view_owner;/);
 assert.match(poolsV4Rollback,/GRANT SELECT ON analytics_public\.value_pools_daily_query TO ask_public_reader;\nCOMMIT;\n$/);
 // The published catalogue gains fdldf only with the release after v4 is applied.
 assert.doesNotMatch(researchCatalogue.find(d=>d.id==='value_pools_daily').columns,/fdldf/);
});

test('post-quantum views: canonical blocks only, flow pivot, exposure split and gating',{skip:process.env.ASK_EVAL_TEST_POSTGRES!=='1',timeout:60000},async t=>{
 const {execFileSync}=require('node:child_process'),{Client}=require('pg');
 const bin=process.env.ASK_LOGICAL_PG_BIN;assert.ok(bin&&path.isAbsolute(bin));
 const command=(name,args)=>execFileSync(path.join(bin,name),args,{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe'],env:{PATH:bin+':/usr/bin:/bin',LANG:'C',LC_ALL:'C',TZ:'UTC'}});
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ask-pq-')),data=path.join(root,'data'),socket=path.join(root,'socket');
 fs.mkdirSync(socket,{mode:0o700});let started=false,client;
 t.after(async()=>{try{await client?.end();}catch{/* cluster stop below */}if(started)command('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
 command('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','--encoding=UTF8']);
 fs.appendFileSync(path.join(data,'postgresql.conf'),`\nlisten_addresses=''\nunix_socket_directories='${socket}'\nshared_buffers='16MB'\nfsync=off\n`);
 started=true;command('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-w','start']);
 client=new Client({host:socket,user:'fixture',database:'postgres'});await client.connect();
 const tableSQL=/CREATE TABLE public\.quantum_exposure_daily[\s\S]*?post_quantum_tx_flows\([^\n]*\n/.exec(migration)[0];
 const breakdown=JSON.stringify({byEntity:[{key:'exchange',zat:'60',addresses:3},{key:'mining',zat:'5',addresses:1},{key:'other',zat:'10',addresses:1},{key:'unlabelled',zat:'25',addresses:9}],
  byIdle:[{key:'lt1y',zat:'70'},{key:'1to3y',zat:'15'},{key:'3to5y',zat:'10'},{key:'5yPlus',zat:'5'}]});
 await client.query(`SET TIME ZONE 'UTC';CREATE SCHEMA analytics_public;
  CREATE TABLE public.blocks(height bigint PRIMARY KEY,hash text,timestamp bigint);
  ${tableSQL}
  CREATE TABLE analytics_public.dataset_coverage(dataset text PRIMARY KEY,ready boolean);
  CREATE TABLE analytics_public.coverage(ready boolean,covered_from bigint,covered_through bigint);`);
 await client.query('INSERT INTO analytics_public.dataset_coverage SELECT unnest($1::text[]),true',[ids]);
 await client.query(`INSERT INTO analytics_public.coverage VALUES(true,0,3685002);
  INSERT INTO public.blocks VALUES(3685000,'h0',1797465600),(3685001,'h1',1797465625),(3685002,'h2',1797465650),(3685003,'h3',1797465675);
  -- h1 canonical; x1 is a reorged copy of 3685001 the job has not cleaned up yet; 3685003 is beyond admitted coverage.
  INSERT INTO public.post_quantum_flow_blocks VALUES(3685000,'h0',1797465600,1,500,0),(3685001,'h1',1797465625,2,900,1000),(3685001,'x1',1797465626,9,9,9),(3685002,'h2',1797465650,0,0,0),(3685003,'h3',1797465675,1,1,1);
  INSERT INTO public.post_quantum_flow_amounts VALUES(3685000,'h0','fromMining','',156250000,1),
   (3685001,'h1','fromLegacy','',3000,1),(3685001,'h1','fromShielded','ironwood',700,1),(3685001,'h1','fromShielded','orchard',300,1),(3685001,'h1','toFee','',1000,2),(3685001,'x1','fromLegacy','',999999,1);
  INSERT INTO public.post_quantum_legacy_sources VALUES(3685001,'h1','t1exposed',2000,true),(3685001,'h1','t1fresh',1000,false),(3685001,'x1','t1orphan',999999,true),(3685003,'h3','t1late',5,true);
  INSERT INTO public.post_quantum_tx_flows VALUES(3685000,'h0','cb',0,'into',false),(3685001,'h1','tx1',1,'into',true),(3685001,'h1','tx2',2,'within',false),(3685001,'x1','txo',1,'into',false);
  INSERT INTO public.quantum_exposure_daily VALUES('2026-12-16',3682319,100,14,2,'${breakdown}'),('2026-12-17',3685004,1,1,0,'${breakdown}');`);
 for(const id of ids)await client.query(viewOf(migration,id));
 const q=async sql=>(await client.query(sql)).rows;
 assert.deepEqual(await q('SELECT height::int,timestamp::text,bonsai_transactions::int,bonsai_fees::text,from_shielded::text,from_legacy::text,from_exposed::text,from_mining::text,to_fee::text FROM analytics_public.post_quantum_blocks_query ORDER BY height'),[
  {height:3685000,timestamp:'1797465600',bonsai_transactions:1,bonsai_fees:'0',from_shielded:'0',from_legacy:'0',from_exposed:'0',from_mining:'156250000',to_fee:'0'},
  {height:3685001,timestamp:'1797465625',bonsai_transactions:2,bonsai_fees:'1000',from_shielded:'1000',from_legacy:'3000',from_exposed:'2000',from_mining:'0',to_fee:'1000'},
  {height:3685002,timestamp:'1797465650',bonsai_transactions:0,bonsai_fees:'0',from_shielded:'0',from_legacy:'0',from_exposed:'0',from_mining:'0',to_fee:'0'}]);
 assert.deepEqual(await q('SELECT height::int,timestamp::text,address,amount::text,key_was_exposed FROM analytics_public.post_quantum_sources_query ORDER BY address'),[
  {height:3685001,timestamp:'1797465625',address:'t1exposed',amount:'2000',key_was_exposed:true},
  {height:3685001,timestamp:'1797465625',address:'t1fresh',amount:'1000',key_was_exposed:false}]);
 assert.deepEqual(await q('SELECT txid,height::int,tx_index,flow,with_shielded FROM analytics_public.post_quantum_transactions_query ORDER BY txid'),[
  {txid:'cb',height:3685000,tx_index:0,flow:'into',with_shielded:false},{txid:'tx1',height:3685001,tx_index:1,flow:'into',with_shielded:true},{txid:'tx2',height:3685001,tx_index:2,flow:'within',with_shielded:false}]);
 // An amount the job has not filled in makes from_exposed unknown, not smaller.
 await client.query("UPDATE public.post_quantum_legacy_sources SET amount_zat=NULL WHERE address='t1fresh'");
 assert.equal((await q('SELECT from_exposed FROM analytics_public.post_quantum_blocks_query WHERE height=3685001'))[0].from_exposed,null);
 // Only the snapshot within admitted coverage appears; the jsonb split sums to exposed.
 assert.deepEqual(await q('SELECT date::text,height,exposed::text,addresses::int,outputs::int,exchange::text,exchange_addresses::int,mining::text,other_labelled::text,unlabelled::text,idle_lt_1y::text,idle_1_3y::text,idle_3_5y::text,idle_5y_plus::text FROM analytics_public.quantum_exposure_daily_query'),[
  {date:'2026-12-16',height:3682319,exposed:'100',addresses:14,outputs:2,exchange:'60',exchange_addresses:3,mining:'5',other_labelled:'10',unlabelled:'25',idle_lt_1y:'70',idle_1_3y:'15',idle_3_5y:'10',idle_5y_plus:'5'}]);
 for(const id of ids){
  await client.query('UPDATE analytics_public.dataset_coverage SET ready=false WHERE dataset=$1',[id]);
  assert.equal((await q(`SELECT count(*)::int AS n FROM analytics_public.${id}_query`))[0].n,0,id);
 }
 // value-pools v4: fdldf from the node's pool balances, NULL where the node did not report it.
 await client.query(`CREATE TABLE public.node_accounting_observations(hash text,height bigint,chain text,nsm_balance_zat bigint,circulating_supply_zat bigint,pool_balances_zat jsonb);
  INSERT INTO analytics_public.dataset_coverage VALUES('value_pools_daily',true);
  INSERT INTO public.blocks VALUES(3600000,'old',1790000000),(3684000,'nu8day',1797400000);
  INSERT INTO public.node_accounting_observations VALUES('old',3600000,'main',0,10,'{"transparent":"10"}'),('nu8day',3684000,'main',0,30,'{"transparent":"20","fdldf":"10"}')`);
 await client.query(viewOf(poolsV4,'value_pools_daily').replace('CREATE OR REPLACE VIEW','CREATE VIEW'));
 assert.deepEqual(await q('SELECT date::text,height::int,transparent::text,chain_supply::text,fdldf::text FROM analytics_public.value_pools_daily_query ORDER BY date'),[
  {date:'2026-09-21',height:3600000,transparent:'10',chain_supply:'10',fdldf:null},
  {date:'2026-12-16',height:3684000,transparent:'20',chain_supply:'30',fdldf:'10'}]);
});
