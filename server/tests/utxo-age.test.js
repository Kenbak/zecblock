'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { selectDays, parseDay, computeDays, computeRevivedDays, revivedBand, CURRENT_UNSPENT_SQL, RECENT_SPENDS_SQL, REVIVED_SPENDS_SQL } = require('../lib/utxo-age');

test('selects only completed UTC days and repairs a rolling seven-day window', () => {
  assert.deepEqual(selectDays(['--days=2'], new Date('2026-09-09T00:00:00Z')), ['2026-09-07', '2026-09-08']);
  assert.equal(selectDays([], new Date('2026-01-01T00:01:00Z'))[0], '2025-12-25');
  assert.deepEqual(selectDays(['--from=2024-02-28', '--to=2024-03-01'], new Date('2024-03-02')), ['2024-02-28', '2024-02-29', '2024-03-01']);
});
test('rejects malformed, partial, reversed, duplicate and unbounded ranges', () => {
  for (const args of [['--days=0'], ['--days=367'], ['--days=NaN'], ['--days=1.5'], ['--days=1','--days=2'], ['--from=2026-02-30','--to=2026-03-01'], ['--from=2026-09-08'], ['--from=2026-09-09','--to=2026-09-09'], ['--from=2026-09-08','--to=2026-09-07']]) assert.throws(() => selectDays(args, new Date('2026-09-09T12:00:00Z')));
});

test('keeps zatoshis exact above Number precision and handles all age boundaries', () => {
  const day = parseDay('2026-09-08');
  const ages = [0,29,30,89,90,179,180,364,365,729,730];
  const value = 9007199254740993n;
  const rows = ages.map(age => ({created_day: day-age, value_zat:String(value), output_count:'1'}));
  rows.push({created_day:day+1,value_zat:'100',output_count:'1'});
  const [r] = computeDays(['2026-09-08'],rows,[]);
  for (const key of ['lt_1m','b_1_3m','b_3_6m','b_6_12m','b_1_2y']) assert.equal(r[key],value*2n);
  assert.equal(r.gt_2y,value);assert.equal(r.total,value*11n);assert.equal(r.utxo_count,11n);
});

test('reconstructs historical unspent state and counts midnight/last-second spends exactly once', () => {
  const day=parseDay('2026-09-08');
  const rows=[{created_day:day-1,spent_day:day,value_zat:'200000000',output_count:'2',cdd:'2.5',dormancy_sum:'2'}, {created_day:day,spent_day:day+1,value_zat:'300000000',output_count:'1',cdd:'0',dormancy_sum:'0'}];
  const [a,b]=computeDays(['2026-09-07','2026-09-08'],[],rows);
  assert.equal(a.total,200000000n);assert.equal(a.cdd,0);
  assert.equal(b.total,300000000n);assert.equal(b.spent_count,2n);assert.equal(b.cdd,2.5);assert.equal(b.avg_dormancy,1);
});

