'use strict';
// Operator CLI: node read-zift-usage.js [days=30]
// Prints the daily Zift usage tally (requests, AI and SQL work, provider calls,
// billed USD) and answer-rating counts for the last N UTC days, then totals.
// Counts only: no questions, answers, SQL or visitor identifiers are read.
const {createClient}=require('redis');
const {readUsage,lastDays}=require('../v1/lib/ask-usage');
const {readFeedback}=require('../v1/lib/ask-feedback');
async function main(){
 const days=Math.min(Math.max(parseInt(process.argv[2]||'30',10)||30,1),90);
 const redis=createClient({socket:{host:process.env.REDIS_HOST||'127.0.0.1',port:parseInt(process.env.REDIS_PORT||'6379',10)}});redis.on('error',()=>{});await redis.connect();
 try{
  const rows=[],total={requests:0,ai:0,sql:0,calls:0,usd_micros:0,up:0,down:0};
  for(const day of lastDays(days)){
   const usage=await readUsage(redis,day),votes=(await readFeedback(redis,day)).votes;
   const row={...usage,up:votes.up,down:votes.down};rows.push(row);
   for(const key of Object.keys(total))total[key]+=row[key];
  }
  const usd=micros=>(micros/1e6).toFixed(2);
  console.log('day         requests  ai  sql  calls   usd  up down');
  for(const r of rows)console.log(`${r.day}  ${String(r.requests).padStart(8)} ${String(r.ai).padStart(3)} ${String(r.sql).padStart(4)} ${String(r.calls).padStart(6)} ${usd(r.usd_micros).padStart(5)} ${String(r.up).padStart(3)} ${String(r.down).padStart(4)}`);
  console.log(`total       ${String(total.requests).padStart(8)} ${String(total.ai).padStart(3)} ${String(total.sql).padStart(4)} ${String(total.calls).padStart(6)} ${usd(total.usd_micros).padStart(5)} ${String(total.up).padStart(3)} ${String(total.down).padStart(4)}`);
  console.log(`active days: ${rows.filter(r=>r.requests).length} of ${days}. The usage tally starts when this code is deployed; older days read 0.`);
 }finally{await redis.quit();}
}
if(require.main===module)main().catch(()=>{console.error('Zift usage unavailable');process.exitCode=1;});
