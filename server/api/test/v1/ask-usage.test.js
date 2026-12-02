'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {recordUsage,readUsage,lastDays,KEY,TTL}=require('../../v1/lib/ask-usage');
function fakeRedis(){
 const hashes=new Map(),ttl=new Map();
 return {hashes,ttl,
  async hIncrBy(key,field,n){const h=hashes.get(key)||{};h[field]=String(Number(h[field]||0)+n);hashes.set(key,h);},
  async expire(key,s){ttl.set(key,s);},
  async hGetAll(key){return hashes.get(key)||{};}};
}
const now=Date.parse('2026-12-02T10:00:00Z');
test('records fixed counters per UTC day with a 90-day expiry',async()=>{
 const redis=fakeRedis();
 await recordUsage(redis,'requests',1,now);await recordUsage(redis,'requests',1,now);await recordUsage(redis,'usd_micros',1708,now);
 assert.deepEqual(redis.hashes.get(KEY+'2026-12-02'),{requests:'2',usd_micros:'1708'});
 assert.equal(redis.ttl.get(KEY+'2026-12-02'),TTL);assert.equal(TTL,7776000);
 assert.deepEqual(await readUsage(redis,'2026-12-02'),{day:'2026-12-02',requests:2,ai:0,sql:0,calls:0,usd_micros:1708});
});
test('ignores unknown fields, bad amounts and clients without hashes',async()=>{
 const redis=fakeRedis();
 await recordUsage(redis,'question',1,now);await recordUsage(redis,'ai',-1,now);await recordUsage(redis,'ai',1.5,now);
 assert.equal(redis.hashes.size,0);
 await recordUsage({eval(){throw Error('no');}},'ai',1,now);
 await recordUsage({hIncrBy(){throw Error('down');},expire(){}},'ai',1,now);
});
test('rejects invalid days and corrupt counts',async()=>{
 const redis=fakeRedis();
 await assert.rejects(readUsage(redis,'2026-02-30'),/Invalid UTC day/);
 redis.hashes.set(KEY+'2026-12-01',{requests:'x'});
 await assert.rejects(readUsage(redis,'2026-12-01'),/Invalid usage counts/);
});
test('lastDays lists consecutive UTC days ending today',()=>{
 assert.deepEqual(lastDays(3,now),['2026-11-30','2026-12-01','2026-12-02']);
});
