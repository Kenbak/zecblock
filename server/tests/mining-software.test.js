const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyMiningSoftware } = require("../../lib/mining-software");
const { parseBlockFilters } = require("../api/lib/mining-software");
const hex = (text) => Buffer.from(text).toString("hex");
const fixtures = [
  [null, "missing"],
  ["", "unknown"],
  ["0", "missing"],
  ["zz", "missing"],
  ["00ff", "unknown"],
  [hex("🦓"), "zebra"],
  [hex("🌸"), "zakura"],
  [hex("/ZEBRA:v6.0.0-rc.0/"), "zebra"],
  [hex("/zcashd:5.0.0/"), "other"],
  [hex("🦓🌸"), "conflicting"],
  [hex("🌸/Zebra:6.0.0/"), "conflicting"],
  [hex("/Zebra:6.0.0/Zakura:1.0.0/"), "conflicting"],
  ["0f09fa6930", "unknown"],
  [hex("Zebra pool"), "unknown"],
  [hex("🦓/Zebra:6.0.0/"), "zebra"],
  [hex("/Zakura 1.0/"), "zakura"],
];
test("coinbase classifier handles byte boundaries, malformed data and contradictory markers", () => {
  for (const [value, expected] of fixtures)
    assert.equal(classifyMiningSoftware(value), expected, String(value));
});
test("block filters validate date, height, software, pool and sorting", () => {
  assert.deepEqual(
    parseBlockFilters({
      software: "zebra",
      from: "2026-09-01",
      to: "2026-09-01",
      min_height: "0",
    }),
    {
      software: "zebra",
      poolName: "all",
      order: "newest",
      start: 1788220800,
      end: 1788307200,
      min: 0,
      max: null,
      metrics: {},
    },
  );
  for (const q of [
    { software: "pretend" },
    { pool: "pretend" },
    { order: "fees" },
    { from: "2026-02-30" },
    { from: "2026-09-02", to: "2026-09-01" },
    { min_height: "5", max_height: "4" },
    { max_height: "1;DELETE" },
    { min_height: "-1" },
  ])
    assert.throws(() => parseBlockFilters(q));
});
module.exports = { fixtures };

test('metric filters preserve zatoshi precision and reject invalid ranges', () => {
 assert.deepEqual(parseBlockFilters({min_fees:'0.00000001',max_fees:'1.23456789',min_interval:'120',max_size:'100000',max_txs:'1'}).metrics,{min_interval:120,max_size:100000,min_fees:'1',max_fees:'123456789',max_txs:1});
 for(const query of [{min_fees:'0.000000001'},{min_fees:'1e3'},{min_size:'-1'},{min_txs:['2']},{min_interval:'300',max_interval:'120'},{min_fees:'2',max_fees:'1'},{min_size:'2147483648'}])assert.throws(()=>parseBlockFilters(query));
});

test('block range errors identify the excessive field and keep the API limit inclusive', () => {
  for (const field of ['min_height', 'max_interval', 'min_size', 'max_txs', 'min_fees']) {
    const fees = field === 'min_fees';
    parseBlockFilters({ [field]: fees ? '21000000' : '2147483647' });
    assert.throws(() => parseBlockFilters({ [field]: fees ? '21000000.00000001' : '2147483648' }),
      error => error.status === 400 && error.field === field && /too large/.test(error.message));
  }
  assert.throws(() => parseBlockFilters({ max_fees: '100000000.5' }), /max_fees is too large/);
});
