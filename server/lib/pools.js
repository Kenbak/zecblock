'use strict';

// Shielded pools in launch order, from lib/pool-registry.json: the one place a
// pool is added. An upgrade that keeps the same pool adds a field to its entry
// there, not a new pool. server/tests/pool-registry.test.js fails on a retyped
// list and on a database CHECK that lacks a pool.
const { pools } = require('../../lib/pool-registry.json');

const POOL_IDS = Object.freeze(pools.map(pool => pool.id));
// Pools offered in public shielding and deshielding filters. Sprout has been
// closed to deposits since Canopy, so it is left out.
const FLOW_POOL_IDS = Object.freeze(pools.filter(pool => pool.publicFlows).map(pool => pool.id));

module.exports = { POOLS: Object.freeze(pools), POOL_IDS, FLOW_POOL_IDS };
