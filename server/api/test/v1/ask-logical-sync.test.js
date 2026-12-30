'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const subscriberSQL=fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics/subscriber-core-v1.sql'),'utf8');
const fixtureHash=tag=>createHash('sha256').update(tag).digest('hex');
const {execFileSync}=require('node:child_process');
const {TABLES,publicationDDL,buildPreflightSQL,assessPreflight,buildPublicationPlan}=require('../../scripts/profile-ask-logical-sync');

function ready() {
 return {kind:'logical_sync_preflight',database:'zcash_explorer_mainnet',standby:false,version:'16.15',
  settings:{wal_level:{value:'logical'},max_slot_wal_keep_size:{value:'64'},max_replication_slots:{value:'8'},max_wal_senders:{value:'8'}},
  slots:{total:0},connected_wal_senders:0,
  core_keys:TABLES.map(t=>({relation:t.name,present:true,identity_valid:true,replica_identity:'d',identity_columns:t.key,missing_columns:[],columns:t.types}))};
}
test('operator preflight/plan stays fixed and activation remains separate from configuration readiness',()=>{
 assert.equal(assessPreflight(ready()).configuration_ready,true);
 assert.equal(assessPreflight(ready()).activation_authorized,false);
 const cases=[
  [r=>{r.settings.wal_level.value='replica';},'logical_wal_requires_planned_restart'],
  [r=>{r.settings.max_slot_wal_keep_size.value='-1';},'finite_positive_slot_wal_budget_required'],
  [r=>{r.settings.max_slot_wal_keep_size.value='0';},'finite_positive_slot_wal_budget_required'],
  [r=>{r.slots.total=7;},'snapshot_slot_headroom_required'],
  [r=>{r.connected_wal_senders=7;},'snapshot_sender_headroom_required'],
  [r=>{r.standby=true;},'verified_mainnet_primary_required'],
  [r=>{r.database='other';},'verified_mainnet_primary_required'],
  [r=>{r.version='14.18';},'reviewed_pg16_required'],
  [r=>{r.settings.wal_level.pending_restart=true;},'pending_settings_require_review'],
  [r=>{r.core_keys[2].identity_columns=['txid','flow_type'];},'reviewed_identity_and_columns_required:shielded_flows'],
  [r=>{r.core_keys[0].missing_columns=['previous_block_hash'];},'reviewed_identity_and_columns_required:blocks'],
  [r=>{r.core_keys[1].columns.fee='text';},'reviewed_types_required:transactions'],
 ];
 for(const [mutate,reason] of cases) {const r=structuredClone(ready());mutate(r);assert.ok(assessPreflight(r).blockers.includes(reason));}
 const sql=buildPreflightSQL();assert.match(sql,/BEGIN READ ONLY/);assert.match(sql,/ROLLBACK;/);
 assert.doesNotMatch(sql,/CREATE |ALTER |INSERT |UPDATE |DELETE |pg_create_logical_replication_slot/);
 const plan=buildPublicationPlan();assert.match(plan,/CREATE PUBLICATION/);assert.doesNotMatch(plan,/FOR ALL TABLES|CREATE SUBSCRIPTION|PASSWORD|ALTER SYSTEM|SELECT \*/);
 assert.deepEqual(TABLES.find(t=>t.name==='shielded_flows').key,['id']);
 assert.ok(Object.isFrozen(TABLES[0].columns));
});

