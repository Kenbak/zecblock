'use strict';

/**
 * Turns a failed sendrawtransaction into a stable public answer. The node's own
 * text never leaves the server: it is only matched here, against the messages of
 * Zakura (mempool, consensus and ZIP 317 errors) and zcashd-style nodes.
 *
 * A wallet must be able to tell three cases apart:
 *   409  the network already has this transaction, so it was sent
 *   400  the node examined it and refused it
 *   502  nobody knows: no answer, or the node failed before it could decide.
 *        The node keeps submitted transactions queued for a retry, so one that
 *        failed this way may still be accepted. Anything unrecognised is here too.
 */

const DESERIALIZATION_ERROR = -22;
const VERIFY_ERRORS = new Set([-25, -26]);

const UNCONFIRMED = { status: 502, code: 'broadcast-unconfirmed', error: 'Broadcast could not be confirmed. Check the transaction ID before sending it again.' };
const REJECTED = { status: 400, code: 'rejected', error: 'The node rejected this transaction.' };

// The node could not finish checking. Tested first: these arrive with the same RPC codes as refusals.
const UNDECIDED = /error in state service|state service could not answer|error downloading|was cancelled|timeout waiting for verification|asynchronous verification error|verification is not built|mempool is disabled|queue is full|already queued|transaction cooldown|input\/output error|unexpected error/i;

const ANSWERS = [
  [/already exists in mempool|already in mempool/i,
    { status: 409, code: 'already-in-mempool', error: 'This transaction is already in the mempool.' }],
  [/already in state|already in block ?chain|was committed to the best chain/i,
    { status: 409, code: 'already-mined', error: 'This transaction is already in a block.' }],
  [/greater than its expiry|has reached transaction expiry|tx-expir/i,
    { status: 400, code: 'expired', error: 'This transaction has expired.' }],
  [/consensus branch id/i,
    { status: 400, code: 'wrong-consensus-branch-id', error: 'This transaction was signed for a different network upgrade.' }],
  [/double-spend|inputs were spent|already spent some of its inputs|txn-mempool-conflict/i,
    { status: 400, code: 'inputs-spent', error: 'An input of this transaction is already spent.' }],
  // Zakura 1.11.1 answers a spent or unknown input at once, and stops waiting for an unknown parent after seven seconds.
  [/could not find transparent input|output never existed|missing transparent parent|spends missing outputs|missing inputs|missingorspent/i,
    { status: 400, code: 'inputs-not-found', error: 'An input of this transaction is unknown or already spent.' }],
  [/unpaid actions|below the minimum fee rate|too low a fee|pays a higher fee|insufficient fee/i,
    { status: 400, code: 'fee-too-low', error: 'The fee of this transaction is too low.' }],
  // Cached refusals and policy checks, which the node reports with its catch-all code.
  [/will be rejected from the mempool|transaction is non-standard/i, REJECTED],
];

const MALFORMED = { status: 400, code: 'malformed', error: 'This is not a valid serialized transaction.' };

const BROADCAST_ERROR_CODES = [...new Set([UNCONFIRMED, MALFORMED, ...ANSWERS.map(([, answer]) => answer)].map(answer => answer.code))];

function classifyBroadcastError(error) {
  if (!error?.nodeResponded) return UNCONFIRMED;
  if (error.rpcCode === DESERIALIZATION_ERROR) return MALFORMED;
  const message = String(error.message || '');
  if (UNDECIDED.test(message)) return UNCONFIRMED;
  const known = ANSWERS.find(([pattern]) => pattern.test(message));
  if (known) return known[1];
  return VERIFY_ERRORS.has(error.rpcCode) ? REJECTED : UNCONFIRMED;
}

module.exports = { classifyBroadcastError, BROADCAST_ERROR_CODES };
