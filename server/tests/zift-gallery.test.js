'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'../..');
function load(){
 const file=path.join(root,'components/ask/ZiftGallery.tsx'),m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));
 const base=m.require.bind(m),data=require('../../lib/ask/data');
 m.require=name=>name.endsWith('.module.css')?new Proxy({},{get:(_,k)=>k}):name==='@/lib/ask/contract'?require('../../lib/ask/contract'):name==='@/lib/ask/data'?data:name==='@/lib/ask/evidence'?{summarizeEvidence:data.summarizeEvidence,fetchEvidence:()=>{throw Error('no fetch in tests');}}:base(name);
 m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,file);
 return m.exports;
}
const {items,cardFor}=load();
const item=id=>items.find(entry=>entry.id===id);
test('balance cards show the latest stock and its change over the period',()=>{
 const evidence={unit:'ZEC',series:[{key:'orchard',label:'Orchard'},{key:'ironwood',label:'Ironwood'}],points:[{date:'2026-11-01',values:{orchard:'100000000000000',ironwood:'200000000000000'}},{date:'2026-12-01',values:{orchard:'90000000000000',ironwood:'250000000000000'}}]};
 const card=cardFor(item('balances'),evidence);
 assert.equal(card.value,'3.4M ZEC');assert.equal(card.caption,'+400K ZEC over 30 days');assert.deepEqual(card.lines,[[3000000,3400000]]);
});
test('chain rankings read one point per chain, largest first',()=>{
 const evidence={unit:'USD',dimension:'chain',series:[{key:'volume',label:'Volume'}],points:[{date:'btc',values:{volume:'1227272216'}},{date:'eth',values:{volume:'1778271946'}},{date:'sol',values:{volume:'0'}}]};
 const card=cardFor(item('chain-inflows'),evidence);
 assert.equal(card.value,'Ethereum');assert.deepEqual(card.bars.map(bar=>bar.label),['Ethereum','Bitcoin']);assert.match(card.caption,/\$17\.78M/);
});
test('an empty series has no card, so the gallery falls back to the description',()=>{
 assert.equal(cardFor(item('ironwood-balance'),{unit:'ZEC',series:[{key:'ironwood',label:'Ironwood'}],points:[]}),null);
});
