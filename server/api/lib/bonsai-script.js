/**
 * Decode a post-quantum (Bonsai, NU8) input script for display.
 *
 * Draft ZIP (zcash/zips#1518): the input script pushes the arguments
 * (signatures), then the spend body as its last push. A single-key body is
 * `0x28 ‖ pk[40] ‖ OP_CHECKPQSIG`; k-of-n multisig chains OP_CHECKPQSIG and
 * OP_CHECKPQSIGADD and ends with `<k> OP_NUMEQUAL`. This is a display decoder,
 * not a validator: anything it does not recognise comes back as `unknown`.
 */
const OP_CHECKPQSIG = 0xba;
const OP_CHECKPQSIGVERIFY = 0xbb;
const OP_CHECKPQSIGADD = 0xbc;
const OP_NUMEQUAL = 0x9c;
const PUBLIC_KEY_BYTES = 40;

/** Split a script into its data pushes and opcodes. Throws on truncation. */
function parsePushes(buf) {
  const items = [];
  let i = 0;
  while (i < buf.length) {
    const op = buf[i++];
    let len = null;
    if (op >= 0x01 && op <= 0x4b) len = op;
    else if (op === 0x4c) { len = buf[i]; i += 1; }
    else if (op === 0x4d) { len = buf.readUInt16LE(i); i += 2; }
    else if (op === 0x4e) { len = buf.readUInt32LE(i); i += 4; }
    if (len === null) { items.push({ op }); continue; }
    if (i + len > buf.length) throw new Error('truncated push');
    items.push({ data: buf.subarray(i, i + len) });
    i += len;
  }
  return items;
}

function smallInt(op) {
  if (op === 0x00) return 0;
  if (op >= 0x51 && op <= 0x60) return op - 0x50;
  return null;
}

function decodeBody(body) {
  const items = parsePushes(body);
  const publicKeys = items.filter(it => it.data && it.data.length === PUBLIC_KEY_BYTES).map(it => it.data.toString('hex'));
  const checks = items.filter(it => [OP_CHECKPQSIG, OP_CHECKPQSIGVERIFY, OP_CHECKPQSIGADD].includes(it.op)).length;
  if (publicKeys.length === 1 && items.length === 2 && items[1].op === OP_CHECKPQSIG) {
    return { kind: 'single', threshold: 1, publicKeys };
  }
  const last = items.at(-1);
  if (publicKeys.length > 1 && last?.op === OP_NUMEQUAL && items.some(it => it.op === OP_CHECKPQSIGADD)) {
    const before = items.at(-2);
    const threshold = before?.op !== undefined ? smallInt(before.op)
      : before?.data && before.data.length === 1 ? before.data[0] : null;
    return { kind: 'multisig', threshold, publicKeys };
  }
  return { kind: 'unknown', threshold: null, publicKeys, checks };
}

/**
 * @param {string} hex  The input script (pqvin[].scriptSig.hex).
 * @returns {{kind: string, threshold: number|null, publicKeys: string[],
 *   signatureBytes: number[], scriptBytes: number, bodyBytes: number}|null}
 */
function decodeBonsaiInputScript(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]*$/i.test(hex) || hex.length % 2) return null;
  try {
    const script = Buffer.from(hex, 'hex');
    const pushes = parsePushes(script);
    const body = pushes.at(-1)?.data;
    if (!body) return null;
    const decoded = decodeBody(body);
    const args = pushes.slice(0, -1);
    return {
      ...decoded,
      // Empty pushes are absent signatures in a k-of-n spend.
      signatureBytes: args.filter(a => a.data && a.data.length > 0).map(a => a.data.length),
      scriptBytes: script.length,
      bodyBytes: body.length,
    };
  } catch {
    return null;
  }
}

module.exports = { decodeBonsaiInputScript };
