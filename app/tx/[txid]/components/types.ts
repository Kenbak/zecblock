export interface BridgeData {
  direction: 'entry' | 'exit';
  sourceChain: string;
  sourceToken: string;
  sourceAmount: number | null;
  destChain: string;
  destToken: string;
  destAmount: number | null;
  otherChain: string;
  otherToken: string;
  otherAmount: number;
  otherAmountUsd: number;
  otherTxHash: string | null;
  explorerUrl: string | null;
  swapTimestamp: string;
  zecAmount?: number;
  zecAddress?: string | null;
  /** Cross-chain venue that reported the swap; absent on older responses (NEAR). */
  venue?: 'near' | 'maya' | 'thorchain';
}

export interface TransactionData {
  txid: string;
  status?: 'confirmed' | 'stale' | 'unknown';
  isCanonical?: boolean;
  blockHeight: number;
  blockHash: string;
  timestamp: number;
  confirmations: number;
  /** Observed mempool-to-block wait at ZecBlock's nodes; null when not recorded. */
  confirmationWait?: import('@/lib/confirmation-waits').TransactionWait | null;
  inputs: any[];
  outputs: any[];
  totalInput: number;
  totalInputZat?: string | null;
  totalOutput: number;
  totalOutputZat?: string | null;
  /** Null when the indexer couldn't determine it; never treat as zero. */
  fee: number | null;
  feeZat?: string | null;
  /**
   * ZIP 233 amount removed from circulation (NU8), integer zatoshis. Not an
   * output and not part of the fee. Null when not recorded (before v7, or
   * indexed before the column existed); never treat null as zero.
   */
  zip233AmountZat?: string | null;
  size: number;
  version: number;
  locktime: number;
  expiryHeight: number | null;
  saplingSpendCount: number;
  saplingOutputCount: number;
  hasShieldedData: boolean;
  /** At least one Sprout JoinSplit. */
  hasSprout?: boolean;
  isCoinbase?: boolean;
  orchardActions?: number;
  ironwoodActions?: number;
  valueBalance?: number;
  valueBalanceZat?: string | null;
  valueBalanceSapling?: number;
  valueBalanceSaplingZat?: string | null;
  valueBalanceOrchard?: number;
  valueBalanceOrchardZat?: string | null;
  valueBalanceIronwood?: number;
  valueBalanceIronwoodZat?: string | null;
  /** Sprout JoinSplits' sum(vpub_new) - sum(vpub_old); positive leaves Sprout. */
  valueBalanceSprout?: number;
  valueBalanceSproutZat?: string | null;
  bindingSig?: string;
  bindingSigSapling?: string;
  finality?: string | null;
  bridge?: BridgeData | null;
  bridges?: BridgeData[];
  stakingAction?: {
    type: string;
    bondKey: string | null;
    delegatee: string | null;
    amountZats: number | null;
    amountZat?: string | null;
    amountZec: number | null;
  } | null;
  coinbaseHex?: string | null;
  coinbaseText?: string | null;
  zip318?: {
    compliant: boolean;
    checks: number;
    denomination: boolean;
    matchedDenomination: number | null;
    correctActions: boolean;
    orchardActions: number;
    ironwoodActions: number;
    anchorCompliant: boolean;
  } | null;
}

export type TxType =
  | 'COINBASE'
  | 'MIGRATION'
  | 'SPROUT'
  | 'IRONWOOD'
  | 'ORCHARD'
  | 'SHIELDED'
  | 'SHIELDING'
  | 'UNSHIELDING'
  | 'MIXED'
  | 'BONSAI'
  | 'REGULAR';

export type LookupState = 'available' | 'missing' | 'unavailable' | null;

/** `/v1/hub/queue/:txid` while a zero-indexer hub holds the transaction. */
export interface HubQueueState {
  tipHeight: number | null;
  nextFlushHeight: number | null;
  flushIntervalBlocks: number;
  /** The hub stopped reporting it: the batch is out, not yet seen on chain. */
  published: boolean;
}

export type ActiveTab = 'summary' | 'io' | 'raw';

export interface TxClassification {
  isCoinbase: boolean;
  hasIronwood: boolean;
  hasOrchard: boolean;
  hasSapling: boolean;
  hasSprout: boolean;
  hasTransparentInputs: boolean;
  hasTransparentOutputs: boolean;
  hasTransparent: boolean;
  hasShielded: boolean;
  hasSaplingSpends: boolean;
  hasSaplingOutputs: boolean;
  valueBalance: number;
  isShielding: boolean;
  isUnshielding: boolean;
  migrationSourcePool: 'Orchard' | 'Sapling' | 'Sprout' | null;
  migrationDestPool: 'Ironwood' | 'Sapling' | null;
  isMigration: boolean;
  txType: TxType;
  /** Post-quantum (Bonsai) transparent coins spent or created (draft NU8). */
  hasBonsai: boolean;
  bonsaiInputValue: number;
  bonsaiOutputValue: number;
  /**
   * Which way value crosses the Bonsai boundary: 'into' Bonsai coins (from
   * legacy t, a shielded pool or a block reward), 'out' of them, or 'within'
   * when Bonsai coins are both spent and created. Null without Bonsai.
   */
  bonsaiFlow: 'into' | 'out' | 'within' | null;
  allBridges: BridgeData[];
  bridgeOutputAddresses: Map<string, BridgeData>;
}

export interface RawTxData {
  hex: string;
  decoded: any;
}
