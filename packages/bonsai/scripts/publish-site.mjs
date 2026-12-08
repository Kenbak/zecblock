// Copies the built package into the explorer's public folder:
//   public/wasm/bonsai/   the WebAssembly module (page and embed load it)
//   public/embed/         bonsai-try.js (the web component) and core.js
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const pkg = new URL('..', import.meta.url);
const pub = new URL('../../public/', pkg);
mkdirSync(new URL('wasm/bonsai/', pub), { recursive: true });
for (const f of ['bonsai.js', 'bonsai_bg.wasm', 'bonsai.d.ts']) cpSync(new URL(`wasm/${f}`, pkg), new URL(`wasm/bonsai/${f}`, pub));
mkdirSync(new URL('embed/', pub), { recursive: true });
cpSync(new URL('dist/core.js', pkg), new URL('embed/core.js', pub));
writeFileSync(new URL('embed/bonsai-try.js', pub), readFileSync(new URL('dist/element.js', pkg), 'utf8'));
console.log('copied wasm to public/wasm/bonsai and the widget to public/embed');