test('SQL cohorts match a direct per-output oracle on a real PostgreSQL fixture', {skip: !process.env.TEST_UTXO_DATABASE_URL}, async () => {
  const {Client}=require('pg');const c=new Client({connectionString:process.env.TEST_UTXO_DATABASE_URL});await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('CREATE TEMP TABLE transactions(txid text PRIMARY KEY,block_time bigint); CREATE TEMP TABLE transaction_outputs(txid text,vout_index int,value bigint,spent boolean,spent_txid text,PRIMARY KEY(txid,vout_index)); CREATE TEMP TABLE transaction_inputs(txid text,vout_index int,prev_txid text,prev_vout int,PRIMARY KEY(txid,vout_index))');
    const day=parseDay('2026-09-08'), cutoff=(day+1)*86400;
    const fixtures=[];
    const offsets=[-86400,-1,0,1];
    for(let n=0;n<40;n++) {
      const age=[0,29,30,89,90,179,180,364,365,729,730][n%11];
      const created=(day-age)*86400+(n%2?86399:0);
      const spent=n%3===0?null:cutoff+offsets[n%4];
      const value=100000000n+BigInt(n);
      const id=`o${n}`, spender=`s${n}`;
      await c.query('INSERT INTO transactions VALUES($1,$2)',[id,created]);
      if(spent!==null) await c.query('INSERT INTO transactions VALUES($1,$2)',[spender,spent]);
      await c.query('INSERT INTO transaction_outputs VALUES($1,0,$2,$3,$4)',[id,value.toString(),spent!==null,spent!==null?spender:null]);
      if(spent!==null) await c.query('INSERT INTO transaction_inputs VALUES($1,0,$2,0)',[spender,id]);
      fixtures.push({created,spent,value});
    }
    // A late-created output must not leak into the previous day's snapshot.
    await c.query('INSERT INTO transactions VALUES($1,$2)', ['future',cutoff]);
    await c.query("INSERT INTO transaction_outputs VALUES('future',0,900000000,false,NULL)");
    fixtures.push({created:cutoff,spent:null,value:900000000n});
    // Obsolete input from a different spend must not double-count an output.
    await c.query('INSERT INTO transactions VALUES($1,$2)', ['obsolete',cutoff-1]);
    await c.query("INSERT INTO transaction_inputs VALUES('obsolete',0,'o1',0)");
    const dates=['2026-09-07','2026-09-08'];
    const u=await c.query(CURRENT_UNSPENT_SQL),s=await c.query(RECENT_SPENDS_SQL,[parseDay(dates[0])*86400]);
    const results=computeDays(dates,u.rows,s.rows);
    for(const result of results) {
      const start=parseDay(result.date)*86400,end=start+86400;
      const unspent=fixtures.filter(o=>o.created<end&&(o.spent===null||o.spent>=end));
      const spent=fixtures.filter(o=>o.spent!==null&&o.spent>=start&&o.spent<end);
      assert.equal(result.total,unspent.reduce((a,o)=>a+o.value,0n));
      assert.equal(result.utxo_count,BigInt(unspent.length));assert.equal(result.spent_count,BigInt(spent.length));
      const cdd=spent.reduce((a,o)=>a+Number(o.value)/1e8*(o.spent-o.created)/86400,0);
      assert.ok(Math.abs(result.cdd-cdd)<1e-8);
      for(const [key,min,max] of [['lt_1m',0,30],['b_1_3m',30,90],['b_3_6m',90,180],['b_6_12m',180,365],['b_1_2y',365,730],['gt_2y',730,Infinity]]) assert.equal(result[key],unspent.filter(o=>{const age=Math.floor((end-1-o.created)/86400);return age>=min&&age<max;}).reduce((a,o)=>a+o.value,0n));
    }
    await c.query('ROLLBACK');
  }finally{await c.end();}
});

test('job writes complete days atomically and preserves old rows on a failed batch', {skip: !process.env.TEST_UTXO_DATABASE_URL}, async () => {
  const {Client}=require('pg');const {spawnSync}=require('node:child_process');const path=require('node:path');
  const url=new URL(process.env.TEST_UTXO_DATABASE_URL),db=`utxo_fixture_${process.pid}`;
  const admin=new Client({connectionString:url.toString()});await admin.connect();
  let c;
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    url.pathname='/'+db;c=new Client({connectionString:url.toString()});await c.connect();
    await c.query(`CREATE TABLE blocks(height bigint PRIMARY KEY,hash text,timestamp bigint);
      INSERT INTO blocks VALUES(1,'canonical',1788998400);
      CREATE TABLE transactions(txid text PRIMARY KEY,block_time bigint);
      CREATE TABLE transaction_outputs(txid text,vout_index int,value bigint,spent boolean,spent_txid text,PRIMARY KEY(txid,vout_index));
      CREATE TABLE transaction_inputs(txid text,vout_index int,prev_txid text,prev_vout int,PRIMARY KEY(txid,vout_index));
      CREATE TABLE utxo_age_daily(date date PRIMARY KEY,lt_1m_zat bigint,b_1_3m_zat bigint,b_3_6m_zat bigint,b_6_12m_zat bigint,b_1_2y_zat bigint,gt_2y_zat bigint,total_unspent_zat bigint,utxo_count bigint,cdd numeric,avg_dormancy_days numeric,spent_count bigint,created_at timestamptz DEFAULT NOW(),CONSTRAINT reject_second CHECK(date <> '2026-09-08'));
      INSERT INTO transactions VALUES('origin',1788739200);
      INSERT INTO transaction_outputs VALUES('origin',0,123456789,false,NULL);
      INSERT INTO utxo_age_daily(date,total_unspent_zat) VALUES('2026-09-07',999);`);
    const env={...process.env,DB_HOST:url.hostname,DB_PORT:url.port,DB_NAME:db,DB_USER:decodeURIComponent(url.username),DB_PASSWORD:decodeURIComponent(url.password),REPLICA_DB_HOST:''};
    const run=()=>spawnSync(process.execPath,[path.join(__dirname,'../jobs/compute-utxo-age.js'),'--from=2026-09-07','--to=2026-09-08'],{env,encoding:'utf8',timeout:15000});
    const failed=run();assert.equal(failed.status,1,failed.stderr);
    assert.equal((await c.query('SELECT total_unspent_zat FROM utxo_age_daily')).rows[0].total_unspent_zat,'999');
    await c.query('ALTER TABLE utxo_age_daily DROP CONSTRAINT reject_second');
    const success=run();assert.equal(success.status,0,success.stderr);
    const rows=(await c.query('SELECT total_unspent_zat,utxo_count FROM utxo_age_daily ORDER BY date')).rows;
    assert.equal(rows.length,2);for(const row of rows){assert.equal(row.total_unspent_zat,'123456789');assert.equal(row.utxo_count,'1');}
    await c.query("SET TIME ZONE 'Europe/Berlin'");
    const express=require('express');const app=express();app.locals.pool={query:(...args)=>c.query(...args)};
    app.use(require('../api/routes/valuation'));
    const server=await new Promise(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
    try {
      for(const route of ['hodl-waves','dormancy']) {
        const response=await fetch(`http://127.0.0.1:${server.address().port}/api/valuation/${route}?period=all`);
        const body=await response.json();assert.equal(response.status,200);
        assert.deepEqual(body.points.map(p=>p.date),['2026-09-07','2026-09-08']);
      }
    }finally{await new Promise(resolve=>server.close(resolve));}

  }finally{
    if(c)await c.end();await admin.query(`DROP DATABASE IF EXISTS ${db}`);await admin.end();
  }
});

