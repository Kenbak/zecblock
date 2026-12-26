const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { valuationRow } = require('../api/lib/valuation-values');
const { parseZcashTrends, importSnapshot } = require('../lib/google-trends');
const code = ts.transpileModule(fs.readFileSync('lib/valuation.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m = {exports:{}};new Function('module','exports',code)(m,m.exports);
const { dailyMarketContext, quoteIsFresh, modeledPremium, valuationChartPoints, marketHeat, heatBand } = m.exports;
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
  // MVRV and NUPL use the last completed day's modeled basis; SOPR and realized price get no live value.
  const modeled=withLivePrice(days.map(d=>({...d,realizedPrice:600,sopr:1})),live,at+1000).at(-1);
  assert.deepEqual(modeled,{date:'2026-12-05',priceUsd:840,liveAt:at,mvrv:1.4,nupl:1-600/840});
  assert.equal(modeled.mvrv,m.exports.modeledPremium({date:'2026-12-04',realizedPrice:600},live,at+1000));
  assert.ok(!('mvrv' in withLivePrice(days.map(d=>({...d,realizedPrice:null})),live,at+1000).at(-1)));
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

const heatDays=(n,at)=>Array.from({length:n},(_,i)=>({date:new Date(now-(n-i)*86400_000).toISOString().slice(0,10),soprSource:'transparent_spends',realizedPrice:100,...at(i)}));
const rising=n=>heatDays(n,i=>({priceUsd:100*1.01**i,mvrv:1.01**i,sopr:1+i/1000}));
test('market heat ranks each input in its own past year and uses the fresh quote',()=>{
  const points=heatDays(700,i=>({priceUsd:100+i%50,mvrv:(100+i%50)/100,sopr:1+(i%50)/1000}));
  const hot=marketHeat(points,{...quote,price:1000},now);
  assert.equal(hot.live,true);
  assert.deepEqual(hot.readings.map(r=>r.key),['costBasis','trend','spending']);
  assert.equal(hot.readings[0].value,10);
  assert.equal(hot.readings[0].percentile,100);assert.equal(hot.readings[1].percentile,100);
  const cold=marketHeat(points,{...quote,price:1},now);
  assert.equal(cold.readings[0].percentile,0);assert.equal(cold.readings[1].percentile,0);
  // The quote never changes the spending reading.
  assert.equal(cold.readings[2].percentile,hot.readings[2].percentile);
  assert.equal(marketHeat(points,{...quote,sourceUpdatedAt:now-301000},now).live,false);
  assert.ok(Number.isInteger(hot.monthAgo));
});
test('market heat is unavailable, never zero, when an input or a day is missing',()=>{
  const points=rising(700);
  assert.ok(marketHeat(points,null,now));
  assert.equal(marketHeat([],quote,now),null);
  assert.equal(marketHeat(points,quote,now+4*86400_000),null);
  assert.equal(marketHeat(points.filter((_,i)=>i!==600),quote,now),null);
  assert.equal(marketHeat(points.slice(-500),quote,now),null);
  for(const broken of [{sopr:null},{soprSource:'unavailable'},{mvrv:null},{priceUsd:null}]) assert.equal(marketHeat(points.map((p,i)=>i===650?{...p,...broken}:p),null,now),null);
  assert.equal(marketHeat(points.map((p,i)=>i===699?{...p,realizedPrice:null}:p),quote,now),null);
});
test('the four-year score needs its full window and never falls back to a shorter one',()=>{
  const points=rising(1700);
  assert.ok(marketHeat(points,null,now,1460));
  // 1,459 days before the last one, plus 199 for the first 200-day average.
  assert.ok(marketHeat(points.slice(-1659),null,now,1460));
  assert.equal(marketHeat(points.slice(-1658),null,now,1460),null);
  assert.ok(marketHeat(points.slice(-1658),null,now),'the one-year score is unaffected');
  assert.ok(marketHeat(points.slice(-564),null,now));
  assert.equal(marketHeat(points.slice(-563),null,now),null);
});
test('heat bands are equal 20-point steps',()=>{
  assert.deepEqual([0,19,20,39,40,59,60,79,80,100].map(heatBand),['Cold','Cold','Cool','Cool','Neutral','Neutral','Warm','Warm','Hot','Hot']);
});
