'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyBroadcastError, BROADCAST_ERROR_CODES } = require('../lib/broadcast-errors');

const node = (rpcCode, message) => classifyBroadcastError(Object.assign(new Error(message), { nodeResponded: true, rpcCode }));
const TIP = 'the transaction will be rejected from the mempool until the next chain tip block: ';
const EFFECTS = 'any transaction with the same effects will be rejected from the mempool until the next chain tip block: ';

// Messages of Zakura 1.10.0. The first three were read from our mainnet node on 2026-12-23.
const CASES = [
  [-1, 'transaction already exists in mempool', 409, 'already-in-mempool'],
  [-25, 'failed to validate tx: WtxId("private"), error: transaction is already in state', 409, 'already-mined'],
  [-22, 'parse error: bad tx header', 400, 'malformed'],
  [-1, 'any transaction with the same effects will be rejected from the mempool until a chain reset: transaction was committed to the best chain', 409, 'already-mined'],
  [-1, 'any transaction with the same effects will be rejected from the mempool until a chain reset: best chain tip has reached transaction expiry height', 400, 'expired'],
  [-25, 'transaction did not pass consensus validation: transaction must not be mined at a block Height(5) greater than its expiry Height(4), failing transaction ab', 400, 'expired'],
  [-25, 'transaction did not pass consensus validation: transaction uses an incorrect consensus branch id', 400, 'wrong-consensus-branch-id'],
  [-25, 'transaction did not pass consensus validation: could not contextually validate transaction on best chain: ironwood double-spend: duplicate nullifier: X', 400, 'inputs-spent'],
  [-25, `${EFFECTS}transaction rejected because another transaction in the mempool has already spent some of its inputs`, 400, 'inputs-spent'],
  [-1, 'any transaction with the same effects will be rejected from the mempool until a chain reset: transaction inputs were spent, or nullifiers were revealed, in the best chain', 400, 'inputs-spent'],
  [-25, 'transaction did not pass consensus validation: could not find transparent input UTXO in the best chain or mempool', 400, 'inputs-not-found'],
  // Zakura 1.11.1: the first does not say which of the two it is, so it is not inputs-spent.
  [-25, 'transaction not accepted: a transparent input is already spent in the best chain, or its output never existed', 400, 'inputs-not-found'],
  [-25, 'verification cancelled after waiting for a missing transparent parent', 400, 'inputs-not-found'],
  [-25, 'transaction did not pass consensus validation: failed to verify ZIP-317 transaction rules, transaction was not inserted to mempool: Unpaid actions is higher than the limit', 400, 'fee-too-low'],
  [-1, `${TIP}transaction did not pass consensus validation: Sapling proof or signature verification failed`, 400, 'rejected'],
  [-25, 'transaction did not pass consensus validation: adding to the sapling pool is disabled after NU8', 400, 'rejected'],
  // The node answered without deciding: never a refusal.
  [-25, 'failed to validate tx: WtxId("private"), error: error in state service: closed', 502, 'broadcast-unconfirmed'],
  [-25, 'transaction did not pass consensus validation: the state service could not answer an input lookup: timeout', 502, 'broadcast-unconfirmed'],
  [-25, 'timeout waiting for verification result', 502, 'broadcast-unconfirmed'],
  [-25, 'transaction download / verification was cancelled', 502, 'broadcast-unconfirmed'],
  [-1, 'transaction dropped because the queue is full', 502, 'broadcast-unconfirmed'],
  [-1, 'transaction dropped because it is already queued for download', 502, 'broadcast-unconfirmed'],
  [-1, 'mempool is disabled since synchronization is behind the chain tip', 502, 'broadcast-unconfirmed'],
  [-1, 'something this code has never seen', 502, 'broadcast-unconfirmed'],
];

test('node answers map to a stable status and code', () => {
  for (const [rpcCode, message, status, code] of CASES) {
    const answer = node(rpcCode, message);
    assert.deepEqual([answer.status, answer.code], [status, code], message);
    assert.ok(BROADCAST_ERROR_CODES.includes(answer.code));
    assert.ok(!message.includes(answer.error), 'the node text must not be passed through');
  }
});

test('no answer from the node is never a refusal, whatever the message says', () => {
  assert.equal(classifyBroadcastError(new Error('RPC timeout')).status, 502);
  assert.equal(classifyBroadcastError(new Error('already exists in mempool')).status, 502);
  assert.equal(classifyBroadcastError(undefined).status, 502);
});