// ─── Revived supply ──────────────────────────────────────────────────────────

test('revived supply bands use whole UTC-day age boundaries and exact zatoshis', () => {
  for (const [age, band] of [[-1,null],[0,null],[364,null],[365,'revived_1_2y'],[729,'revived_1_2y'],[730,'revived_2_3y'],[1094,'revived_2_3y'],[1095,'revived_3_5y'],[1824,'revived_3_5y'],[1825,'revived_gt_5y'],[4000,'revived_gt_5y'],[NaN,null]]) assert.equal(revivedBand(age), band, String(age));
  const day = parseDay('2026-09-08');
  const big = 9007199254740993n;
  const spent = [364,365,729,730,1094,1095,1824,1825,4000].map(age => ({created_day:day-age,spent_day:day,value_zat:String(big),output_count:'1',cdd:'0',dormancy_sum:'0'}));
  // A future-dated creation (backward header timestamp) is never revived.
  spent.push({created_day:day+1,spent_day:day,value_zat:'5',output_count:'1',cdd:'0',dormancy_sum:'0'});
  const [r] = computeDays(['2026-09-08'], [], spent);
  for (const band of ['revived_1_2y','revived_2_3y','revived_3_5y','revived_gt_5y']) assert.equal(r[band], big*2n, band);
  // Spends on other days do not leak into this day's revived value.
  const [other] = computeDays(['2026-09-07'], [], spent);
  assert.equal(other.revived_1_2y + other.revived_2_3y + other.revived_3_5y + other.revived_gt_5y, 0n);
  const revived = computeRevivedDays(['2026-09-07','2026-09-08'], spent);
  assert.deepEqual(revived.map(d => d.date), ['2026-09-07','2026-09-08']);
  assert.equal(revived[0].revived_gt_5y, 0n);
  for (const band of ['revived_1_2y','revived_2_3y','revived_3_5y','revived_gt_5y']) assert.equal(revived[1][band], r[band]);
});

test('dormancy API rows report revived supply in exact ZEC, all-or-nothing', () => {
  const { dormancyRow } = require('../api/lib/valuation-values');
  const row = dormancyRow({date:'2026-09-08',cdd:'1.5',avg_dormancy_days:'2',spent_count:'3',revived_1_2y_zat:'123456789',revived_2_3y_zat:'0',revived_3_5y_zat:'1',revived_gt_5y_zat:'2100000000000000'});
  assert.equal(row.revived1_2y, 1.23456789);assert.equal(row.revived2_3y, 0);assert.equal(row.revived3_5y, 1e-8);assert.equal(row.revivedGt5y, 21000000);
  assert.equal(row.revived, 21000001.23456790);
  for (const partial of [{}, {revived_1_2y_zat:'1',revived_2_3y_zat:'1',revived_3_5y_zat:'1',revived_gt_5y_zat:null}, {revived_1_2y_zat:'-1',revived_2_3y_zat:'1',revived_3_5y_zat:'1',revived_gt_5y_zat:'1'}]) {
    const empty = dormancyRow({date:'d',...partial});
    for (const key of ['revived1_2y','revived2_3y','revived3_5y','revivedGt5y','revived']) assert.equal(empty[key], null, key);
  }
});

