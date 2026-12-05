const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { valuationRow } = require('../api/lib/valuation-values');
const { parseZcashTrends, importSnapshot } = require('../lib/google-trends');
const code = ts.transpileModule(fs.readFileSync('lib/valuation.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m = {exports:{}};new Function('module','exports',code)(m,m.exports);
const { dailyMarketContext, quoteIsFresh, modeledPremium, valuationChartPoints } = m.exports;
test('weekly search interest stays connected, including the provisional segment',()=>{
  const points=[
    {date:'2026-09-13',interest:39,provisional:null},
    {date:'2026-09-20',interest:26,provisional:26},
    {date:'2026-09-27',interest:null,provisional:18},
  ];
  assert.deepEqual(valuationChartPoints(points,7),points);
});
test('missing daily and weekly observations break lines without inventing values',()=>{
  for(const [interval,first,missing,last] of [
    [1,'2026-09-01','2026-09-02','2026-09-03'],
    [7,'2026-09-06','2026-09-13','2026-09-20'],
  ]) {
    const points=[{date:first,value:0},{date:last,value:26}];
    assert.deepEqual(valuationChartPoints(points,interval),[points[0],{date:missing},points[1]]);
  }
  const daily=[{date:'2026-09-01',value:0},{date:'2026-09-02',value:null}];
  assert.deepEqual(valuationChartPoints(daily),daily);
  assert.deepEqual(valuationChartPoints([],7),[]);
});
const now=Date.parse('2026-09-07T00:00:00Z');
const quote={price:100,timestamp:now,sourceUpdatedAt:now};
test('missing actual SOPR stays unavailable even when the pool proxy exists; zero survives',()=>{
  const r=valuationRow({sopr:null,shielded_sopr:'3.2',nupl:'0',mvrv:null});
  assert.equal(r.sopr,null);assert.equal(r.soprSource,'unavailable');assert.equal(r.shieldedCostBasisRatio,3.2);assert.equal(r.nupl,0);assert.equal(r.mvrv,null);
  assert.equal(valuationRow({sopr:0}).soprSource,'transparent_spends');
});
test('freshness checks reject stale provider data, unknown source times and future quotes',()=>{
  assert.equal(quoteIsFresh(quote,now),true);
  for(const q of [{...quote,sourceUpdatedAt:now-301000},{...quote,sourceUpdatedAt:null},{...quote,timestamp:now+1},{...quote,price:NaN}]) assert.equal(quoteIsFresh(q,now),false);
  assert.equal(modeledPremium({date:'2026-09-01',realizedPrice:10},quote,now),null);
  assert.equal(modeledPremium({date:'2026-09-06',realizedPrice:10},quote,now),10);
});
test('daily price windows require consecutive calendar days; missing is not zero',()=>{
  const points=Array.from({length:365},(_,i)=>({date:new Date(now-(364-i)*86400000).toISOString(),priceUsd:100+i}));
  assert.equal(dailyMarketContext(points).ma200,364.5);
  assert.equal(dailyMarketContext(points).high365,464);
  const gaps=points.filter((_,i)=>i!==334);
  assert.equal(dailyMarketContext(gaps).change30d,null);
  assert.equal(dailyMarketContext(gaps).ma200,null);
  assert.equal(dailyMarketContext([]).price,null);
});
const csv='Category: All categories\n\nWeek,zcash: (Worldwide)\n2026-08-30,0\n2026-09-06,<1\n';
test('CSV preserves censored <1, real zero, and incomplete week',()=>{
  const p=parseZcashTrends(csv,'2026-09-07T00:00:00Z').points;
  assert.equal(p[0].value,0);assert.equal(p[0].partial,false);
  assert.equal(p[1].value,null);assert.equal(p[1].belowOne,true);assert.equal(p[1].partial,true);
});
test('reject comparison scales, bad values, gaps and duplicate weeks before DB writes',()=>{
  for(const invalid of [csv.replace('Worldwide)','Worldwide),bitcoin: (Worldwide)'),csv.replace(',0',',101'),csv.replace('2026-09-06','2026-08-30'),csv.replace('2026-08-30','2026-08-23')]) assert.throws(()=>parseZcashTrends(invalid,'2026-09-07T00:00:00Z'));
});
test('failed point import rolls back whole snapshot and releases connection',async()=>{
  const calls=[];const client={query:async(sql)=>{calls.push(sql);if(sql.startsWith('INSERT INTO search_interest_points'))throw new Error('write failed');return {rowCount:1};},release:()=>calls.push('released')};
  await assert.rejects(importSnapshot({connect:async()=>client},csv,'2026-09-07T00:00:00Z'));
  assert.deepEqual(calls.slice(-2),['ROLLBACK','released']);assert.ok(!calls.includes('COMMIT'));
});
test('reimporting identical values does not fabricate a fresher timestamp',async()=>{
  const calls=[];const client={query:async(sql)=>{calls.push(sql);return {rowCount:0};},release:()=>{}};
  const result=await importSnapshot({connect:async()=>client},csv,'2026-09-07T00:00:00Z');
  assert.equal(result.imported,false);assert.equal(calls.length,3);assert.ok(calls[1].includes('DO NOTHING'));
});
test('the price line and USD changes end at the fresh quote, not the 00:00 UTC sample',()=>{
  const { withLivePrice, livePriceChange } = m.exports;
  const at=Date.parse('2026-12-05T05:14:00Z');
  const live={price:840,timestamp:at,sourceUpdatedAt:at};
  const days=Array.from({length:95},(_,i)=>({date:new Date(Date.parse('2026-12-04T00:00:00Z')-(94-i)*86400000).toISOString().slice(0,10),priceUsd:500+i}));
  const plotted=withLivePrice(days,live,at+1000);
  assert.deepEqual(plotted.at(-1),{date:'2026-12-05',priceUsd:840,liveAt:at});
  assert.equal(plotted.length,96);
  // Stale quote, stale history, or a quote dated no later than the last sample add nothing.
  assert.equal(withLivePrice(days,live,at+301000).length,95);
  assert.equal(withLivePrice(days.slice(0,-5),live,at+1000).length,90);
  assert.equal(withLivePrice(days,{...live,timestamp:Date.parse('2026-12-04T23:00:00Z'),sourceUpdatedAt:Date.parse('2026-12-04T23:00:00Z')},Date.parse('2026-12-04T23:01:00Z')).length,95);
  const c30=livePriceChange(days,live,at+1000,30);
  assert.equal(c30.since,'2026-11-05');
  assert.equal(c30.change,(840/days.find(d=>d.date==='2026-11-05').priceUsd-1)*100);
  assert.equal(livePriceChange(days,live,at+301000,30),null);
  assert.equal(livePriceChange(days,live,at+1000,365),null,'missing comparison day is unavailable, not zero');
});