const enabled=process.env.ASK_LOGICAL_TEST_POSTGRES==='1';
test('isolated PG16: filtered initial copy, atomic CDC, pause/resume, restart and restricted reader', {skip:!enabled},async t=>{
 const {Pool}=require('pg');
 const bin=process.env.ASK_LOGICAL_PG_BIN;
 if(!bin || !path.isAbsolute(bin)) throw new Error('Explicit absolute PG16 fixture binary directory required');
 const command=(name,args)=>execFileSync(path.join(bin,name),args,{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});
 assert.match(command('postgres',['--version']),/^postgres \(PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ask-logical-fixture-'));
 fs.chmodSync(root,0o700);
 const clusters=['source','target'].map(name=>({name,data:path.join(root,name),socket:path.join(root,`${name}-socket`),active:false}));
 const pools=[];let source,target,reader;
 const start=c=>{command('pg_ctl',['-D',c.data,'-l',path.join(root,`${c.name}.log`),'-w','start']);c.active=true;};
 const stop=c=>{command('pg_ctl',['-D',c.data,'-m','fast','-w','stop']);c.active=false;};
 const close=async pool=>{if(pool && pools.includes(pool)) {pools.splice(pools.indexOf(pool),1);await pool.end();}};
 const pool=(cluster,user='ask_fixture_admin')=>{const p=new Pool({host:cluster.socket,port:5432,user,database:cluster.name==='target'?'ask_analytics':'ask_logical_fixture',max:2,ssl:false});pools.push(p);return p;};
 t.after(async()=>{
  for(const p of [...pools]) await close(p);
  try {for(const c of clusters.reverse()) if(c.active) stop(c);}
  finally {if(clusters.every(c=>!c.active)) fs.rmSync(root,{recursive:true,force:true});}
 });
 for(const c of clusters) {
  fs.mkdirSync(c.socket,{mode:0o700});
  command('initdb',['-D',c.data,'-U','ask_fixture_admin','-A','trust','--no-locale','--encoding=UTF8']);
  fs.appendFileSync(path.join(c.data,'postgresql.conf'),`\nlisten_addresses=''\nunix_socket_directories='${c.socket.replaceAll("'","''")}'\nwal_level=logical\nmax_replication_slots=8\nmax_wal_senders=8\nmax_logical_replication_workers=4\nmax_worker_processes=8\nmax_slot_wal_keep_size='64MB'\nshared_buffers='32MB'\nlog_min_messages=warning\n`);
  start(c);
  const admin=new Pool({host:c.socket,port:5432,user:'ask_fixture_admin',database:'postgres',max:1,ssl:false});
  try {
   if(c.name==='target') {
    await admin.query('CREATE ROLE analytics_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
    await admin.query('CREATE DATABASE ask_analytics OWNER analytics_owner');
   } else await admin.query('CREATE DATABASE ask_logical_fixture');
  }finally {await admin.end();}
 }
 source=pool(clusters[0]);target=pool(clusters[1]);
 for(const table of TABLES) {
  const columns=table.columns.map(k=>`${k} ${table.types[k]}`);
  await source.query(`CREATE TABLE public.${table.name}(${columns.join(',')},private_marker text,PRIMARY KEY(${table.key.join(',')}))`);

 }
 await source.query(`CREATE TABLE public.private_fixture(secret text);INSERT INTO public.private_fixture VALUES('secret-fixture');
  CREATE ROLE ask_fixture_replicator LOGIN REPLICATION NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 4;`);
 for(const table of TABLES) await source.query(`GRANT SELECT(${table.columns.join(',')}) ON public.${table.name} TO ask_fixture_replicator`);
 await source.query(publicationDDL());
 await t.test('fresh migration rejects inherited owner authority without creating objects',async()=>{
  await target.query('CREATE ROLE ask_fixture_extra NOLOGIN;GRANT ask_fixture_extra TO analytics_owner');
  await assert.rejects(target.query(subscriberSQL),/must not inherit other roles/);
  await target.query('ROLLBACK');
  assert.equal((await target.query("SELECT count(*) FROM pg_roles WHERE rolname IN ('ask_public_reader','ask_public_view_owner')")).rows[0].count,'0');
  await target.query('REVOKE ask_fixture_extra FROM analytics_owner;DROP ROLE ask_fixture_extra');
 });
 await target.query(subscriberSQL);
 // Production migration leaves the reader dormant. Only this private trust
 // fixture activates it; no real credential/HBA or deployed worker is involved.
 assert.equal((await target.query("SELECT rolcanlogin FROM pg_roles WHERE rolname='ask_public_reader'")).rows[0].rolcanlogin,false);
 await target.query('ALTER ROLE ask_public_reader LOGIN');
 const sourceSystem=(await source.query('SELECT system_identifier::text FROM pg_control_system()')).rows[0].system_identifier;
 const markReady=async()=>{
  const tip=(await target.query('SELECT height::text,hash FROM public.blocks ORDER BY height DESC LIMIT 1')).rows[0];
  const progress=(await target.query('SELECT remote_lsn::text FROM pg_replication_origin_status LIMIT 1')).rows[0];
  // Trusted fixture admin publishes synthetic coverage after waiting for native
  // apply. This is NOT the production reconciliation/admission service.
  await target.query(`UPDATE analytics_meta.sync_state SET state='ready',source_id='00000000-0000-4000-8000-000000000001',
   source_system_identifier=$1,applied_lsn=$2,covered_from=1,covered_through=$3,tip_hash=$4,verified_at=clock_timestamp()`,
   [sourceSystem,progress?.remote_lsn||'0/0',tip.height,tip.hash]);
 };
 const insertBlock=async(c,height,tag)=>{
  const hash=fixtureHash(tag);
  const columns=TABLES[0].columns;
  await c.query(`INSERT INTO blocks(${columns.join(',')},private_marker) VALUES($1,$2,$3,$4,2,100,7,'fixture-miner','excluded-secret')`,[height,hash,fixtureHash(height===1?'parent':'b1'),1700000000+height]);
  for(const coinbase of [true,false]) {
   const txid=`${tag}-${coinbase?'coinbase':'tx'}`;
   const values={txid,block_height:height,block_hash:hash,block_time:String(1700000000+height),is_coinbase:coinbase,fee:coinbase?'0':'7',size:'50',has_sapling:false,has_orchard:!coinbase,has_ironwood:false,has_sprout:false,value_balance_orchard:null,value_balance_ironwood:null};
   const fields=TABLES[1].columns;
   await c.query(`INSERT INTO transactions(${fields.join(',')},private_marker) VALUES(${fields.map((_,i)=>`$${i+1}`).join(',')},'excluded-secret')`,fields.map(k=>values[k]));
  }
  await c.query("INSERT INTO shielded_flows VALUES($1,$2,$3,$4,'shield','orchard',9007199254740993,'excluded-secret')",[height*10,`${tag}-tx`,height,1700000000+height]);
 };
 await insertBlock(source,1,'b1');
 await source.query("INSERT INTO shielded_flows VALUES(11,'b1-tx',1,1700000001,'deshield','orchard',100,'excluded-secret')");
 const conn=`host=${clusters[0].socket} port=5432 dbname=ask_logical_fixture user=ask_fixture_replicator application_name=ask_fixture`;
 await target.query(`CREATE SUBSCRIPTION ask_public_core_v1 CONNECTION '${conn.replaceAll("'","''")}' PUBLICATION ask_public_core_v1 WITH(copy_data=true,streaming=off,disable_on_error=true)`);
 reader=pool(clusters[1],'ask_public_reader');
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const wait=async(fn)=>{const until=Date.now()+10000;while(Date.now()<until) {if(await fn()) return;await sleep(40);}throw new Error('Fixture replication deadline exceeded');};
 const counts=async()=>(await reader.query(`SELECT (SELECT count(*) FROM analytics_public.blocks)::text AS blocks,
  (SELECT count(*) FROM analytics_public.transactions)::text AS transactions,
  (SELECT count(*) FROM analytics_public.flows)::text AS flows`)).rows[0];
 await t.test('column-filtered snapshot synchronizes all tables and retains exact amounts',async()=>{
  await wait(async()=>Number((await target.query("SELECT count(*) FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].count)===3);
  assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,false);
  assert.deepEqual(await counts(),{blocks:'0',transactions:'0',flows:'0'});
  await markReady();
  await wait(async()=>(await counts()).flows==='2');
  assert.deepEqual(await counts(),{blocks:'1',transactions:'2',flows:'2'});
  assert.equal((await reader.query("SELECT amount_zat::text FROM analytics_public.flows WHERE flow_type='shield'")).rows[0].amount_zat,'9007199254740993');
  const attrs=(await target.query("SELECT count(*) FROM pg_attribute WHERE attname='private_marker' AND attrelid IN ('public.blocks'::regclass,'public.transactions'::regclass,'public.shielded_flows'::regclass)")).rows[0];assert.equal(attrs.count,'0');
 });
 await t.test('source transaction publishes block, transactions and flows atomically',async()=>{
  const client=await source.connect();
  try {await client.query('BEGIN');await insertBlock(client,2,'b2');await sleep(100);assert.deepEqual(await counts(),{blocks:'1',transactions:'2',flows:'2'});await client.query('COMMIT');}
  finally {await client.query('ROLLBACK');client.release();}
  await wait(async()=>(await target.query('SELECT count(*) FROM public.blocks')).rows[0].count==='2');
  await markReady();
  await wait(async()=>(await counts()).blocks==='2');
  assert.deepEqual(await counts(),{blocks:'2',transactions:'4',flows:'3'});
 });
 await t.test('disabled consumer catches historical updates/deletes and reorg rollback on resume',async()=>{
  await target.query('ALTER SUBSCRIPTION ask_public_core_v1 DISABLE');
  await wait(async()=>Number((await target.query('SELECT count(*) FROM pg_stat_subscription WHERE pid IS NOT NULL')).rows[0].count)===0);
  await source.query(`BEGIN;UPDATE transactions SET fee=42 WHERE txid='b1-tx';UPDATE shielded_flows SET amount_zat=123 WHERE id=10;
    DELETE FROM shielded_flows WHERE id=11 OR block_height=2;DELETE FROM transactions WHERE block_height=2;DELETE FROM blocks WHERE height=2;COMMIT`);
  assert.deepEqual(await counts(),{blocks:'2',transactions:'4',flows:'3'});
  assert.equal((await reader.query("SELECT fee::text FROM analytics_public.transactions WHERE txid='b1-tx'")).rows[0].fee,'7');
  await target.query('ALTER SUBSCRIPTION ask_public_core_v1 ENABLE');
  await wait(async()=>(await target.query('SELECT count(*) FROM public.blocks')).rows[0].count==='1');
  assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,false);
  await markReady();
  await wait(async()=>(await counts()).blocks==='1');
  assert.deepEqual(await counts(),{blocks:'1',transactions:'2',flows:'1'});
  assert.equal((await reader.query("SELECT fee::text FROM analytics_public.transactions WHERE txid='b1-tx'")).rows[0].fee,'42');
  assert.equal((await reader.query('SELECT amount_zat::text FROM analytics_public.flows')).rows[0].amount_zat,'123');
 });
 await t.test('subscriber process restart resumes durable native checkpoint',async()=>{
  await close(reader);await close(target);stop(clusters[1]);
  await source.query('BEGIN');await insertBlock(source,2,'replacement-b2');await source.query('COMMIT');
  start(clusters[1]);target=pool(clusters[1]);reader=pool(clusters[1],'ask_public_reader');
  await wait(async()=>(await target.query('SELECT count(*) FROM public.blocks')).rows[0].count==='2');
  await markReady();
  await wait(async()=>(await counts()).blocks==='2');
  assert.deepEqual(await counts(),{blocks:'2',transactions:'4',flows:'2'});
  assert.equal((await reader.query('SELECT hash FROM analytics_public.blocks WHERE height=2')).rows[0].hash,fixtureHash('replacement-b2'));
 });
 await t.test('truncate changes are carried; WAL budget is finite and identity unchanged',async()=>{
  await source.query('TRUNCATE shielded_flows');await wait(async()=>(await counts()).flows==='0');
  const report=(await source.query("SELECT current_setting('max_slot_wal_keep_size') AS budget,(SELECT count(*) FROM pg_replication_slots WHERE slot_type='logical')::text AS slots")).rows[0];
  assert.equal(report.budget,'64MB');assert.equal(report.slots,'1');
  const flowPK=(await source.query("SELECT attname FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) key(attnum) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=key.attnum WHERE i.indrelid='shielded_flows'::regclass AND i.indisprimary")).rows.map(r=>r.attname);assert.deepEqual(flowPK,['id']);
 });
 await t.test('replication credentials/private columns are inaccessible to query reader',async()=>{
  const attacker=await reader.connect();
  try {
   await attacker.query('SET default_transaction_read_only=off');
   assert.equal((await attacker.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only,'off');
   for(const attack of ['SELECT * FROM public.transactions','DELETE FROM public.blocks','SELECT * FROM analytics_meta.sync_state',"UPDATE analytics_meta.sync_state SET state='ready'",'SELECT id FROM public.shielded_flows','SET ROLE analytics_owner','SET ROLE ask_public_view_owner','DROP VIEW analytics_public.blocks','CREATE TABLE public.attack(x int)','CREATE ROLE attack','SELECT subconninfo FROM pg_subscription','DELETE FROM analytics_public.blocks','CREATE TEMP TABLE attack(x int)',
    "SELECT pg_read_file('/etc/passwd')",'SET ROLE ask_fixture_admin','ALTER SUBSCRIPTION ask_public_core_v1 DISABLE',
    "COPY (SELECT height FROM analytics_public.blocks) TO PROGRAM 'id'",
    "COPY (SELECT height FROM analytics_public.blocks) TO '/tmp/ask-forbidden-output'"]) await assert.rejects(attacker.query(attack),/permission|must be|not permitted|cannot delete from view/i,attack);
   assert.equal((await attacker.query("SELECT has_table_privilege(current_user,'analytics_public.coverage','UPDATE') AS allowed")).rows[0].allowed,false);
  } finally {attacker.release();}
  const replicator=pool(clusters[0],'ask_fixture_replicator');
  await assert.rejects(replicator.query('SELECT private_marker FROM public.blocks'),/permission denied/);
  await assert.rejects(replicator.query('SELECT secret FROM public.private_fixture'),/permission denied/);
  await close(replicator);
 });
 await t.test('destination migration matches types, rejects reruns and excludes noncanonical/uncovered rows',async()=>{
  for(const table of TABLES) {
   const actual=(await target.query(`SELECT a.attname,format_type(a.atttypid,a.atttypmod) AS type FROM pg_attribute a
    WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,[`public.${table.name}`])).rows;
   assert.deepEqual(actual.map(a=>a.attname),table.columns);
   assert.deepEqual(Object.fromEntries(actual.map(a=>[a.attname,a.type])),table.types);
  }
  await assert.rejects(target.query(subscriberSQL),/empty and reserved/);await target.query('ROLLBACK');
  await assert.rejects(source.query(subscriberSQL),/Expected dedicated/);await source.query('ROLLBACK');
  await target.query(`INSERT INTO public.transactions(txid,block_height,block_hash,block_time) VALUES
   ('orphan',1,'wrong-hash',1700000001),('wrong-time',1,$1,0)`,[fixtureHash('b1')]);
  await target.query('INSERT INTO public.blocks(height,hash,timestamp) VALUES(3,$1,1700000003)',[fixtureHash('b3')]);
  assert.deepEqual(await counts(),{blocks:'2',transactions:'4',flows:'0'});
  await target.query("DELETE FROM public.transactions WHERE txid IN ('orphan','wrong-time');DELETE FROM public.blocks WHERE height=3");
 });
 await t.test('unready, stale, future-dated or quarantined evidence hides all data and cannot be forged by reader',async()=>{
  for(const state of ['copying','reconciling','quarantined']) {
   await target.query('UPDATE analytics_meta.sync_state SET state=$1',[state]);
   assert.deepEqual(await counts(),{blocks:'0',transactions:'0',flows:'0'});
  }
  await markReady();
  for(const offset of ["-interval '121 seconds'","+interval '1 hour'"]) {
   await target.query(`UPDATE analytics_meta.sync_state SET verified_at=clock_timestamp()${offset}`);
   assert.deepEqual(await counts(),{blocks:'0',transactions:'0',flows:'0'});
   assert.equal((await reader.query('SELECT state FROM analytics_public.coverage')).rows[0].state,'stale');
  }
  await markReady();
  await target.query("UPDATE analytics_meta.sync_state SET tip_hash=repeat('f',64)");
  assert.deepEqual(await counts(),{blocks:'0',transactions:'0',flows:'0'});
  await markReady();assert.deepEqual(await counts(),{blocks:'2',transactions:'4',flows:'0'});
  await assert.rejects(reader.query('UPDATE analytics_public.coverage SET ready=true'),/permission|cannot update view|not automatically/i);
  await assert.rejects(reader.query('SELECT source_system_identifier,applied_lsn FROM analytics_public.coverage'),/does not exist/);
  const ownerProbe=await target.connect();
  try {
   await ownerProbe.query('SET ROLE ask_public_view_owner');
   await assert.rejects(ownerProbe.query('SELECT id FROM public.shielded_flows'),/permission/);
   await assert.rejects(ownerProbe.query('SELECT source_system_identifier FROM analytics_meta.sync_state'),/permission/);
  } finally {await ownerProbe.query('RESET ROLE');ownerProbe.release();}
 });
 await t.test('dedicated admission tracks actual native changes, rejects stale signals and quarantines broken history',async admission=>{
  const {refreshAdmission}=require('../../scripts/ask-core-admission');
  const {CORE_GUARD,checkCoreGuard,createAnalytics}=require('../../v1/lib/ask-analytics');
  const {compileCorePlan}=require('../../v1/lib/ask-core-catalogue');
  await target.query(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics/admission-v1.sql'),'utf8'));
  await source.query('BEGIN');await insertBlock(source,0,'parent');await source.query('COMMIT');
  await source.query(`CREATE SCHEMA analytics_feed_meta; CREATE TABLE analytics_feed_meta.signal(singleton boolean PRIMARY KEY,generation uuid NOT NULL,system_identifier text NOT NULL,timeline integer NOT NULL,sampled_at timestamptz NOT NULL,tip_height bigint NOT NULL,tip_hash text NOT NULL,before_lsn pg_lsn NOT NULL); GRANT USAGE ON SCHEMA analytics_feed_meta TO ask_fixture_replicator; GRANT SELECT ON analytics_feed_meta.signal TO ask_fixture_replicator; ALTER PUBLICATION ask_public_core_v1 ADD TABLE analytics_feed_meta.signal`);
  const signal=async()=>source.query(`INSERT INTO analytics_feed_meta.signal SELECT true,'00000000-0000-4000-8000-000000000001',$1,2,clock_timestamp(),height,hash,pg_current_wal_lsn() FROM blocks ORDER BY height DESC LIMIT 1 ON CONFLICT(singleton) DO UPDATE SET sampled_at=EXCLUDED.sampled_at,tip_height=EXCLUDED.tip_height,tip_hash=EXCLUDED.tip_hash,before_lsn=EXCLUDED.before_lsn`,[sourceSystem]);
  await signal();await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION');
  await wait(async()=>(await target.query("SELECT count(*) FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].count==='4');
  const result=await refreshAdmission(target);assert.equal(result.state,'verified');
  checkCoreGuard((await reader.query(CORE_GUARD)).rows[0]);
  assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,true);
  for(const sql of ['SELECT * FROM analytics_feed_meta.signal','SELECT * FROM analytics_meta.dirty_heights','SELECT analytics_meta.is_admitted()','SELECT analytics_meta.track_change()'])await assert.rejects(reader.query(sql),/permission|trigger/i);
  const plan={version:2,dataset:'transactions',start:'2023-11-14',end:'2023-11-14',bucket:'none',dimensions:[],filters:[],measures:[{field:'records',operation:'count',filters:[]}],calculations:[],order:{column:0,direction:'desc'},limit:5};
  const compiled=compileCorePlan(plan);assert.equal((await reader.query(compiled.text,compiled.values)).rows[0].m0,'3.000000');
  const research=await require('../../v1/lib/ask-research-sql').compileResearchSQL({version:3,limit:5,sql:'WITH totals AS(SELECT height,sum(fees)::numeric AS fees FROM transactions GROUP BY height) SELECT totals.height,totals.fees,9007199254740993::numeric AS exact,rank() OVER(ORDER BY totals.fees DESC) AS ranking FROM totals JOIN blocks b ON b.height=totals.height ORDER BY totals.height'});
  const researchClient=await reader.connect();try{await researchClient.query('BEGIN READ ONLY');await researchClient.query("SET LOCAL search_path=pg_catalog;SET LOCAL timezone='UTC'");const raw=await researchClient.query({text:research.text,values:research.values,rowMode:'array',types:{getTypeParser:()=>v=>v}});const result=require('../../v1/lib/ask-research-sql').researchEvidence(research,raw.rows,raw.fields,{indexed_through:'2026-10-06T00:00:00Z'},'2026-10-06T00:00:01Z');assert.deepEqual(result.rows,[['0','7','9007199254740993','2'],['1','42','9007199254740993','1'],['2','7','9007199254740993','2']]);}finally{await researchClient.query('ROLLBACK');researchClient.release();}
  const executeResearch=async sql=>{
   const compiled=await require('../../v1/lib/ask-research-sql').compileResearchSQL({version:3,limit:10,sql});
   const client=await reader.connect();
   try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL search_path=pg_catalog;SET LOCAL timezone='UTC'");
    return (await client.query({text:compiled.text,values:compiled.values,rowMode:'array',types:{getTypeParser:()=>v=>v}})).rows;
   } finally {await client.query('ROLLBACK');client.release();}
  };
  await admission.test('three-table research preserves exact net flows and prevents fee multiplication',async()=>{
   // Fixture source only: two flow rows for one transaction expose join fanout.
   await source.query(`INSERT INTO shielded_flows VALUES
    (10,'b1-tx',1,1700000001,'shield','orchard',9007199254740993,'excluded-secret'),
    (11,'b1-tx',1,1700000001,'deshield','sapling',100,'excluded-secret'),
    (20,'replacement-b2-tx',2,1700000002,'shield','ironwood',5,'excluded-secret')`);
   await wait(async()=>(await target.query('SELECT count(*) FROM public.shielded_flows')).rows[0].count==='4');
   await signal();
   await wait(async()=>(await target.query("SELECT sampled_at FROM analytics_feed_meta.signal")).rows[0].sampled_at.getTime()===
    (await source.query("SELECT sampled_at FROM analytics_feed_meta.signal")).rows[0].sampled_at.getTime());
   assert.equal((await refreshAdmission(target)).state,'verified');
   const rows=await executeResearch(`WITH flow_totals AS (
    SELECT txid,count(*) AS flow_records,
     sum(CASE WHEN direction='shield' THEN amount ELSE 0 END)::numeric AS shielding,
     sum(CASE WHEN direction='deshield' THEN amount ELSE 0 END)::numeric AS deshielding
    FROM flows WHERE height>=1 GROUP BY txid
   ), per_block AS (
    SELECT b.height,sum(t.fees)::numeric AS fees,sum(f.shielding) AS shielding,
     sum(f.deshielding) AS deshielding,sum(f.flow_records) AS flow_records
    FROM blocks b JOIN transactions t ON t.height=b.height
    JOIN flow_totals f ON f.txid=t.txid WHERE b.height>=1 GROUP BY b.height
   ) SELECT height,fees,shielding,deshielding,shielding-deshielding AS net,
    flow_records,dense_rank() OVER(ORDER BY shielding-deshielding DESC) AS ranking
    FROM per_block ORDER BY height`);
   assert.deepEqual(rows,[['1','42','9007199254740993','100','9007199254740893','2','1'],['2','7','5','0','5','1','2']]);
   assert.equal(rows.reduce((sum,row)=>sum+BigInt(row[1]),0n),49n);
  });
  await admission.test('rolling averages, lag, filtered aggregates and nested queries execute on native PG16',async()=>{
   const rows=await executeResearch(`WITH fees_by_height AS (
    SELECT height,sum(fees)::numeric AS fees,count(*) FILTER(WHERE shielded) AS shielded_transactions
    FROM transactions GROUP BY height
   ) SELECT height,fees,shielded_transactions,
    round(avg(fees) OVER(ORDER BY height ROWS BETWEEN 1 PRECEDING AND CURRENT ROW),2) AS rolling_average,
    lag(fees) OVER(ORDER BY height) AS previous_fees
    FROM fees_by_height WHERE height<=(SELECT max(height) FROM blocks) ORDER BY height`);
   assert.deepEqual(rows,[['0','7','1','7.00',null],['1','42','1','24.50','7'],['2','7','1','24.50','42']]);
  });
  await admission.test('protocol cancellation stops a CPU-bound read before its thirty-second timeout',async()=>{
   const {Client}=require('pg');
   const client=await reader.connect();
   try{
    await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
    const compiled=await require('../../v1/lib/ask-research-sql').compileResearchSQL({version:3,sql:'SELECT count(*) FROM '+Array.from({length:14},(_,i)=>'blocks b'+i).join(' CROSS JOIN '),limit:1});
    const started=Date.now();
    const pending=client.query({text:compiled.text,values:compiled.values});
    // Attach the rejection observer before sending cancellation.
    const cancelled=assert.rejects(pending,e=>e.code==='57014');
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(client.activeQuery);
    const cancel=new Client({host:clusters.find(c=>c.name==='target').socket,port:5432,user:'ask_public_reader',database:'ask_analytics',ssl:false});
    cancel.on('error',()=>{});cancel.cancel(client,client.activeQuery);
    await cancelled;assert.ok(Date.now()-started<3000);
    await client.query('ROLLBACK');assert.equal((await client.query('SELECT count(*) FROM analytics_public.blocks')).rows[0].count,'3');
   }finally{await client.query('ROLLBACK');client.release();}
  });
  await admission.test('PostgreSQL cancels overlong work independently of SQL validation',async()=>{
   const client=await reader.connect();
   try {
    // Deliberately bypass parser only in disposable fixture to test the DB layer.
    await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout='50ms'");
    await assert.rejects(client.query('SELECT pg_sleep(1)'),e=>e.code==='57014');
    await client.query('ROLLBACK');
    // A policy-valid SELECT can still consume work despite its output limit.
    const costly=await require('../../v1/lib/ask-research-sql').compileResearchSQL({version:3,limit:1,
     sql:'SELECT count(*) FROM '+Array.from({length:14},(_,i)=>`blocks b${i}`).join(' CROSS JOIN ')});
    await client.query('BEGIN READ ONLY');await client.query("SET LOCAL statement_timeout='50ms'");
    await assert.rejects(client.query(costly.text,costly.values),e=>e.code==='57014');
   } finally {await client.query('ROLLBACK');client.release();}
   assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,true);
  });
  // Real source update, real logical apply, and replica-enabled dirty tracking.
  await source.query("UPDATE transactions SET fee=43 WHERE txid='b1-tx'");
  await wait(async()=>(await target.query("SELECT fee::text FROM public.transactions WHERE txid='b1-tx'")).rows[0].fee==='43');
  assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,false);
  const analytics=createAnalytics({ASK_ANALYTICS_ENABLED:'true',ASK_ANALYTICS_DATABASE_URL:'peer-only',ASK_ANALYTICS_SOCKET:'/run/ask-public-db',ASK_ANALYTICS_STORE:'logical_public_core',ASK_ANALYTICS_DAILY_QUERY_LIMIT:'20'},{pool:reader});
  const redis={isReady:true,eval:async()=>1,zRem:async()=>1};
  await assert.rejects(analytics.execute(plan,{redis}),e=>e.askKind==='source');
  const probe=()=>analytics.probe({redis,signal:AbortSignal.timeout(5000)});
  await assert.rejects(probe(),e=>e.askKind==='source');
  assert.equal((await refreshAdmission(target)).state,'verified');
  assert.equal(await probe(),true);
  const evidence=await analytics.execute(plan,{redis});assert.equal(evidence.result.rows[0].m0.value,'3.000000');
  await source.query("UPDATE analytics_feed_meta.signal SET sampled_at=clock_timestamp()-interval '121 seconds'");
  await wait(async()=>(await target.query("SELECT sampled_at<clock_timestamp()-interval '120 seconds' AS stale FROM analytics_feed_meta.signal")).rows[0].stale);
  assert.equal((await reader.query('SELECT ready FROM analytics_public.coverage')).rows[0].ready,false);
  assert.equal((await refreshAdmission(target)).state,'stale');
  await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
  assert.equal((await refreshAdmission(target)).state,'verified');
  // 2026-11-01: the Sprout repair backfilled historical pool='sprout' flows and
  // admission quarantined them as unknown pools. A Sprout flow is valid history.
  await source.query("INSERT INTO shielded_flows VALUES(12,'replacement-b2-tx',2,1700000002,'deshield','sprout',50,'excluded-secret')");
  await wait(async()=>(await target.query("SELECT count(*)::int AS n FROM public.shielded_flows WHERE pool='sprout'")).rows[0].n===1);
  await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
  assert.equal((await refreshAdmission(target)).state,'verified');
  await source.query('DELETE FROM shielded_flows WHERE id=12');
  await wait(async()=>(await target.query("SELECT count(*)::int AS n FROM public.shielded_flows WHERE pool='sprout'")).rows[0].n===0);
  await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
  assert.equal((await refreshAdmission(target)).state,'verified');
  await admission.test('extended catalogue copies public columns, gates readiness, derives summaries and denies writes',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,'');
   const migration=strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics/catalogue-destination-v1.sql'),'utf8'));
   await target.query(migration);
   assert.equal((await reader.query("SELECT count(*) FROM analytics_public.dataset_coverage WHERE ready")).rows[0].count,'0');
   const sourceTables=[
    "CREATE TABLE privacy_trends_daily(id integer PRIMARY KEY,date date,shielded_count bigint,transparent_count bigint,orchard_pool_size bigint,ironwood_pool_size bigint,sapling_pool_size bigint,sprout_pool_size bigint,private_marker text)",
    "CREATE TABLE cross_chain_swaps(id integer PRIMARY KEY,status text,source_chain text,source_token text,source_amount_usd numeric,dest_chain text,dest_token text,dest_amount_usd numeric,swap_created_at timestamptz,private_marker text)",
    "CREATE TABLE addresses(address text PRIMARY KEY,balance bigint,total_received bigint,total_sent bigint,tx_count integer,first_seen bigint,last_seen bigint,address_type text,private_marker text)",
    "CREATE TABLE address_transactions(address text,txid text,block_height integer,tx_index integer,block_time bigint,is_input boolean,is_output boolean,value_in bigint,value_out bigint,private_marker text,PRIMARY KEY(address,block_height,tx_index,txid))"
   ];for(const sql of sourceTables)await source.query(sql);
   await source.query("INSERT INTO privacy_trends_daily VALUES(1,'2023-11-14',3,0,9007199254740993,100,0,0,'secret');INSERT INTO cross_chain_swaps VALUES(1,'SUCCESS','eth','eth',125.75,'zec','zec',120,'2023-11-14T12:00Z','secret'),(2,'SUCCESS','zec','zec',10,'btc','btc',0,'2023-11-14T12:00Z','secret'),(3,'FAILED','eth','eth',999,'zec','zec',999,'2023-11-14T12:00Z','secret');INSERT INTO addresses VALUES('t1fixture',100,150,50,1,1700000000,1700000001,'transparent','secret'),('zsprivate-fixture',100,150,50,1,1700000000,1700000001,'shielded','secret');INSERT INTO address_transactions VALUES('t1fixture','b1-tx',1,1,1700000001,false,true,0,150,'secret'),('zsprivate-fixture','b1-tx',1,1,1700000001,false,true,0,150,'secret')");
   const sourceMigration=strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics/catalogue-source-v1.sql'),'utf8')).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   await source.query(sourceMigration);
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>(await target.query("SELECT count(*) FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].count==='8');
   await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
   assert.equal((await refreshAdmission(target)).state,'verified');
   assert.equal((await reader.query("SELECT count(*) FROM analytics_public.dataset_coverage WHERE ready")).rows[0].count,'4');
   assert.deepEqual((await reader.query('SELECT orchard::text FROM analytics_public.daily_query')).rows,[{orchard:'9007199254740993'}]);
   assert.deepEqual((await reader.query('SELECT usd::text FROM analytics_public.swaps_query ORDER BY direction')).rows,[{usd:'125.75'},{usd:null}]);
   assert.equal((await reader.query('SELECT count(*) FROM analytics_public.address_activity_query')).rows[0].count,'1');
   assert.equal((await target.query('SELECT count(*) FROM public.addresses')).rows[0].count,'1');
   assert.equal((await target.query('SELECT count(*) FROM public.address_transactions')).rows[0].count,'1');
   for(const sql of ['DELETE FROM public.addresses','UPDATE analytics_public.addresses_query SET balance=0','TRUNCATE public.cross_chain_swaps','SELECT * FROM analytics_meta.dataset_state','SELECT private_marker FROM public.addresses',"SELECT pg_read_file('/etc/passwd')"]){const attack=await reader.connect();try{await attack.query('SET default_transaction_read_only=off');await assert.rejects(attack.query(sql),e=>['42501','55000'].includes(e.code));}finally{attack.release(true);}}
   const extendedAnalytics=createAnalytics({ASK_ANALYTICS_ENABLED:'true',ASK_ANALYTICS_DATABASE_URL:'peer-only',ASK_ANALYTICS_SOCKET:'/run/ask-public-db',ASK_ANALYTICS_STORE:'logical_public_core',ASK_ANALYTICS_DAILY_QUERY_LIMIT:'20',ASK_RESEARCH_ENABLED:'true',ASK_RESEARCH_EXTENDED:'true'},{pool:reader});
   await assert.rejects(extendedAnalytics.execute({version:3,sql:'SELECT * FROM activity_daily',limit:10},{redis}),e=>e.askKind==='dataset');
   const swapEvidence=await extendedAnalytics.execute({version:3,sql:'SELECT count(*) AS swaps FROM swaps',limit:1},{redis});
   assert.equal(swapEvidence.result.rows[0][0],'2');
   const {refreshSummaries}=require('../../scripts/refresh-ask-summaries');
   assert.equal((await refreshSummaries(target)).state,'ready');
   const summary=(await reader.query('SELECT transactions::text,shielded_transactions::text,fees::text FROM analytics_public.activity_daily_query')).rows[0];
   assert.deepEqual(summary,{transactions:'3',shielded_transactions:'3',fees:'57'});
   const flow=(await reader.query("SELECT sum(amount)::text AS amount FROM analytics_public.flow_daily_query WHERE direction='shield'")).rows[0];
   assert.equal(flow.amount,'18014398509481991');
   // A historical correction invalidates summaries immediately, before refresh.
   await source.query("UPDATE transactions SET fee=44 WHERE txid='b1-tx'");
   await wait(async()=>(await target.query("SELECT fee::text FROM transactions WHERE txid='b1-tx'")).rows[0].fee==='44');
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='activity_daily'")).rows[0].ready,false);
   assert.equal((await refreshAdmission(target)).state,'verified');
   assert.equal((await refreshSummaries(target)).state,'ready');
   assert.equal((await reader.query('SELECT fees::text FROM analytics_public.activity_daily_query')).rows[0].fees,'58');
   await source.query("UPDATE transactions SET fee=NULL WHERE txid='b1-tx'");
   await wait(async()=>(await target.query("SELECT fee FROM transactions WHERE txid='b1-tx'")).rows[0].fee===null);
   await refreshAdmission(target);await refreshSummaries(target);
   assert.deepEqual((await reader.query('SELECT fees::text,missing_fees::text FROM analytics_public.activity_daily_query')).rows,[{fees:null,missing_fees:'1'}]);
   await target.query("BEGIN;INSERT INTO analytics_meta.activity_daily(date) VALUES('2020-01-01');TRUNCATE public.shielded_flows");
   assert.equal((await target.query("SELECT EXISTS(SELECT FROM analytics_meta.summary_dirty_days WHERE date='2020-01-01') AS dirty")).rows[0].dirty,true);
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='activity_daily'")).rows[0].ready,true);
   await target.query('ROLLBACK');
   // SQL publication text names no provider secrets/payload/address labels.
   assert.doesNotMatch(sourceMigration,/deposit_address|senders|recipient|raw_origin_asset/);
  });
  await admission.test('supply archive replicates after its destination migration; issuance derives from canonical blocks',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   await target.query(read('supply-issuance-v1.sql'));
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='supply_daily'")).rows[0].ready,false);
   await source.query("CREATE TABLE chain_supply_daily(date date PRIMARY KEY,block_height bigint NOT NULL,block_hash text NOT NULL,block_time bigint NOT NULL,chain_supply_zat bigint NOT NULL,source text NOT NULL DEFAULT 'node-getblock-chain-supply-v1',computed_at timestamptz NOT NULL DEFAULT now())");
   const [first,second]=(await source.query('SELECT height::int,hash,timestamp::text FROM blocks ORDER BY height LIMIT 2')).rows;
   // Two consecutive canonical dates plus a later row whose hash is not canonical.
   await source.query("INSERT INTO chain_supply_daily(date,block_height,block_hash,block_time,chain_supply_zat,source) VALUES('2023-11-14',$1,$2,$3,62500,'secret'),('2023-11-15',$4,$5,$6,187500,'secret'),('2023-11-16',$4,$7,$6,999,'secret')",[first.height,first.hash,first.timestamp,second.height,second.hash,second.timestamp,'f'.repeat(64)]);
   const before=(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   await source.query(read('supply-issuance-source-v1.sql').replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n===before+1);
   await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
   assert.equal((await refreshAdmission(target)).state,'verified');
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='supply_daily'")).rows[0].ready,true);
   assert.deepEqual((await reader.query('SELECT date::text,height::text,chain_supply::text,lockbox::text,circulating_supply::text,net_change::text FROM analytics_public.supply_daily_query ORDER BY date')).rows,[
    {date:'2023-11-14',height:String(first.height),chain_supply:'62500',lockbox:'0',circulating_supply:'62500',net_change:null},
    {date:'2023-11-15',height:String(second.height),chain_supply:'187500',lockbox:'0',circulating_supply:'187500',net_change:'125000'}]);
   assert.deepEqual((await target.query("SELECT attname FROM pg_attribute WHERE attrelid='public.chain_supply_daily'::regclass AND attnum>0 ORDER BY attnum")).rows.map(r=>r.attname),['date','block_height','block_hash','block_time','chain_supply_zat']);
   // Fixture heights are in the slow start: 62500 zat per height, founders 20%.
   assert.deepEqual((await reader.query('SELECT height::int,subsidy::text,miner_subsidy::text,founders::text,funding_streams::text,lockbox::text,lockbox_disbursed::text FROM analytics_public.issuance_query ORDER BY height LIMIT 2')).rows,[
    {height:first.height,subsidy:String(62500*first.height),miner_subsidy:String(50000*first.height),founders:String(12500*first.height),funding_streams:'0',lockbox:'0',lockbox_disbursed:'0'},
    {height:second.height,subsidy:String(62500*second.height),miner_subsidy:String(50000*second.height),founders:String(12500*second.height),funding_streams:'0',lockbox:'0',lockbox_disbursed:'0'}]);
   for(const sql of ['SELECT * FROM public.chain_supply_daily','DELETE FROM public.chain_supply_daily','SELECT source FROM analytics_public.supply_daily_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   // Rollback order: source publication first, then subscription refresh, then destination.
   await assert.rejects(target.query(read('supply-issuance-v1-rollback.sql')),/removed from the subscription/);
   await source.query(read('supply-issuance-source-v1-rollback.sql').replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('supply-issuance-v1-rollback.sql'));
   assert.equal((await target.query("SELECT to_regclass('public.chain_supply_daily') IS NULL AND to_regclass('analytics_public.issuance_query') IS NULL AS gone")).rows[0].gone,true);
   await source.query("INSERT INTO chain_supply_daily(date,block_height,block_hash,block_time,chain_supply_zat) VALUES('2023-11-17',1,'x',1,1)");
   await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
   assert.equal((await refreshAdmission(target)).state,'verified');
  });
  await admission.test('mining tables replicate only reviewed columns, every listed table gates readiness, and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   const ready=async()=>Object.fromEntries((await reader.query("SELECT dataset,ready FROM analytics_public.dataset_coverage WHERE dataset IN('mining_daily','software_daily','block_timing','issuance_daily')")).rows.map(r=>[r.dataset,r.ready]));
   // issuance_daily reads supply_daily: reinstate the supply archive first.
   await target.query(read('supply-issuance-v1.sql'));
   let before=await subscribed();
   await source.query(fixtureSource('supply-issuance-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+1);
   const [first,second]=(await source.query('SELECT height::int,hash,timestamp::bigint AS timestamp FROM blocks ORDER BY height LIMIT 2')).rows;
   await source.query(`CREATE TABLE analytics_history_daily(date date PRIMARY KEY,anchor_height bigint,anchor_hash text,method text,cohorts jsonb,sopr numeric,mining_pool_blocks jsonb);
    CREATE TABLE block_software_daily(day integer,software text,blocks bigint,PRIMARY KEY(day,software));
    CREATE TABLE block_software_state(version integer,ready boolean);INSERT INTO block_software_state VALUES(1,true);
    CREATE TABLE block_observations(hash text PRIMARY KEY,height bigint,first_seen_at timestamptz,source text,poll_interval_ms integer);
    CREATE TABLE captured_blocks(hash text PRIMARY KEY,network text,height bigint,first_seen_at timestamptz,coinbase_hex text,raw_block bytea)`);
   await source.query("INSERT INTO analytics_history_daily VALUES('2023-11-14',$1,$2,'m','{\"secret\":1}',1.5,'{\"F2Pool\":2,\"Unknown\":1}')",[second.height,second.hash]);
   await source.query("INSERT INTO block_software_daily VALUES(19675,'zebra',2),(19675,'unknown',1)");
   await source.query("INSERT INTO block_observations VALUES($1,$2,to_timestamp($3::bigint+2.5),'local-node-rpc',1000)",[first.hash,first.height,first.timestamp]);
   await source.query("INSERT INTO captured_blocks VALUES($1,'mainnet',$2,to_timestamp($3::bigint+1),'73656372657421','\\x00')",[second.hash,second.height,second.timestamp]);
   await target.query(read('mining-v1.sql'));
   assert.deepEqual(await ready(),{mining_daily:false,software_daily:false,block_timing:false,issuance_daily:false});
   before=await subscribed();
   await source.query(fixtureSource('mining-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+4);
   await refreshed();
   assert.deepEqual(await ready(),{mining_daily:true,software_daily:true,block_timing:true,issuance_daily:true});
   for(const [table,columns] of [['analytics_history_daily',['date','anchor_height','anchor_hash','mining_pool_blocks']],['block_software_daily',['day','software','blocks']],['block_observations',['hash','height','first_seen_at']],['captured_blocks',['hash','height','first_seen_at']]])
    assert.deepEqual((await target.query(`SELECT attname FROM pg_attribute WHERE attrelid='public.${table}'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`)).rows.map(r=>r.attname),columns,table);
   assert.deepEqual((await reader.query('SELECT height::int,lag_seconds::text,observed_by FROM analytics_public.block_timing_query ORDER BY height')).rows,[
    {height:first.height,lag_seconds:'2.500',observed_by:'local-node-rpc'},{height:second.height,lag_seconds:'1.000',observed_by:'node-block-stream'}]);
   assert.deepEqual((await reader.query("SELECT pool,blocks::int,day_blocks::int FROM analytics_public.mining_daily_query ORDER BY pool")).rows,[{pool:'F2Pool',blocks:2,day_blocks:3},{pool:'Unknown',blocks:1,day_blocks:3}]);
   for(const sql of ['SELECT * FROM public.captured_blocks','SELECT * FROM public.analytics_history_daily','SELECT raw_block FROM analytics_public.block_timing_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   // A dataset is ready only while every listed table is subscribed.
   await source.query('ALTER PUBLICATION ask_public_core_v1 DROP TABLE captured_blocks');
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await refreshed();
   assert.deepEqual(await ready(),{mining_daily:true,software_daily:true,block_timing:false,issuance_daily:true});
   await source.query('ALTER PUBLICATION ask_public_core_v1 ADD TABLE captured_blocks(hash,height,first_seen_at)');
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await wait(async()=>(await target.query("SELECT bool_and(srsubstate='r') AS done FROM pg_subscription_rel WHERE srrelid='public.captured_blocks'::regclass")).rows[0].done===true);
   await refreshed();
   assert.equal((await ready()).block_timing,true);
   // Rollback order: source publication first, then subscription refresh, then destination.
   await assert.rejects(target.query(read('mining-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('mining-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('mining-v1-rollback.sql'));
   assert.equal((await target.query("SELECT to_regclass('public.captured_blocks') IS NULL AND to_regclass('analytics_public.issuance_daily_query') IS NULL AS gone")).rows[0].gone,true);
   await source.query("INSERT INTO block_software_daily VALUES(19676,'zebra',1)");
   await source.query(fixtureSource('supply-issuance-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('supply-issuance-v1-rollback.sql'));
   await refreshed();
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('reorg tables replicate only reviewed columns, convert Berlin detection times and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   // The reorg migration builds on the mining catalogue; its destination views are enough here.
   await target.query(read('supply-issuance-v1.sql'));await target.query(read('mining-v1.sql'));await target.query(read('reorgs-v1.sql'));
   const [,second]=(await source.query('SELECT height::int,hash,timestamp::bigint AS timestamp FROM blocks ORDER BY height LIMIT 2')).rows;
   await source.query("SET TIME ZONE 'Europe/Berlin'");
   await source.query(`CREATE TABLE fork_events(id serial PRIMARY KEY,fork_height bigint,depth integer,canonical_tip bigint,orphaned_count integer,source text,description text,detected_at timestamp DEFAULT now(),resolved_at timestamp);
    CREATE TABLE orphaned_blocks(id serial PRIMARY KEY,height bigint,hash text UNIQUE,canonical_hash text,timestamp bigint,transaction_count integer,size integer,difficulty text,miner_address text,fork_event_id integer REFERENCES fork_events(id) ON DELETE SET NULL,source text,reported_by text,detected_at timestamp DEFAULT now(),coinbase_hex text,raw_hex text,block_metadata jsonb)`);
   await source.query("INSERT INTO fork_events(fork_height,depth,canonical_tip,orphaned_count,source,description,detected_at) VALUES($1,1,$1,1,'indexer','secret text','2026-10-31 08:01:40')",[second.height]);
   await source.query("INSERT INTO orphaned_blocks(height,hash,canonical_hash,timestamp,transaction_count,size,miner_address,fork_event_id,source,reported_by,detected_at,coinbase_hex,raw_hex) VALUES($1,$2,$3,$4,2,700,'t1orphan',1,'indexer','node-a','2026-10-31 08:01:40','deadbeef','00'),($1,'f'||repeat('0',63),$2,$4,1,300,'t1other',1,'indexer','node-a','2026-10-31 08:01:40','beef','00')",[second.height,second.hash,'e'.repeat(64),second.timestamp]);
   await source.query('RESET TIME ZONE');
   const before=await subscribed();
   // Production runs under the server zone; the source step refuses any other.
   await source.query(fixtureSource('reorgs-source-v1.sql').replace('BEGIN;',"BEGIN;SET LOCAL TimeZone='Europe/Berlin';"));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+2);
   await refreshed();
   assert.deepEqual((await reader.query("SELECT dataset,ready FROM analytics_public.dataset_coverage WHERE dataset IN('reorgs','orphaned_blocks') ORDER BY dataset")).rows,[{dataset:'orphaned_blocks',ready:true},{dataset:'reorgs',ready:true}]);
   for(const [table,columns] of [['fork_events',['id','fork_height','depth','orphaned_count','detected_at']],['orphaned_blocks',['id','height','hash','canonical_hash','timestamp','transaction_count','size','miner_address','fork_event_id','detected_at']]])
    assert.deepEqual((await target.query(`SELECT attname FROM pg_attribute WHERE attrelid='public.${table}'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`)).rows.map(r=>r.attname),columns,table);
   assert.deepEqual((await reader.query('SELECT reorg_id,depth,reported_orphans,orphans::int,detected_at::text FROM analytics_public.reorgs_query')).rows,[{reorg_id:1,depth:1,reported_orphans:1,orphans:2,detected_at:'1793430100'}]);
   // The first orphan row records the hash that is canonical in the fixture chain.
   assert.deepEqual((await reader.query('SELECT miner,canonical_now FROM analytics_public.orphaned_blocks_query ORDER BY miner')).rows,[{miner:'t1orphan',canonical_now:true},{miner:'t1other',canonical_now:false}]);
   for(const sql of ['SELECT * FROM public.fork_events','SELECT raw_hex FROM analytics_public.orphaned_blocks_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   await assert.rejects(target.query(read('reorgs-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('reorgs-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('reorgs-v1-rollback.sql'));await target.query(read('mining-v1-rollback.sql'));await target.query(read('supply-issuance-v1-rollback.sql'));
   assert.equal((await target.query("SELECT to_regclass('public.fork_events') IS NULL AND to_regclass('analytics_public.supply_daily_query') IS NULL AS gone")).rows[0].gone,true);
   await source.query("INSERT INTO fork_events(fork_height,depth,orphaned_count) VALUES(1,1,0)");
   await refreshed();
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('swap detail re-publishes cross_chain_swaps in place, backfills amounts and rolls back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   await target.query(read('supply-issuance-v1.sql'));await target.query(read('mining-v1.sql'));await target.query(read('reorgs-v1.sql'));await target.query(read('swaps-v1.sql'));
   // Amounts written before the source step are not replicated: the backfill copies them.
   await source.query("ALTER TABLE cross_chain_swaps ADD COLUMN source_amount numeric,ADD COLUMN dest_amount numeric,ADD COLUMN deposit_address text");
   await source.query("UPDATE cross_chain_swaps SET source_amount=id*0.5,dest_amount=id*2.25,deposit_address='secret'");
   await source.query(`CREATE TABLE crosschain_venue_actions(venue text,id text,action_type text,status text,swap_created_at timestamptz,source_chain text,source_token text,source_asset text,dest_chain text,dest_token text,dest_asset text,source_amount numeric,dest_amount numeric,zec_amount_zat numeric,source_amount_usd numeric,dest_amount_usd numeric,source_tx_hashes text[],dest_tx_hashes text[],payload jsonb,PRIMARY KEY(venue,id))`);
   await source.query("INSERT INTO crosschain_venue_actions SELECT 'maya','m'||n,'swap','SUCCESS','2023-11-14T12:00Z','btc','BTC','BTC.BTC','zec','ZEC','ZEC.ZEC',0.01,1,100000000,700,690,ARRAY['secrethash'],ARRAY['secrettxid'],'{\"sourceAddress\":\"secret\"}' FROM generate_series(1,5) n");
   const before=await subscribed(),errorsBefore=await errors();
   await source.query(fixtureSource('swaps-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+1);
   // Dropped and re-added in one transaction: not re-copied, so no duplicate-key apply error.
   await source.query("INSERT INTO cross_chain_swaps(id,status,source_chain,source_token,source_amount_usd,dest_chain,dest_token,dest_amount_usd,swap_created_at,private_marker,source_amount,dest_amount,deposit_address) VALUES(4,'SUCCESS','eth','eth',40,'zec','zec',39,'2023-11-14T13:00Z','secret',0.01,3.5,'secret')");
   await wait(async()=>(await target.query('SELECT dest_amount::text FROM public.cross_chain_swaps WHERE id=4')).rows[0]?.dest_amount==='3.5');
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
   assert.deepEqual((await target.query('SELECT id,dest_amount::text FROM public.cross_chain_swaps ORDER BY id')).rows,[{id:1,dest_amount:null},{id:2,dest_amount:null},{id:3,dest_amount:null},{id:4,dest_amount:'3.5'}]);
   assert.deepEqual((await target.query("SELECT attname FROM pg_attribute WHERE attrelid='public.crosschain_venue_actions'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum")).rows.map(r=>r.attname),['venue','id','action_type','status','swap_created_at','source_chain','source_token','dest_chain','dest_token','zec_amount_zat','source_amount_usd','dest_amount_usd']);
   await target.query(read('swaps-grant-v1.sql'));
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='swap_daily'")).rows[0].ready,true);
   assert.deepEqual((await reader.query("SELECT venue,direction,swaps::int,zec::text,missing_zec::int FROM analytics_public.swap_daily_query ORDER BY venue,direction")).rows,[
    {venue:'maya',direction:'inflow',swaps:5,zec:'5',missing_zec:0},{venue:'near-intents',direction:'inflow',swaps:2,zec:null,missing_zec:1},{venue:'near-intents',direction:'outflow',swaps:1,zec:null,missing_zec:1}]);
   // swaps.md backfill, by id range, only rows still missing both amounts.
   await target.query("CREATE TEMP TABLE swap_amount_backfill(id integer PRIMARY KEY,source_amount numeric,dest_amount numeric)");
   for(const row of (await source.query('SELECT id,source_amount,dest_amount FROM cross_chain_swaps ORDER BY id')).rows)await target.query('INSERT INTO swap_amount_backfill VALUES($1,$2,$3)',[row.id,row.source_amount,row.dest_amount]);
   await target.query('UPDATE public.cross_chain_swaps s SET source_amount=b.source_amount,dest_amount=b.dest_amount FROM swap_amount_backfill b WHERE s.id=b.id AND s.id BETWEEN 1 AND 100000 AND s.source_amount IS NULL AND s.dest_amount IS NULL');
   assert.deepEqual((await reader.query("SELECT sum(missing_zec)::int AS missing FROM analytics_public.swap_daily_query")).rows,[{missing:0}]);
   assert.deepEqual((await reader.query('SELECT direction,usd::text FROM analytics_public.swaps_query')).rows.map(r=>r.direction+':'+r.usd).sort(),['inflow:125.75','inflow:40','outflow:null']);
   for(const sql of ['SELECT * FROM public.crosschain_venue_actions','SELECT source_amount FROM public.cross_chain_swaps','SELECT deposit_address FROM analytics_public.swap_daily_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   await assert.rejects(target.query(read('swaps-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('swaps-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('swaps-v1-rollback.sql'));await target.query(read('reorgs-v1-rollback.sql'));await target.query(read('mining-v1-rollback.sql'));await target.query(read('supply-issuance-v1-rollback.sql'));
   assert.equal((await target.query("SELECT to_regclass('public.crosschain_venue_actions') IS NULL AND NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.cross_chain_swaps'::regclass AND attname='source_amount' AND NOT attisdropped) AS gone")).rows[0].gone,true);
   // After rollback the original nine columns keep replicating.
   await source.query("UPDATE cross_chain_swaps SET source_amount_usd=41,source_amount=9 WHERE id=4");
   await wait(async()=>(await target.query('SELECT source_amount_usd::text FROM public.cross_chain_swaps WHERE id=4')).rows[0].source_amount_usd==='41');
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('value-pool observations replicate only reviewed columns, snapshot canonical day ends and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   await target.query(read('supply-issuance-v1.sql'));await target.query(read('mining-v1.sql'));await target.query(read('reorgs-v1.sql'));await target.query(read('swaps-v1.sql'));await target.query(read('value-pools-v1.sql'));await target.query(read('value-pools-v2.sql'));await target.query(read('value-pools-v3.sql'));
   // The indexer's table, private columns included; one observation per canonical block plus an orphan observation.
   await source.query(`CREATE TABLE node_accounting_observations(hash text PRIMARY KEY,height bigint NOT NULL,observed_at timestamptz NOT NULL,chain text,nsm_balance_zat bigint,circulating_supply_zat bigint,pool_balances_zat jsonb NOT NULL,subsidy jsonb,upgrades jsonb,source text NOT NULL,poll_interval_ms integer NOT NULL)`);
   await source.query(`INSERT INTO node_accounting_observations SELECT hash,height,now(),'main',0,1000+height,jsonb_build_object('transparent',(900+height)::text,'lockbox','100'),'{"fundingstreams":[{"address":"t3secret"}]}','{"secret":true}','getblockchaininfo',1000 FROM blocks`);
   await source.query(`INSERT INTO node_accounting_observations SELECT repeat('f',64),max(height),now(),'main',0,1,'{"transparent":"1"}',NULL,NULL,'getblockchaininfo',1000 FROM blocks`);
   const before=await subscribed(),errorsBefore=await errors();
   await source.query(fixtureSource('value-pools-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+1);
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.deepEqual((await target.query("SELECT attname FROM pg_attribute WHERE attrelid='public.node_accounting_observations'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum")).rows.map(r=>r.attname),['hash','height','observed_at','chain','nsm_balance_zat','circulating_supply_zat','pool_balances_zat']);
   assert.equal((await target.query('SELECT count(*)::int AS n FROM public.node_accounting_observations')).rows[0].n,(await source.query('SELECT count(*)::int AS n FROM node_accounting_observations')).rows[0].n);
   await target.query(read('value-pools-grant-v1.sql'));
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='value_pools_daily'")).rows[0].ready,true);
   // Each completed date shows its highest canonical block; the orphan observation never appears.
   const expected=(await source.query(`SELECT DISTINCT ON(d) d::text AS date,height::text,(900+height)::text AS transparent,(1000+height)::text AS chain_supply FROM (SELECT (to_timestamp(timestamp) AT TIME ZONE 'UTC')::date AS d,height FROM blocks) b WHERE d<(now() AT TIME ZONE 'UTC')::date ORDER BY d,height DESC`)).rows;
   assert.ok(expected.length>0);
   assert.deepEqual((await reader.query('SELECT date::text,height::text,transparent::text,chain_supply::text FROM analytics_public.value_pools_daily_query ORDER BY date')).rows,expected);
   for(const sql of ['SELECT * FROM public.node_accounting_observations','SELECT subsidy FROM analytics_public.value_pools_daily_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   await assert.rejects(target.query(read('value-pools-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('value-pools-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await target.query(read('value-pools-v1-rollback.sql'));await target.query(read('swaps-v1-rollback.sql'));await target.query(read('reorgs-v1-rollback.sql'));await target.query(read('mining-v1-rollback.sql'));await target.query(read('supply-issuance-v1-rollback.sql'));
   assert.equal((await target.query("SELECT to_regclass('public.node_accounting_observations') IS NULL AS gone")).rows[0].gone,true);
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('UTXO summaries replicate only reviewed columns, join on matching counts and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   for(const name of ['supply-issuance-v1.sql','mining-v1.sql','reorgs-v1.sql','swaps-v1.sql','value-pools-v1.sql','value-pools-v2.sql','value-pools-v3.sql','utxo-daily-v1.sql'])await target.query(read(name));
   // The explorer's tables, bookkeeping column included.
   await source.query(`CREATE TABLE utxo_age_daily(date date PRIMARY KEY,lt_1m_zat bigint DEFAULT 0,b_1_3m_zat bigint DEFAULT 0,b_3_6m_zat bigint DEFAULT 0,b_6_12m_zat bigint DEFAULT 0,b_1_2y_zat bigint DEFAULT 0,gt_2y_zat bigint DEFAULT 0,total_unspent_zat bigint DEFAULT 0,utxo_count integer DEFAULT 0,cdd double precision DEFAULT 0,avg_dormancy_days double precision DEFAULT 0,spent_count integer DEFAULT 0,created_at timestamptz DEFAULT now())`);
   await source.query('CREATE TABLE transparent_realized_cap_daily(date date PRIMARY KEY,realized_cap_usd numeric,unspent_count bigint,avg_cost_basis_usd numeric)');
   await source.query(`INSERT INTO utxo_age_daily(date,gt_2y_zat,total_unspent_zat,utxo_count,cdd,spent_count) SELECT d::date,n,10*n,n,n*1.5,n FROM generate_series(1,3) n,LATERAL (SELECT DATE '2026-10-28'+n AS d) x`);
   await source.query(`INSERT INTO transparent_realized_cap_daily SELECT DATE '2026-10-28'+n,n*1000,n,n*10 FROM generate_series(1,3) n`);
   const before=await subscribed(),errorsBefore=await errors();
   await source.query(fixtureSource('utxo-daily-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+2);
   // A morning repair rewrites the latest date in place.
   await source.query("UPDATE utxo_age_daily SET total_unspent_zat=99,created_at=now() WHERE date=DATE '2026-10-31'");
   await wait(async()=>(await target.query("SELECT total_unspent_zat::text AS t FROM public.utxo_age_daily WHERE date=DATE '2026-10-31'")).rows[0]?.t==='99');
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.deepEqual((await target.query("SELECT attname FROM pg_attribute WHERE attrelid='public.utxo_age_daily'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum")).rows.map(r=>r.attname),['date','lt_1m_zat','b_1_3m_zat','b_3_6m_zat','b_6_12m_zat','b_1_2y_zat','gt_2y_zat','total_unspent_zat','utxo_count','cdd','avg_dormancy_days','spent_count']);
   await target.query(read('utxo-daily-grant-v1.sql'));
   assert.equal((await reader.query("SELECT ready FROM analytics_public.dataset_coverage WHERE dataset='utxo_daily'")).rows[0].ready,true);
   assert.deepEqual((await reader.query('SELECT date::text,utxos::int,unspent::text,age_gt_2y::text,cdd::text,realized_cap_usd::text FROM analytics_public.utxo_daily_query ORDER BY date')).rows,[
    {date:'2026-10-29',utxos:1,unspent:'10',age_gt_2y:'1',cdd:'1.5000',realized_cap_usd:'1000.00'},
    {date:'2026-10-30',utxos:2,unspent:'20',age_gt_2y:'2',cdd:'3.0000',realized_cap_usd:'2000.00'},
    {date:'2026-10-31',utxos:3,unspent:'99',age_gt_2y:'3',cdd:'4.5000',realized_cap_usd:'3000.00'}]);
   for(const sql of ['SELECT * FROM public.utxo_age_daily','SELECT * FROM public.transparent_realized_cap_daily','SELECT created_at FROM analytics_public.utxo_daily_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   await assert.rejects(target.query(read('utxo-daily-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('utxo-daily-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   for(const name of ['utxo-daily-v1-rollback.sql','value-pools-v1-rollback.sql','swaps-v1-rollback.sql','reorgs-v1-rollback.sql','mining-v1-rollback.sql','supply-issuance-v1-rollback.sql'])await target.query(read(name));
   assert.equal((await target.query("SELECT to_regclass('public.utxo_age_daily') IS NULL AND to_regclass('public.transparent_realized_cap_daily') IS NULL AS gone")).rows[0].gone,true);
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('post-quantum summaries replicate only reviewed columns, follow job rewrites and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const refreshed=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);assert.equal((await refreshAdmission(target)).state,'verified');};
   const columns=async name=>(await target.query("SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum",[name])).rows.map(r=>r.attname);
   for(const name of ['supply-issuance-v1.sql','mining-v1.sql','reorgs-v1.sql','swaps-v1.sql','value-pools-v1.sql','value-pools-v2.sql','value-pools-v3.sql','utxo-daily-v1.sql','post-quantum-v1.sql'])await target.query(read(name));
   // The explorer's tables (migrations 057, 059, 062), private columns and the job state included.
   await source.query(`CREATE TABLE quantum_exposure_daily(day date PRIMARY KEY,height integer NOT NULL,exposed_zat bigint NOT NULL,exposed_addresses bigint NOT NULL,exposed_outputs bigint NOT NULL,exchange_zat bigint NOT NULL,idle_5y_zat bigint NOT NULL,breakdown jsonb NOT NULL,captured_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE post_quantum_flow_blocks(height integer,block_hash text,block_time bigint NOT NULL,bonsai_txs integer NOT NULL,bonsai_bytes bigint NOT NULL,bonsai_fees_zat bigint NOT NULL,PRIMARY KEY(height,block_hash));
    CREATE TABLE post_quantum_flow_amounts(height integer,block_hash text,kind text,pool text,amount_zat bigint NOT NULL,tx_count integer NOT NULL,PRIMARY KEY(height,block_hash,kind,pool));
    CREATE TABLE post_quantum_legacy_sources(height integer,block_hash text,address text,amount_zat bigint,key_was_exposed boolean NOT NULL DEFAULT false,PRIMARY KEY(height,block_hash,address));
    CREATE TABLE post_quantum_tx_flows(height integer,block_hash text,txid text,tx_index integer NOT NULL,flow text NOT NULL,with_shielded boolean NOT NULL,PRIMARY KEY(height,block_hash,txid));
    CREATE TABLE post_quantum_flow_state(id smallint PRIMARY KEY,version text,coverage_from integer,through_height integer)`);
   const tip=(await source.query('SELECT height::int,hash,timestamp::text FROM blocks ORDER BY height DESC LIMIT 1')).rows[0];
   const breakdown=JSON.stringify({byEntity:[{key:'exchange',zat:'6',addresses:1},{key:'mining',zat:'1',addresses:1},{key:'other',zat:'1',addresses:1},{key:'unlabelled',zat:'2',addresses:2}],byIdle:[{key:'lt1y',zat:'7'},{key:'1to3y',zat:'1'},{key:'3to5y',zat:'1'},{key:'5yPlus',zat:'1'}]});
   for(const [sql,params] of [
     ['INSERT INTO quantum_exposure_daily VALUES(DATE \'2026-12-16\',$1,10,5,0,6,1,$2::jsonb)',[tip.height,breakdown]],
     ["INSERT INTO post_quantum_flow_blocks VALUES($1,$2,$3,1,300,10),($1,'reorged',$3,1,1,1)",[tip.height,tip.hash,tip.timestamp]],
     ["INSERT INTO post_quantum_flow_amounts VALUES($1,$2,'fromLegacy','',500,1),($1,$2,'toFee','',10,1),($1,'reorged','fromLegacy','',9,1)",[tip.height,tip.hash]],
     ["INSERT INTO post_quantum_legacy_sources VALUES($1,$2,'t1exposed',400,true),($1,$2,'t1fresh',100,false)",[tip.height,tip.hash]],
     ["INSERT INTO post_quantum_tx_flows VALUES($1,$2,'pq-tx',1,'into',false)",[tip.height,tip.hash]],
     ["INSERT INTO post_quantum_flow_state VALUES(1,'pq-flows-v2',1,$1)",[tip.height]]])await source.query(sql,params);
   const before=await subscribed(),errorsBefore=await errors();
   await source.query(fixtureSource('post-quantum-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===before+5);
   // The flow job rewrites a re-checked height in one transaction; the hourly snapshot replaces today's row.
   await source.query(`BEGIN;DELETE FROM post_quantum_legacy_sources WHERE height=${tip.height};INSERT INTO post_quantum_legacy_sources VALUES(${tip.height},'${tip.hash}','t1exposed',450,true),(${tip.height},'${tip.hash}','t1fresh',50,false);COMMIT`);
   await source.query("UPDATE quantum_exposure_daily SET exposed_zat=11,captured_at=now() WHERE day=DATE '2026-12-16'");
   await wait(async()=>(await target.query("SELECT exposed_zat::text AS e FROM public.quantum_exposure_daily")).rows[0]?.e==='11');
   await wait(async()=>(await target.query("SELECT amount_zat::text AS a FROM public.post_quantum_legacy_sources WHERE address='t1exposed'")).rows[0]?.a==='450');
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.deepEqual(await columns('public.quantum_exposure_daily'),['day','height','exposed_zat','exposed_addresses','exposed_outputs','breakdown']);
   assert.deepEqual(await columns('public.post_quantum_legacy_sources'),['height','block_hash','address','amount_zat','key_was_exposed']);
   assert.equal((await target.query("SELECT to_regclass('public.post_quantum_flow_state') IS NULL AS absent")).rows[0].absent,true);
   await target.query(read('post-quantum-grant-v1.sql'));
   assert.deepEqual((await reader.query("SELECT dataset,ready FROM analytics_public.dataset_coverage WHERE dataset IN('quantum_exposure_daily','post_quantum_blocks','post_quantum_sources','post_quantum_transactions') ORDER BY dataset")).rows.map(r=>[r.dataset,r.ready]),
    [['post_quantum_blocks',true],['post_quantum_sources',true],['post_quantum_transactions',true],['quantum_exposure_daily',true]]);
   assert.deepEqual((await reader.query('SELECT height::int,bonsai_transactions::int,from_legacy::text,from_exposed::text,to_fee::text FROM analytics_public.post_quantum_blocks_query')).rows,[{height:tip.height,bonsai_transactions:1,from_legacy:'500',from_exposed:'450',to_fee:'10'}]);
   assert.deepEqual((await reader.query('SELECT address,amount::text,key_was_exposed FROM analytics_public.post_quantum_sources_query ORDER BY address')).rows,[{address:'t1exposed',amount:'450',key_was_exposed:true},{address:'t1fresh',amount:'50',key_was_exposed:false}]);
   assert.deepEqual((await reader.query('SELECT txid,flow FROM analytics_public.post_quantum_transactions_query')).rows,[{txid:'pq-tx',flow:'into'}]);
   assert.deepEqual((await reader.query('SELECT date::text,exposed::text,exchange::text,idle_5y_plus::text FROM analytics_public.quantum_exposure_daily_query')).rows,[{date:'2026-12-16',exposed:'11',exchange:'6',idle_5y_plus:'1'}]);
   for(const sql of ['SELECT * FROM public.post_quantum_flow_blocks','SELECT * FROM public.quantum_exposure_daily','SELECT breakdown FROM analytics_public.quantum_exposure_daily_query','SELECT block_hash FROM analytics_public.post_quantum_sources_query']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql));}finally{attack.release();}}
   await assert.rejects(target.query(read('post-quantum-v1-rollback.sql')),/removed from the subscription/);
   await source.query(fixtureSource('post-quantum-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   for(const name of ['post-quantum-v1-rollback.sql','utxo-daily-v1-rollback.sql','value-pools-v1-rollback.sql','swaps-v1-rollback.sql','reorgs-v1-rollback.sql','mining-v1-rollback.sql','supply-issuance-v1-rollback.sql'])await target.query(read(name));
   assert.equal((await target.query("SELECT to_regclass('public.post_quantum_flow_blocks') IS NULL AND to_regclass('public.quantum_exposure_daily') IS NULL AS gone")).rows[0].gone,true);
   await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await admission.test('transaction action counts re-publish transactions in place, backfill without dirtying admission and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const fresh=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);};
   const refreshed=async()=>{await fresh();assert.equal((await refreshAdmission(target)).state,'verified');};
   const relation=async()=>(await target.query("SELECT srsubstate,srsublsn::text AS lsn FROM pg_subscription_rel WHERE srrelid='public.transactions'::regclass")).rows[0];
   const columns=async name=>(await target.query("SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum",[name])).rows.map(r=>r.attname);
   const actions=async()=>(await reader.query('SELECT txid,orchard_actions,ironwood_actions FROM analytics_public.transactions_query ORDER BY txid')).rows;
   const caughtUp=async()=>{const lsn=(await source.query('SELECT pg_current_wal_lsn()::text AS lsn')).rows[0].lsn;await fresh();await wait(async()=>(await target.query("SELECT bool_or(o.remote_lsn>=$1::pg_lsn) AS done FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid WHERE s.subname='ask_public_core_v1'",[lsn])).rows[0].done);return lsn;};
   // The indexer's columns: integer, default 0; has_orchard/has_ironwood mean actions>0.
   await source.query('ALTER TABLE transactions ADD COLUMN orchard_actions integer DEFAULT 0,ADD COLUMN ironwood_actions integer NOT NULL DEFAULT 0');
   await source.query("UPDATE transactions SET orchard_actions=CASE WHEN has_orchard THEN 2 ELSE 0 END;UPDATE transactions SET has_ironwood=true,ironwood_actions=3 WHERE txid='b1-tx'");
   await caughtUp();await refreshed();
   const errorsBefore=await errors(),rows=(await target.query('SELECT count(*)::int AS n FROM public.transactions')).rows[0].n;
   // Destination first; the source step refuses to run twice and the destination step refuses reruns.
   await target.query(read('transaction-actions-v1.sql'));
   await assert.rejects(target.query(read('transaction-actions-v1.sql')),/no action columns required/);await target.query('ROLLBACK');
   assert.deepEqual((await columns('analytics_public.transactions')).slice(-3),['value_balance_ironwood','orchard_actions','ironwood_actions']);
   assert.deepEqual(await columns('analytics_public.transactions_query'),['txid','height','timestamp','miner','shielded','orchard','ironwood','sapling','bytes','fees','orchard_actions','ironwood_actions']);
   // Before the source step: flagged rows are unknown (NULL), unflagged rows 0.
   assert.deepEqual(await actions(),[{txid:'b1-tx',orchard_actions:null,ironwood_actions:null},{txid:'parent-tx',orchard_actions:null,ironwood_actions:0},{txid:'replacement-b2-tx',orchard_actions:null,ironwood_actions:0}]);
   for(const sql of ['SELECT orchard_actions FROM public.transactions']){const attack=await reader.connect();try{await assert.rejects(attack.query(sql),/permission/);}finally{attack.release();}}
   const before=await relation();assert.equal(before.srsubstate,'r');
   await source.query(fixtureSource('transaction-actions-source-v1.sql'));
   await assert.rejects(source.query(fixtureSource('transaction-actions-source-v1.sql')),/original transaction columns required/);await source.query('ROLLBACK');
   assert.deepEqual((await source.query("SELECT array_agg(a::text ORDER BY a) AS cols FROM pg_publication_tables p CROSS JOIN unnest(p.attnames) a WHERE p.pubname='ask_public_core_v1' AND p.tablename='transactions'")).rows[0].cols.filter(c=>c.endsWith('_actions')),['ironwood_actions','orchard_actions']);
   // A new row (reinserted in place) and an update both carry the values; no REFRESH PUBLICATION.
   await source.query("BEGIN;CREATE TEMP TABLE moved ON COMMIT DROP AS SELECT * FROM transactions WHERE txid='replacement-b2-tx';UPDATE moved SET orchard_actions=5;DELETE FROM transactions WHERE txid='replacement-b2-tx';INSERT INTO transactions SELECT * FROM moved;COMMIT");
   await source.query("UPDATE transactions SET orchard_actions=orchard_actions WHERE txid='parent-tx'");
   await caughtUp();await refreshed();
   assert.deepEqual(await relation(),before,'still r at the same LSN: not re-copied');
   assert.equal((await target.query('SELECT count(*)::int AS n FROM public.transactions')).rows[0].n,rows,'not truncated');
   assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
   assert.deepEqual(await actions(),[{txid:'b1-tx',orchard_actions:null,ironwood_actions:null},{txid:'parent-tx',orchard_actions:2,ironwood_actions:0},{txid:'replacement-b2-tx',orchard_actions:5,ironwood_actions:0}]);
   // Backfill: stage the export, then bounded batches; a live value wins over a stale export.
   await target.query('CREATE UNLOGGED TABLE analytics_meta.transaction_actions_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,orchard_actions integer,ironwood_actions integer)');
   for(const row of (await source.query('SELECT txid,block_height,orchard_actions,ironwood_actions FROM transactions WHERE has_orchard OR has_ironwood ORDER BY block_height,txid')).rows)
    await target.query('INSERT INTO analytics_meta.transaction_actions_backfill VALUES($1,$2,$3,$4)',[row.txid,row.block_height,row.txid==='replacement-b2-tx'?99:row.orchard_actions,row.ironwood_actions]);
   const batch=(lo,hi)=>read('transaction-actions-backfill-v1.sql').replace(':lo',String(lo)).replace(':hi',String(hi));
   await target.query("CREATE FUNCTION public.fixture_extra() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NULL;END$$;CREATE TRIGGER fixture_extra AFTER UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.fixture_extra()");
   await assert.rejects(target.query(batch(0,1000)),/Unexpected row UPDATE trigger/);await target.query('ROLLBACK');
   await target.query('DROP TRIGGER fixture_extra ON public.transactions;DROP FUNCTION public.fixture_extra()');
   const marks=async()=>(await target.query("SELECT (SELECT count(*) FROM analytics_meta.dirty_heights)::int AS heights,(SELECT coalesce(sum(revision),0) FROM analytics_meta.summary_dirty_days)::int AS days,(SELECT string_agg(tgname||':'||tgenabled::text,',' ORDER BY tgname) FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal) AS triggers")).rows[0];
   // Earlier replicated edits may leave their own marks; the backfill must add none.
   const marked=await marks();assert.match(marked.triggers,/ask_track_change:A/);
   for(const [lo,hi] of [[0,1],[2,1000],[0,1000]])await target.query(batch(lo,hi));
   assert.deepEqual(await marks(),marked,'no dirty height or summary day; triggers back to ALWAYS');
   assert.equal((await refreshAdmission(target)).state,'verified');
   assert.deepEqual(await actions(),[{txid:'b1-tx',orchard_actions:2,ironwood_actions:3},{txid:'parent-tx',orchard_actions:2,ironwood_actions:0},{txid:'replacement-b2-tx',orchard_actions:5,ironwood_actions:0}]);
   // Triggers still track ordinary replicated changes after the backfill.
   await source.query("UPDATE transactions SET size=size WHERE txid='parent-tx'");await caughtUp();
   assert.ok((await target.query('SELECT count(*)::int AS n FROM analytics_meta.dirty_heights')).rows[0].n>0);
   await refreshed();
   // The verification query matches between source and store.
   const verify=async c=>{const results=await c.query(fixtureSource('transaction-actions-verify.sql').replaceAll(':through','1000'));const row={...[].concat(results).find(r=>r.rows?.[0]?.orchard_txs!==undefined).rows[0]};assert.equal(row.database,(await c.query('SELECT current_database() AS d')).rows[0].d);delete row.database;return row;};
   const sourceCheck=await verify(source);
   assert.deepEqual(await verify(target),sourceCheck);
   assert.deepEqual(sourceCheck,{through:'1000',orchard_txs:'3',orchard_txs_with_actions:'3',ironwood_txs:'1',ironwood_txs_with_actions:'1',first_ironwood_height:'1',flagged_missing:'0',unflagged_nonzero:'0',orchard_actions:'9',ironwood_actions:'3'});
   assert.deepEqual((await reader.query("SELECT (timestamp/86400)::int AS utc_day,sum(ironwood_actions)::int AS ironwood_actions FROM analytics_public.transactions_query WHERE height>=1 GROUP BY 1 ORDER BY 1")).rows,[{utc_day:19675,ironwood_actions:3}]);
   assert.deepEqual((await reader.query("SELECT count(*)::int AS n FROM analytics_public.transactions WHERE orchard_actions IS NULL OR ironwood_actions IS NULL")).rows[0].n,0);
   await target.query('DROP TABLE analytics_meta.transaction_actions_backfill');
   // Rollback: destination refuses until apply has passed the source rollback LSN.
   const withLsn=async lsn=>{const c=await target.connect();try{if(lsn)await c.query("SELECT set_config('zecblock.actions_source_rollback_lsn',$1,false)",[lsn]);await c.query(read('transaction-actions-v1-rollback.sql'));}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release(true);}};
   await assert.rejects(withLsn(null),/Source rollback LSN required/);
   await source.query(fixtureSource('transaction-actions-source-v1-rollback.sql'));
   await assert.rejects(withLsn('FFFFFFFF/0'),/not passed the source rollback LSN/);
   const rollbackLsn=await caughtUp();
   await withLsn(rollbackLsn);
   assert.deepEqual(await columns('analytics_public.transactions_query'),['txid','height','timestamp','miner','shielded','orchard','ironwood','sapling','bytes','fees']);
   assert.equal((await target.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='public.transactions'::regclass AND attname LIKE '%_actions' AND NOT attisdropped")).rows[0].n,0);
   // After rollback the original columns keep replicating and the reader keeps its views.
   await source.query("UPDATE transactions SET size=51 WHERE txid='parent-tx'");
   await wait(async()=>(await target.query("SELECT size FROM public.transactions WHERE txid='parent-tx'")).rows[0].size===51);
   await refreshed();
   assert.equal((await reader.query('SELECT count(*)::int AS n FROM analytics_public.transactions_query')).rows[0].n,3);
   assert.ok((await reader.query('SELECT count(*)::int AS n FROM analytics_public.flows')).rows[0].n>=0);
   assert.equal((await reader.query("SELECT bytes::int FROM analytics_public.transactions_query WHERE txid='parent-tx'")).rows[0].bytes,51);
   assert.equal(await errors(),errorsBefore);
   assert.deepEqual(await relation(),before);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
   await source.query("UPDATE transactions SET size=50 WHERE txid='parent-tx'");
   await wait(async()=>(await target.query("SELECT size FROM public.transactions WHERE txid='parent-tx'")).rows[0].size===50);
  });
  await source.query('UPDATE blocks SET transaction_count=3 WHERE height=1');
  await wait(async()=>(await target.query('SELECT transaction_count FROM blocks WHERE height=1')).rows[0].transaction_count===3);
  assert.equal((await refreshAdmission(target)).state,'quarantined');
  await source.query('UPDATE blocks SET transaction_count=2 WHERE height=1');
  await wait(async()=>(await target.query('SELECT transaction_count FROM blocks WHERE height=1')).rows[0].transaction_count===2);
  assert.equal((await refreshAdmission(target)).state,'quarantined');
  // 2026-11-02: once an error epoch is acknowledged, the strict helper needs a
  // verified baseline, which quarantine clears. A released store stayed stale.
  const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
  // Fixture roles only: the cluster superuser is ask_fixture_admin. postgres owns
  // the ledger, and its foreign-key checks run as that owner, so it is superuser as in production.
  await target.query('CREATE ROLE postgres NOLOGIN SUPERUSER');
  const operator=name=>read(name).replace("OR current_user<>'postgres'","OR NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)");
  await target.query(operator('replication-recovery-v1.sql'));
  const acknowledge=async(tag,generation)=>{
   await target.query(`INSERT INTO analytics_meta.replication_recovery_events(event_id,subid,stats_reset,apply_errors,sync_errors,source_generation,source_system_identifier,source_timeline,origin_name,event_at,evidence)
    SELECT $1,stats.subid,stats.stats_reset,stats.apply_error_count,stats.sync_error_count,coalesce($2::uuid,signal.generation),signal.system_identifier,signal.timeline,'pg_'||stats.subid::text,clock_timestamp(),'{"classification":"disposable-fixture-only"}'::jsonb
    FROM pg_stat_subscription_stats stats CROSS JOIN analytics_feed_meta.signal signal`,[tag.repeat(64),generation??null]);
   await target.query('INSERT INTO analytics_meta.replication_recovery_ack(subid,event_id) SELECT subid,$1 FROM analytics_meta.replication_recovery_events WHERE event_id=$1 ON CONFLICT(subid) DO UPDATE SET event_id=excluded.event_id',[tag.repeat(64)]);
  };
  const release=async()=>{await target.query("UPDATE analytics_meta.sync_state SET state='stale' WHERE state='quarantined'");await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);return refreshAdmission(target);};
  await acknowledge('a');
  assert.equal((await release()).state,'stale','v1 alone: a released quarantine cannot run its baseline');
  await target.query(operator('replication-recovery-v2.sql'));
  await admission.test('transaction details and transparent tables replicate reviewed columns, reconcile and roll back in order',async()=>{
   const strip=text=>text.replace(/^\\set.*$/gm,''),read=name=>strip(fs.readFileSync(path.join(__dirname,'../../../deploy/ask-analytics',name),'utf8'));
   const fixtureSource=name=>read(name).replaceAll("'zcash_explorer_mainnet'","'ask_logical_fixture'").replaceAll('ask_core_replicator','ask_fixture_replicator');
   const errors=async()=>(await target.query("SELECT apply_error_count::int+sync_error_count::int AS n FROM pg_stat_subscription_stats WHERE subname='ask_public_core_v1'")).rows[0].n;
   const subscribed=async()=>(await target.query("SELECT count(*)::int AS n FROM pg_subscription_rel WHERE srsubstate='r'")).rows[0].n;
   const fresh=async()=>{await signal();await wait(async()=>(await target.query("SELECT sampled_at>clock_timestamp()-interval '120 seconds' AS fresh FROM analytics_feed_meta.signal")).rows[0].fresh);};
   const refreshed=async()=>{await fresh();assert.equal((await refreshAdmission(target)).state,'verified');};
   const caughtUp=async()=>{const lsn=(await source.query('SELECT pg_current_wal_lsn()::text AS lsn')).rows[0].lsn;await fresh();await wait(async()=>(await target.query("SELECT bool_or(o.remote_lsn>=$1::pg_lsn) AS done FROM pg_subscription s JOIN pg_replication_origin_status o ON o.external_id='pg_'||s.oid WHERE s.subname='ask_public_core_v1'",[lsn])).rows[0].done);return lsn;};
   const columns=async name=>(await target.query("SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum",[name])).rows.map(r=>r.attname);
   const withSetting=async(name,lsn,file)=>{const c=await target.connect();try{if(lsn)await c.query('SELECT set_config($1,$2,false)',[name,lsn]);await c.query(read(file));}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release(true);}};
   const refuse=async(db,sql,re)=>{const c=await db.connect();try{await assert.rejects(c.query(sql),re);}finally{c.release(true);}};
   const relation=async()=>(await target.query("SELECT srsubstate,srsublsn::text AS lsn FROM pg_subscription_rel WHERE srrelid='public.transactions'::regclass")).rows[0];
   // Same starting point as production: action counts already published.
   await target.query(read('transaction-actions-v1.sql'));await source.query(fixtureSource('transaction-actions-source-v1.sql'));
   const base=await columns('analytics_public.transactions_query');
   // The explorer's columns and tables, private columns included. Coinbase inputs are not stored.
   await source.query(`ALTER TABLE transactions ADD COLUMN version integer,ADD COLUMN expiry_height integer,ADD COLUMN vin_count integer,ADD COLUMN vout_count integer,ADD COLUMN sapling_spend_count integer,ADD COLUMN sapling_output_count integer,ADD COLUMN sprout_joinsplit_count integer;
    UPDATE transactions SET version=5,vin_count=1,vout_count=CASE WHEN is_coinbase THEN 1 ELSE 2 END,sapling_spend_count=0,sapling_output_count=3,sprout_joinsplit_count=0;
    CREATE TABLE transaction_outputs(txid text NOT NULL REFERENCES transactions(txid) ON DELETE CASCADE,vout_index integer NOT NULL,value bigint,script_pubkey text,address text,spent boolean,spent_txid text,spent_at timestamp,created_at timestamp,script_type text,PRIMARY KEY(txid,vout_index));
    CREATE TABLE transaction_inputs(txid text NOT NULL REFERENCES transactions(txid) ON DELETE CASCADE,vout_index integer NOT NULL,prev_txid text,prev_vout integer,script_sig text,sequence bigint,address text,value bigint,created_at timestamp,coinbase text,PRIMARY KEY(txid,vout_index));
    INSERT INTO transaction_outputs SELECT txid,n,1000+n,'secret-script',CASE WHEN n=0 THEN 't1fixture' END,false,NULL,NULL,now(),CASE WHEN n=0 THEN 'pubkeyhash' ELSE 'nulldata' END FROM transactions CROSS JOIN generate_series(0,1) n WHERE n<vout_count;
    INSERT INTO transaction_inputs SELECT txid,0,'previous',3,'secret-sig',1,'t1fixture',9007199254740993,now(),NULL FROM transactions WHERE NOT is_coinbase`);
   await caughtUp();await refreshed();
   const errorsBefore=await errors(),relations=await subscribed(),before=await relation();
   // Out of order is refused on both sides.
   await refuse(target,read('transparent-v1.sql'),/transaction details/);
   await refuse(source,fixtureSource('transparent-source-v1.sql'),/transaction details required/);
   await target.query(read('transaction-details-v1.sql'));
   await refuse(target,read('transaction-details-v1.sql'),/no transaction details required/);
   assert.deepEqual(await columns('analytics_public.transactions_query'),[...base,'version','expiry_height','inputs','outputs','sapling_spends','sapling_outputs','sprout_joinsplits']);
   await source.query(fixtureSource('transaction-details-source-v1.sql'));
   await refuse(source,fixtureSource('transaction-details-source-v1.sql'),/no details required/);
   // A live value arrives and wins over a stale export; other rows wait for the backfill.
   await source.query("UPDATE transactions SET expiry_height=77 WHERE txid='parent-tx'");
   await caughtUp();
   assert.deepEqual(await relation(),before,'not re-copied');
   await target.query('CREATE UNLOGGED TABLE analytics_meta.transaction_details_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,version integer,expiry_height integer,vin_count integer,vout_count integer,sapling_spend_count integer,sapling_output_count integer,sprout_joinsplit_count integer)');
   for(const r of (await source.query('SELECT * FROM transactions')).rows)await target.query('INSERT INTO analytics_meta.transaction_details_backfill VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[r.txid,r.block_height,r.version,r.txid==='parent-tx'?1:r.expiry_height,r.vin_count,r.vout_count,r.sapling_spend_count,r.sapling_output_count,r.sprout_joinsplit_count]);
   await refreshed();
   const marks=async()=>(await target.query("SELECT (SELECT count(*) FROM analytics_meta.dirty_heights)::int AS heights,(SELECT coalesce(sum(revision),0) FROM analytics_meta.summary_dirty_days)::int AS days,(SELECT string_agg(tgname||':'||tgenabled::text,',' ORDER BY tgname) FROM pg_trigger WHERE tgrelid='public.transactions'::regclass AND NOT tgisinternal) AS triggers")).rows[0];
   const marked=await marks();
   for(let i=0;i<2;i++)await target.query(read('transaction-details-backfill-v1.sql').replace(':lo','0').replace(':hi','1000'));
   assert.deepEqual(await marks(),marked,'no dirty height or summary day; triggers back to ALWAYS');
   await target.query('DROP TABLE analytics_meta.transaction_details_backfill');
   assert.deepEqual((await reader.query("SELECT expiry_height,inputs,outputs,sapling_outputs FROM analytics_public.transactions_query WHERE txid='parent-tx'")).rows,[{expiry_height:77,inputs:1,outputs:2,sapling_outputs:3}]);
   assert.equal((await target.query('SELECT count(*)::int AS n FROM public.transactions WHERE vin_count IS NULL OR vout_count IS NULL')).rows[0].n,0);
   // Transparent tables: destination, source, copy.
   await target.query(read('transparent-v1.sql'));
   await source.query(fixtureSource('transparent-source-v1.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=true)');
   await wait(async()=>await subscribed()===relations+2);
   // The indexer marks an output spent: the update applies and stays private.
   await source.query("UPDATE transaction_outputs SET spent=true,spent_txid='later' WHERE txid='b1-tx'");
   await caughtUp();await refreshed();
   assert.equal(await errors(),errorsBefore);
   assert.deepEqual(await columns('public.transaction_outputs'),['txid','vout_index','value','address','script_type']);
   assert.deepEqual(await columns('public.transaction_inputs'),['txid','vout_index','prev_txid','prev_vout','address','value']);
   await refuse(reader,'SELECT * FROM analytics_public.transparent_outputs_query',/permission/);
   await target.query(read('transparent-grant-v1.sql'));
   assert.deepEqual((await reader.query("SELECT dataset,ready FROM analytics_public.dataset_coverage WHERE dataset LIKE 'transparent%' ORDER BY dataset")).rows,[{dataset:'transparent_inputs',ready:true},{dataset:'transparent_outputs',ready:true}]);
   assert.deepEqual((await reader.query("SELECT output_index,address,value::text,script_type,coinbase FROM analytics_public.transparent_outputs_query WHERE txid='b1-tx' ORDER BY output_index")).rows,[{output_index:0,address:'t1fixture',value:'1000',script_type:'pubkeyhash',coinbase:false},{output_index:1,address:null,value:'1001',script_type:'nulldata',coinbase:false}]);
   assert.deepEqual((await reader.query("SELECT input_index,prev_txid,prev_output_index,value::text FROM analytics_public.transparent_inputs_query WHERE txid='b1-tx'")).rows,[{input_index:0,prev_txid:'previous',prev_output_index:3,value:'9007199254740993'}]);
   // Lookup index and plain-join view: same rows, spent lookups by index, and back.
   const spend="SELECT txid,input_index,prev_output_index FROM analytics_public.transparent_inputs_query WHERE prev_txid='previous' ORDER BY 1,2";
   const spends=(await reader.query(spend)).rows;assert.ok(spends.some(r=>r.txid==='b1-tx'));
   await refuse(target,read('transparent-inputs-view-v1.sql'),/transparent-index-v1\.sql required/);
   // CREATE INDEX CONCURRENTLY needs one statement per query.
   const steps=read('transparent-index-v1.sql').replace(/^--.*$/gm,'').match(/\s*DO \$\$[\s\S]*?END\$\$;|[^;]+;/g).map(s=>s.trim());
   assert.ok(steps.some(s=>s.startsWith('CREATE INDEX CONCURRENTLY'))&&steps.at(-1)==='RESET ROLE;');
   for(const step of steps)await target.query(step);
   await target.query('RESET lock_timeout;RESET statement_timeout;RESET maintenance_work_mem;RESET temp_file_limit');
   await target.query(read('transparent-inputs-view-v1.sql'));
   assert.deepEqual((await reader.query(spend)).rows,spends);
   await target.query(read('transparent-inputs-view-v1-rollback.sql'));
   assert.deepEqual((await reader.query(spend)).rows,spends);
   await target.query(read('transparent-inputs-view-v1.sql'));
   const totals=(await reader.query('SELECT (SELECT count(*) FROM analytics_public.transparent_outputs_query)::int AS o,(SELECT count(*) FROM analytics_public.transparent_inputs_query)::int AS i,sum(outputs)::int AS co,sum(inputs)::int AS ci FROM analytics_public.transparent_counts_query')).rows[0];
   assert.ok(totals.o>0&&totals.i>0);assert.deepEqual([totals.o,totals.i],[totals.co,totals.ci]);
   for(const sql of ['SELECT * FROM public.transaction_outputs','SELECT * FROM public.transaction_inputs','SELECT spent FROM analytics_public.transparent_outputs_query'])await refuse(reader,sql,/permission|does not exist/);
   // The verification query is equal on both sides and sees a single changed value.
   const verify=async c=>{const results=await c.query(read('transparent-verify.sql').replaceAll(':lo','0').replaceAll(':hi','1000'));return [...[].concat(results)].find(r=>r.rows?.[0]?.output_checksum!==undefined).rows[0];};
   const checked=await verify(source);
   assert.deepEqual([checked.missing_counts,checked.output_gap,checked.input_gap],['0','0','0']);assert.deepEqual(await verify(target),checked);
   await target.query("UPDATE public.transaction_outputs SET address='t1other' WHERE txid='b1-tx' AND vout_index=0");
   assert.notEqual((await verify(target)).output_checksum,checked.output_checksum);
   await target.query("UPDATE public.transaction_outputs SET address='t1fixture' WHERE txid='b1-tx' AND vout_index=0");
   // A reorged transaction takes its rows with it (foreign-key cascade on the source).
   await source.query("BEGIN;CREATE TEMP TABLE kept ON COMMIT DROP AS SELECT * FROM transactions WHERE txid='replacement-b2-tx';DELETE FROM transactions WHERE txid='replacement-b2-tx';INSERT INTO transactions SELECT * FROM kept;COMMIT");
   await caughtUp();await refreshed();
   assert.equal((await target.query("SELECT (SELECT count(*) FROM public.transaction_outputs WHERE txid='replacement-b2-tx')::int+(SELECT count(*) FROM public.transaction_inputs WHERE txid='replacement-b2-tx')::int AS n")).rows[0].n,0);
   // Pool values: two more columns, changes per block, and address changes.
   await source.query(`ALTER TABLE transactions ADD COLUMN value_balance_sapling bigint,ADD COLUMN value_balance_sprout bigint;
    UPDATE transactions SET value_balance_sapling=CASE WHEN has_sapling THEN -70 END,value_balance_sprout=CASE WHEN has_sprout THEN 30 END`);
   const poolTables=(await target.query("SELECT to_regclass('public.node_accounting_observations') IS NOT NULL AND to_regclass('analytics_public.issuance_query') IS NOT NULL AS ready")).rows[0].ready;
   if(!poolTables){
    await refuse(target,read('pool-balances-v1.sql'),/value pools and no pool changes required/);
    // Earlier subtests rolled both back; these stand in for them.
    await target.query(`CREATE TABLE IF NOT EXISTS public.node_accounting_observations(hash text,height bigint,chain text,pool_balances_zat jsonb);GRANT SELECT ON public.node_accounting_observations TO ask_public_view_owner;
     SET ROLE ask_public_view_owner;CREATE OR REPLACE VIEW analytics_public.issuance_query AS SELECT height,12::bigint AS lockbox,0::bigint AS lockbox_disbursed FROM public.blocks;RESET ROLE;
     INSERT INTO public.node_accounting_observations SELECT hash,height,'main','{"transparent":"5","lockbox":"7"}' FROM public.blocks WHERE height=1`);
   }
   const poolBefore=await relation();
   await target.query(read('pool-balances-v1.sql'));
   await refuse(target,read('pool-balances-v1.sql'),/no pool changes required/);
   await source.query(fixtureSource('pool-balances-source-v1.sql'));
   await refuse(source,fixtureSource('pool-balances-source-v1.sql'),/no pool values required/);
   await source.query("UPDATE transactions SET has_sapling=true,value_balance_sapling=-90 WHERE txid='b1-tx'");
   await caughtUp();assert.deepEqual(await relation(),poolBefore,'not re-copied');
   await target.query('CREATE UNLOGGED TABLE analytics_meta.pool_values_backfill(txid text PRIMARY KEY,block_height bigint NOT NULL,value_balance_sapling bigint,value_balance_sprout bigint)');
   for(const r of (await source.query('SELECT * FROM transactions WHERE has_sapling OR has_sprout')).rows)await target.query('INSERT INTO analytics_meta.pool_values_backfill VALUES($1,$2,$3,$4)',[r.txid,r.block_height,r.txid==='b1-tx'?1:r.value_balance_sapling,r.value_balance_sprout]);
   await refreshed();
   const poolMarks=await marks();
   for(let i=0;i<2;i++)await target.query(read('pool-balances-backfill-v1.sql').replace(':lo','0').replace(':hi','1000'));
   assert.deepEqual(await marks(),poolMarks,'no dirty height or summary day; triggers back to ALWAYS');
   await target.query('DROP TABLE analytics_meta.pool_values_backfill');
   const poolSteps=read('pool-balances-index-v1.sql').replace(/^--.*$/gm,'').match(/[^;]+;/g).map(x=>x.trim());
   for(const step of poolSteps)await target.query(step);
   await target.query('RESET lock_timeout;RESET statement_timeout');
   await refuse(reader,'SELECT * FROM analytics_public.block_pool_changes_query',/permission/);
   await target.query(read('pool-balances-grant-v1.sql'));
   const changes=(await reader.query('SELECT height::int,transparent::text,transparent_unaddressed::text,sapling::text,lockbox::text FROM analytics_public.block_pool_changes_query ORDER BY height')).rows;
   const expected=(await source.query(`SELECT b.height::int,
     ((SELECT coalesce(sum(o.value),0) FROM transaction_outputs o JOIN transactions t USING(txid) WHERE t.block_height=b.height)-(SELECT coalesce(sum(i.value),0) FROM transaction_inputs i JOIN transactions t USING(txid) WHERE t.block_height=b.height))::text AS transparent,
     (SELECT coalesce(sum(o.value),0)::text FROM transaction_outputs o JOIN transactions t USING(txid) WHERE t.block_height=b.height AND o.address IS NULL) AS transparent_unaddressed,
     (SELECT coalesce(-sum(t.value_balance_sapling),0)::text FROM transactions t WHERE t.block_height=b.height AND t.has_sapling) AS sapling FROM blocks b`)).rows;
   assert.ok(changes.length>0);
   for(const {lockbox,...row} of changes)if(row.transparent!==null)assert.deepEqual(row,expected.find(e=>e.height===row.height));
   assert.ok(changes.some(r=>r.sapling==='90'),'the live value won over the stale export');
   // A block whose rows do not match its own counts has no transparent change.
   await target.query("UPDATE public.transactions SET vout_count=vout_count+1 WHERE txid='b1-tx'");await refreshed();
   assert.equal((await reader.query("SELECT count(*)::int AS n FROM analytics_public.block_pool_changes_query p JOIN analytics_public.transactions_query t USING(height) WHERE t.txid='b1-tx' AND p.transparent IS NULL")).rows[0].n,1);
   await target.query("UPDATE public.transactions SET vout_count=vout_count-1 WHERE txid='b1-tx'");await refreshed();
   await source.query("INSERT INTO transaction_outputs(txid,vout_index,value,address,script_type) VALUES('b1-tx',9,44,'tu1fixture','pq_bonsai')");
   await caughtUp();await refreshed();
   assert.deepEqual((await reader.query('SELECT address,value::text FROM analytics_public.post_quantum_address_changes_query')).rows,[{address:'tu1fixture',value:'44'}]);
   assert.deepEqual((await reader.query("SELECT value::text FROM analytics_public.address_changes_query WHERE address='tu1fixture'")).rows,[{value:'44'}]);
   await source.query("DELETE FROM transaction_outputs WHERE vout_index=9");
   await assert.rejects(withSetting('zecblock.pools_source_rollback_lsn','FFFFFFFF/0','pool-balances-v1-rollback.sql'),/not passed the source rollback LSN/);
   await source.query(fixtureSource('pool-balances-source-v1-rollback.sql'));
   await withSetting('zecblock.pools_source_rollback_lsn',await caughtUp(),'pool-balances-v1-rollback.sql');
   if(!poolTables)await target.query('DROP VIEW analytics_public.issuance_query;DROP TABLE public.node_accounting_observations');
   await refreshed();assert.equal(await errors(),errorsBefore);
   // Rollback in order; every early step is refused.
   await refuse(target,read('transparent-v1-rollback.sql'),/removed from the subscription/);
   await source.query(fixtureSource('transparent-source-v1-rollback.sql'));
   await target.query('ALTER SUBSCRIPTION ask_public_core_v1 REFRESH PUBLICATION WITH(copy_data=false)');
   await assert.rejects(withSetting('zecblock.details_source_rollback_lsn','0/1','transaction-details-v1-rollback.sql'),/no transparent views required/);
   await target.query(read('transparent-v1-rollback.sql'));
   await source.query(fixtureSource('transaction-details-source-v1-rollback.sql'));
   await assert.rejects(withSetting('zecblock.details_source_rollback_lsn',null,'transaction-details-v1-rollback.sql'),/Source rollback LSN required/);
   await assert.rejects(withSetting('zecblock.details_source_rollback_lsn','FFFFFFFF/0','transaction-details-v1-rollback.sql'),/not passed the source rollback LSN/);
   await withSetting('zecblock.details_source_rollback_lsn',await caughtUp(),'transaction-details-v1-rollback.sql');
   assert.deepEqual(await columns('analytics_public.transactions_query'),base);
   await source.query(fixtureSource('transaction-actions-source-v1-rollback.sql'));
   await withSetting('zecblock.actions_source_rollback_lsn',await caughtUp(),'transaction-actions-v1-rollback.sql');
   await refreshed();
   assert.equal((await reader.query('SELECT count(*)::int AS n FROM analytics_public.transactions_query')).rows[0].n,3);
   assert.equal(await subscribed(),relations);assert.equal(await errors(),errorsBefore);
   assert.equal((await target.query("SELECT bool_and(subenabled) AS enabled FROM pg_subscription")).rows[0].enabled,true);
  });
  await source.query('UPDATE blocks SET transaction_count=3 WHERE height=1');
  await wait(async()=>(await target.query('SELECT transaction_count FROM blocks WHERE height=1')).rows[0].transaction_count===3);
  assert.equal((await release()).state,'quarantined','the baseline re-quarantines history that is still broken');
  await source.query('UPDATE blocks SET transaction_count=2 WHERE height=1');
  await wait(async()=>(await target.query('SELECT transaction_count FROM blocks WHERE height=1')).rows[0].transaction_count===2);
  await acknowledge('b','00000000-0000-4000-8000-000000000002');
  assert.equal((await release()).state,'stale','an acknowledgement for another generation never releases');
  await acknowledge('c');
  const released=await release();assert.deepEqual([released.state,released.checked_heights],['verified','baseline']);
  assert.deepEqual((await target.query('SELECT c.baseline_verified,analytics_meta.replication_errors_acknowledged() AS strict FROM analytics_meta.admission_control c')).rows[0],{baseline_verified:true,strict:true});
  assert.equal((await target.query('SELECT count(*)::int AS n FROM analytics_meta.dirty_heights d CROSS JOIN analytics_meta.admission_control c WHERE d.height<=c.baseline_through')).rows[0].n,0,'the baseline clears every dirty height it verified');
 });
 await target.query('DROP SUBSCRIPTION ask_public_core_v1');
 assert.equal((await source.query('SELECT count(*) FROM pg_replication_slots')).rows[0].count,'0');
});