test('revived window SQL matches a per-output oracle and RECENT_SPENDS on PostgreSQL', {skip: !process.env.TEST_UTXO_DATABASE_URL}, async () => {
  const {Client}=require('pg');const c=new Client({connectionString:process.env.TEST_UTXO_DATABASE_URL});await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('CREATE TEMP TABLE transactions(txid text PRIMARY KEY,block_time bigint); CREATE TEMP TABLE transaction_outputs(txid text,vout_index int,value bigint,spent boolean,spent_txid text,PRIMARY KEY(txid,vout_index)); CREATE TEMP TABLE transaction_inputs(txid text,vout_index int,prev_txid text,prev_vout int,PRIMARY KEY(txid,vout_index))');
    const first=parseDay('2026-09-06'),last=parseDay('2026-09-08'),start=first*86400,end=(last+1)*86400;
    const fixtures=[];
    const ages=[0,364,365,729,730,1094,1095,1824,1825,3000];
    for(let n=0;n<60;n++) {
      const spentDay=first-1+(n%5); // includes a day before and after the window
      const spent=spentDay*86400+[0,43200,86399][n%3];
      const created=(spentDay-ages[n%ages.length])*86400+(n%2?86399:1);
      const value=100000000n*BigInt(n+1)+BigInt(n);
      await c.query('INSERT INTO transactions VALUES($1,$2),($3,$4)',[`o${n}`,created,`s${n}`,spent]);
      await c.query('INSERT INTO transaction_outputs VALUES($1,0,$2,true,$3)',[`o${n}`,value.toString(),`s${n}`]);
      await c.query('INSERT INTO transaction_inputs VALUES($1,0,$2,0)',[`s${n}`,`o${n}`]);
      fixtures.push({created,spent,value});
    }
    // A zero-value output and an obsolete (reorged) input are both ignored.
    await c.query("INSERT INTO transactions VALUES('z',$1),('zs',$2),('obsolete',$2)",[start-2000*86400,start+10]);
    await c.query("INSERT INTO transaction_outputs VALUES('z',0,0,true,'zs')");
    await c.query("INSERT INTO transaction_inputs VALUES('zs',0,'z',0),('obsolete',0,'o1',0)");
    const dates=['2026-09-06','2026-09-07','2026-09-08'];
    const windowed=computeRevivedDays(dates,(await c.query(REVIVED_SPENDS_SQL,[start,end])).rows);
    const recent=computeDays(dates,(await c.query(CURRENT_UNSPENT_SQL)).rows,(await c.query(RECENT_SPENDS_SQL,[start])).rows);
    const bands=[['revived_1_2y',365,730],['revived_2_3y',730,1095],['revived_3_5y',1095,1825],['revived_gt_5y',1825,Infinity]];
    let nonzero=0n;
    for(const [i,result] of windowed.entries()) {
      const day=parseDay(result.date);
      for(const [band,min,max] of bands) {
        const expected=fixtures.filter(o=>Math.floor(o.spent/86400)===day).filter(o=>{const age=Math.floor(o.spent/86400)-Math.floor(o.created/86400);return age>=min&&age<max;}).reduce((a,o)=>a+o.value,0n);
        assert.equal(result[band],expected,`${result.date} ${band}`);
        assert.equal(recent[i][band],expected,`recent ${result.date} ${band}`);
        nonzero+=expected;
      }
    }
    assert.ok(nonzero>0n);
    await c.query('ROLLBACK');
  }finally{await c.end();}
});

