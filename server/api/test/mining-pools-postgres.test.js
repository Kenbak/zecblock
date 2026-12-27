const assert = require('node:assert/strict');
const test = require('node:test');
const { Client } = require('pg');
const { filteredBlocks, parseBlockFilters } = require('../lib/mining-software');
const { getPoolName, getPoolTag, getPoolTagSql } = require('../mining-pools');

test('PostgreSQL pool filters agree with attribution, counts and pagination', {
  skip: !process.env.MINING_TEST_DATABASE_URL,
}, async t => {
  const db = new Client({ connectionString: process.env.MINING_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  // Session-local fixtures only: never modify the connected database's tables.
  await db.query(`
    CREATE TEMP TABLE block_software_state(version int, ready boolean);
    INSERT INTO block_software_state VALUES(1,true);
    CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint,
      transaction_count int, size int, difficulty numeric, miner_address text,
      coinbase_hex text, total_fees bigint);
    CREATE TEMP TABLE block_software(height bigint, timestamp bigint, software text);
  `);
  const mine = 't1Yw8NGbPDs7fgpxzJ8gzCgurAQ8GFQBkk2';
  const via = 't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7';
  const funding = 't3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow';
  const hex = text => Buffer.from(text).toString('hex');
  const tag = '14f09fa6933a204d79736f6c6f706f6f6c2e636f6d';
  const sluicey = hex('Get Sluicey Yall sluicey.xyz');
  const fixtures = [
    [3431985, mine, '04f09fa693'],
    [3479731, mine, tag],
    [3479732, null, tag],
    [3479733, 'unknown', tag],
    [3479734, via, tag],
    [3479735, null, sluicey],
    [3479736, 'unknown', hex('solopool.org')],
    [3479737, null, `0${tag}0`],
    [3479738, null, `${tag}zz`],
    [3479739, funding, tag],
    [3479740, funding, null],
    [3479741, mine, sluicey],
    [3479742, null, tag.toUpperCase()],
    [3479743, null, sluicey + tag],
    [3512788, 't1Y2tYgDJnH4m1uQPDXxvXQSh1Jbun3AP22', hex('mined by KuPool')],
    [3512789, null, hex('mined by KuPool')],
    [3511796, 't1MqmXugaf5VSQvAVBhshK28S2kW762kNNH', hex('/molepool.com/')],
    [3511797, null, hex('/molepool.com/')],
    [3512636, null, hex('zecminingpool.com')],
    [3512289, 't1cQA9Rxn31tqHcgZzydrpDjgsQGmjpBgpB', '04f09f8cb8'],
    [3512346, 't1Na7ykQ6vE4CbxBPuUDUQx5n6aEWXu1VQq', ''],
    [3405273, 't1egMFNkP7EfkK25y8s4GeiMkEGnqcMnTb1', ''],
    [4484946, 'tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9', hex('Foundry Zcash Pool #PrivacyMatters')],
  ];
  for (const [height, address, coinbase] of fixtures) {
    await db.query(`INSERT INTO blocks VALUES($1::bigint,$1::bigint::text,1789134641,1,100,1,$2,$3,0)`, [height,address,coinbase]);
    await db.query(`INSERT INTO block_software VALUES($1,1789134641,'zebra')`, [height]);
    const { rows } = await db.query(`SELECT ${getPoolTagSql('coinbase_hex')} AS tag FROM blocks WHERE height=$1`, [height]);
    assert.equal(rows[0].tag, getPoolTag(coinbase));
  }
  for (const pool of ['MySoloPool', 'Sluicey Pool', 'ViaBTC', 'KuPool', 'Molepool', 'Mining Dutch', 'ZEC Mining Pool', 'Binance Pool', 'Foundry USA', 'unattributed']) {
    const expected = fixtures.filter(([,address,coinbase]) =>
      (getPoolName(address, coinbase) || 'unattributed') === pool).map(([height]) => height);
    for (const order of ['oldest', 'newest']) {
      const wanted = expected.toSorted((a,b) => order === 'oldest' ? a-b : b-a);
      const seen = [];
      let cursor = null;
      do {
        const result = await filteredBlocks(db, parseBlockFilters({pool, order}), {limit:2,cursor,direction:'next'});
        assert.equal(result.pagination.total, wanted.length, `${pool}: total`);
        seen.push(...result.blocks.map(b => Number(b.height)));
        cursor = result.pagination.hasNext ? result.pagination.nextCursor : null;
        assert.ok(seen.length <= wanted.length, 'pagination advances without duplicates');
      } while (cursor !== null);
      assert.deepEqual(seen, wanted, `${pool}: ${order}`);
    }
  }
  const bounded = await filteredBlocks(db, parseBlockFilters({pool:'MySoloPool',min_height:'3431985',max_height:'3479731'}), {limit:10,cursor:null,direction:'next'});
  assert.deepEqual(bounded.blocks.map(b => Number(b.height)), [3479731,3431985]);
});

// Tips that leave the fixtures all recent, half settled and all settled.
for (const tipOffset of [null, 1018, 5000]) test(`Pool listings sort, page both ways and count like a plain filter (tip +${tipOffset})`, {
  skip: !process.env.MINING_TEST_DATABASE_URL,
}, async t => {
  const db = new Client({ connectionString: process.env.MINING_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query(`
    CREATE TEMP TABLE block_software_state(version int, ready boolean);
    INSERT INTO block_software_state VALUES(1,true);
    CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint,
      transaction_count int, size int, difficulty numeric, miner_address text,
      coinbase_hex text, total_fees bigint);
    CREATE TEMP TABLE block_software(height integer PRIMARY KEY, timestamp bigint, software text);
  `);
  const hex = text => Buffer.from(text).toString('hex');
  const via = 't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7';
  // Every third block is Molepool by tag, the next one ViaBTC by address, the
  // last unattributed. Transaction counts repeat so height has to break ties.
  const fixtures = Array.from({ length: 36 }, (_, i) => ({
    height: 3600000 + i,
    time: 1789134641 + i * 25 + (i % 5) * 3,
    txs: i % 4,
    size: 100 + (i % 5) * 10,
    software: i % 2 ? 'zebra' : 'zakura',
    fees: i % 7 === 0 ? null : (i % 6) * 1000,
    address: i % 3 === 1 ? via : null,
    coinbase: i % 3 === 0 ? hex('/molepool.com/') : i % 3 === 1 ? hex('/molepool.com/') : null,
  }));
  for (const b of fixtures) {
    await db.query("INSERT INTO blocks VALUES($1::bigint,$1::bigint::text,$2,$3,$7,1,$4,$5,$6)", [b.height, b.time, b.txs, b.address, b.coinbase, b.fees, b.size]);
    await db.query("INSERT INTO block_software VALUES($1,$2,$3)", [b.height, b.time, b.software]);
  }
  if (tipOffset !== null) {
    // Another pool's block, so no listing below changes.
    await db.query("INSERT INTO blocks VALUES($1::bigint,'tip',1789999999,1,100,1,'t1YSX1LYDGQc64LqS67HhbXVAepDjTZLmxD',NULL,0)", [3600000 + tipOffset]);
    await db.query("INSERT INTO block_software VALUES($1,1789999999,'zebra')", [3600000 + tipOffset]);
  }
  const times = new Map(fixtures.map(b => [b.height, b.time]));
  const value = {
    txs: b => b.txs, size: b => b.size, fees: b => b.fees,
    interval: b => times.has(b.height - 1) ? b.time - times.get(b.height - 1) : null,
  };
  for (const pool of ['Molepool', 'ViaBTC', 'unattributed']) {
    const mine = fixtures.filter(b => (getPoolName(b.address, b.coinbase) || 'unattributed') === pool);
    assert.equal(mine.length, 12);
    for (const metric of Object.keys(value)) for (const direction of ['asc', 'desc']) {
      const label = `${pool} ${metric}_${direction}`;
      const sign = direction === 'asc' ? 1 : -1;
      const wanted = mine.toSorted((a, b) => {
        const [x, y] = [value[metric](a), value[metric](b)];
        if ((x === null) !== (y === null)) return x === null ? 1 : -1; // Unavailable last.
        return sign * ((x ?? 0) - (y ?? 0) || a.height - b.height);
      }).map(b => b.height);
      const filters = parseBlockFilters({ pool, order: `${metric}_${direction}` });
      const get = (cursor, direction) => filteredBlocks(db, filters, { limit: 5, cursor, direction });
      const pages = [await get(null, 'next')];
      while (pages.at(-1).pagination.hasNext) pages.push(await get(pages.at(-1).pagination.nextCursor, 'next'));
      const heights = page => page.blocks.map(b => Number(b.height));
      assert.deepEqual(pages.flatMap(heights), wanted, label);
      for (const page of pages) assert.equal(page.pagination.total, 12, `${label}: total`);
      assert.deepEqual(heights(await get(pages[1].pagination.prevCursor, 'prev')), heights(pages[0]), `${label}: back`);
    }
  }
  const listing = async query => {
    const { blocks, pagination } = await filteredBlocks(db, parseBlockFilters({ order: 'oldest', ...query }), { limit: 25, cursor: null, direction: 'next' });
    assert.equal(pagination.total, blocks.length);
    return blocks.map(b => Number(b.height));
  };
  const molepool = fixtures.filter(b => b.height % 3 === 0);
  const slow = molepool.filter(b => value.interval(b) >= 28).map(b => b.height);
  assert.equal(slow.length, 9);
  assert.deepEqual(await listing({ pool: 'Molepool', min_interval: '28' }), slow);
  const mixed = molepool.filter(b => b.software === 'zebra' && b.txs >= 1 && b.height <= 3600030).map(b => b.height);
  assert.ok(mixed.length > 0 && mixed.length < molepool.length);
  assert.deepEqual(await listing({ pool: 'Molepool', software: 'zebra', min_txs: '1', max_height: '3600030', from: '2026-09-11', to: '2026-09-12' }), mixed);
  // Unattributed blocks with a filter take their own path: page through them too.
  const loose = fixtures.filter(b => b.height % 3 === 2 && b.txs >= 1).toSorted((a, b) => b.txs - a.txs || b.height - a.height).map(b => b.height);
  const looseFilters = parseBlockFilters({ pool: 'unattributed', min_txs: '1', order: 'txs_desc' });
  const loosePage = (cursor, direction) => filteredBlocks(db, looseFilters, { limit: 4, cursor, direction });
  const [one, two] = [await loosePage(null, 'next'), await loosePage(loose[3], 'next')];
  assert.deepEqual([...one.blocks, ...two.blocks].map(b => Number(b.height)), loose.slice(0, 8));
  assert.deepEqual([one.pagination.total, two.pagination.total], [loose.length, loose.length]);
  assert.deepEqual((await loosePage(loose[4], 'prev')).blocks, one.blocks);
  const marked = fixtures.filter(b => b.height % 3 === 2 && b.software === 'zebra').map(b => b.height);
  assert.deepEqual(await listing({ pool: 'unattributed', software: 'zebra', from: '2026-09-11' }), marked);
  await assert.rejects(filteredBlocks(db, parseBlockFilters({ pool: 'Molepool', order: 'txs_asc' }), { limit: 5, cursor: 1, direction: 'next' }), /cursor block/);
});

test('A new tagged block counts at once, and a failed first load is retried', {
  skip: !process.env.MINING_TEST_DATABASE_URL,
}, async t => {
  const client = new Client({ connectionString: process.env.MINING_TEST_DATABASE_URL });
  await client.connect();
  t.after(() => client.end());
  await client.query(`
    CREATE TEMP TABLE block_software_state(version int, ready boolean);
    INSERT INTO block_software_state VALUES(1,true);
    CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint,
      transaction_count int, size int, difficulty numeric, miner_address text,
      coinbase_hex text, total_fees bigint);
    CREATE TEMP TABLE block_software(height integer PRIMARY KEY, timestamp bigint, software text);
  `);
  const add = async (height, marker) => {
    await client.query("INSERT INTO blocks VALUES($1::bigint,$1::bigint::text,1789134641,1,100,1,NULL,$2,0)", [height, marker && Buffer.from(marker).toString('hex')]);
    await client.query("INSERT INTO block_software VALUES($1,1789134641,'zebra')", [height]);
  };
  await add(1, '/molepool.com/');
  await add(2, null);
  await add(3000, '/molepool.com/');
  let failures = 1;
  const db = { query: (sql, values) => sql.includes('array_agg') && failures-- > 0 ? Promise.reject(new Error('timeout')) : client.query(sql, values) };
  const list = async pool => {
    const { blocks, pagination } = await filteredBlocks(db, parseBlockFilters({ pool }), { limit: 25, cursor: null, direction: 'next' });
    assert.equal(pagination.total, blocks.length);
    return blocks.map(b => Number(b.height));
  };
  await assert.rejects(list('Molepool'), /timeout/);
  assert.deepEqual(await list('Molepool'), [3000, 1]);
  assert.deepEqual(await list('unattributed'), [2]);
  await add(3001, '/molepool.com/');
  await add(3002, 'someone else');
  assert.deepEqual(await list('Molepool'), [3001, 3000, 1]);
  assert.deepEqual(await list('unattributed'), [3002, 2]);
  // A reorg swaps the tip block.
  await client.query("UPDATE blocks SET coinbase_hex=NULL WHERE height=3001");
  assert.deepEqual(await list('Molepool'), [3000, 1]);
  assert.deepEqual(await list('unattributed'), [3002, 3001, 2]);
});

test('Tag SQL checks for the marker before the slower pattern', () => {
  const sql = getPoolTagSql('b.coinbase_hex');
  assert.equal(sql.match(/ WHEN lower\(b\.coinbase_hex\) LIKE '%[0-9a-f]+%' AND b\.coinbase_hex ~\* /g).length, sql.match(/~\*/g).length);
});