test('job writes revived columns once migrated and --revived-only touches only them', {skip: !process.env.TEST_UTXO_DATABASE_URL}, async () => {
  const {Client}=require('pg');const {spawnSync}=require('node:child_process');const path=require('node:path');const fs=require('node:fs');
  const url=new URL(process.env.TEST_UTXO_DATABASE_URL),db=`utxo_revived_${process.pid}`;
  const admin=new Client({connectionString:url.toString()});await admin.connect();
  let c;
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    url.pathname='/'+db;c=new Client({connectionString:url.toString()});await c.connect();
    const spendDay=parseDay('2026-09-08');
    await c.query(`CREATE TABLE blocks(height bigint PRIMARY KEY,hash text,timestamp bigint);
      INSERT INTO blocks VALUES(1,'canonical',1788998400);
      CREATE TABLE transactions(txid text PRIMARY KEY,block_time bigint);
      CREATE TABLE transaction_outputs(txid text,vout_index int,value bigint,spent boolean,spent_txid text,PRIMARY KEY(txid,vout_index));
      CREATE TABLE transaction_inputs(txid text,vout_index int,prev_txid text,prev_vout int,PRIMARY KEY(txid,vout_index));
      CREATE TABLE utxo_age_daily(date date PRIMARY KEY,lt_1m_zat bigint,b_1_3m_zat bigint,b_3_6m_zat bigint,b_6_12m_zat bigint,b_1_2y_zat bigint,gt_2y_zat bigint,total_unspent_zat bigint,utxo_count bigint,cdd numeric,avg_dormancy_days numeric,spent_count bigint,created_at timestamptz DEFAULT NOW());`);
    // An output created 800 days before the spend (2–3y band) spent on 2026-09-08.
    await c.query('INSERT INTO transactions VALUES($1,$2),($3,$4)',['old',(spendDay-800)*86400,'spender',spendDay*86400+100]);
    await c.query("INSERT INTO transaction_outputs VALUES('old',0,250000000,true,'spender')");
    await c.query("INSERT INTO transaction_inputs VALUES('spender',0,'old',0)");
    // Apply the real migration twice: it must be safe to re-run.
    const migration=fs.readFileSync(path.join(__dirname,'../deploy/migrations/052_utxo_age_revived_supply.sql'),'utf8');
    await c.query(migration);await c.query(migration);
    assert.equal((await c.query("SELECT COUNT(*)::int n FROM information_schema.columns WHERE table_name='utxo_age_daily' AND column_name LIKE 'revived_%'")).rows[0].n,4);
    await assert.rejects(c.query("INSERT INTO utxo_age_daily(date,revived_gt_5y_zat) VALUES('2000-01-01',-1)"),/check constraint/);
    const env={...process.env,DB_HOST:url.hostname,DB_PORT:url.port,DB_NAME:db,DB_USER:decodeURIComponent(url.username),DB_PASSWORD:decodeURIComponent(url.password),REPLICA_DB_HOST:''};
    const job=(...args)=>spawnSync(process.execPath,[path.join(__dirname,'../jobs/compute-utxo-age.js'),...args],{env,encoding:'utf8',timeout:15000});
    const full=job('--from=2026-09-07','--to=2026-09-08');assert.equal(full.status,0,full.stderr);
    let rows=(await c.query('SELECT date::text,revived_1_2y_zat,revived_2_3y_zat,revived_3_5y_zat,revived_gt_5y_zat,spent_count FROM utxo_age_daily ORDER BY date')).rows;
    assert.deepEqual(rows.map(r=>[r.date,r.revived_1_2y_zat,r.revived_2_3y_zat,r.revived_3_5y_zat,r.revived_gt_5y_zat]),[['2026-09-07','0','0','0','0'],['2026-09-08','0','250000000','0','0']]);
    // Revived-only repair: clear the columns and mark HODL data so we can see it is untouched.
    await c.query("UPDATE utxo_age_daily SET revived_1_2y_zat=NULL,revived_2_3y_zat=NULL,revived_3_5y_zat=NULL,revived_gt_5y_zat=NULL,total_unspent_zat=777,cdd=9");
    const repair=job('--revived-only','--from=2026-09-06','--to=2026-09-08');assert.equal(repair.status,0,repair.stderr);
    assert.match(repair.stdout+repair.stderr,/No utxo_age_daily row for 1 date\(s\), left unwritten: 2026-09-06/);
    rows=(await c.query('SELECT date::text,total_unspent_zat,cdd::text,revived_2_3y_zat FROM utxo_age_daily ORDER BY date')).rows;
    assert.deepEqual(rows.map(r=>[r.date,r.total_unspent_zat,r.cdd,r.revived_2_3y_zat]),[['2026-09-07','777','9','0'],['2026-09-08','777','9','250000000']]);
    const express=require('express');const app=express();app.locals.pool={query:(...args)=>c.query(...args)};
    app.use(require('../api/routes/valuation'));
    const server=await new Promise(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
    try {
      const body=await (await fetch(`http://127.0.0.1:${server.address().port}/api/valuation/dormancy?period=all`)).json();
      assert.deepEqual(body.points.map(p=>[p.date,p.revived2_3y,p.revived]),[['2026-09-07',0,0],['2026-09-08',2.5,2.5]]);
    }finally{await new Promise(resolve=>server.close(resolve));}
  }finally{
    if(c)await c.end();await admin.query(`DROP DATABASE IF EXISTS ${db}`);await admin.end();
  }
});
