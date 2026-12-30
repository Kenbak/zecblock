"""Published open-data tables, read from reviewed views.

Transparent inputs and outputs carry the public addresses written in their
scripts. Per-address summaries, venue-level swap records, reviewed labels and
privacy linkage output are deliberately absent. Add a table here only after
deciding it should be downloadable in bulk.

Bump a table's `version` whenever its definition or column meaning changes; that
forces its partitions to be rebuilt and tells consumers the meaning moved.

Column types: i64, bool, str, date, or dec:<scale> for exact decimals.
"""
from dataclasses import dataclass
from typing import Optional

ZAT = 'zatoshis'
UNIX = 'Unix seconds UTC'
COUNT = 'count'
HASH = 'hex'
ADDR = 'payout address'
DAY = 'UTC date'


@dataclass(frozen=True)
class Dataset:
    id: str
    view: str
    title: str
    description: str
    columns: tuple
    key: tuple
    version: int = 1
    # Set for block-height partitioned tables; otherwise the table is one file.
    bucket: Optional[int] = None
    # dataset_coverage row guarding this view; None means core coverage only.
    coverage: Optional[str] = None
    # Upper bound for single-file tables, and whether it uses the delayed cutoff.
    date_column: Optional[str] = None
    # Read in disjoint date windows from this start (rows before it in one more
    # window), for views that exceed the reader's temporary-file limit whole.
    date_window_start: Optional[str] = None
    date_window_days: Optional[int] = None
    time_column: Optional[str] = None
    delayed: bool = False
    # Every height in range must have exactly one row.
    one_per_height: bool = False
    # Row count must equal the block transaction totals minus coinbase.
    reconcile_transactions: bool = False
    unique: bool = True
    # Rows can be revised without changing their count, so finished buckets are
    # read again on every run instead of being reused.
    revisable: bool = False
    # transparent_counts_query column that every read must match exactly. It also
    # replaces the full recount when deciding whether a finished bucket is reused.
    count_column: Optional[str] = None
    # Name of the function in open_data.BUILDERS that writes this table, for
    # tables that are computed rather than read row by row from one view.
    builder: Optional[str] = None
    # Read and write a bucket this many blocks at a time, for tables whose busiest
    # buckets hold millions of rows. The key must start with height.
    read_blocks: Optional[int] = None
    # Key columns allowed to be NULL (still part of the uniqueness check).
    nullable_keys: tuple = ()

    @property
    def names(self):
        return [column[0] for column in self.columns]


DATASETS = (
    Dataset('blocks', 'blocks_query', 'Blocks',
            'Canonical blocks. Transaction counts include coinbase; miner is a payout address.',
            (('height', 'i64', 'block'), ('hash', 'str', HASH), ('timestamp', 'i64', UNIX),
             ('miner', 'str', ADDR), ('transactions', 'i64', COUNT), ('bytes', 'i64', 'bytes'), ('fees', 'i64', ZAT)),
            ('height',), bucket=50_000, one_per_height=True),
    Dataset('transactions', 'transactions_query', 'Transactions',
            'Confirmed non-coinbase transactions. Component flags do not reveal private payments. orchard_actions and '
            'ironwood_actions count shielded actions; an action can be padding, so never read them as payments. inputs '
            'and outputs count transparent inputs and outputs. expiry_height is NULL before Overwinter (height 347500).',
            (('txid', 'str', HASH), ('height', 'i64', 'block'), ('timestamp', 'i64', UNIX), ('miner', 'str', ADDR),
             ('shielded', 'bool', 'flag'), ('orchard', 'bool', 'flag'), ('ironwood', 'bool', 'flag'),
             ('sapling', 'bool', 'flag'), ('bytes', 'i64', 'bytes'), ('fees', 'i64', ZAT),
             ('orchard_actions', 'i64', COUNT), ('ironwood_actions', 'i64', COUNT), ('version', 'i64', 'enum'),
             ('expiry_height', 'i64', 'block'), ('inputs', 'i64', COUNT), ('outputs', 'i64', COUNT),
             ('sapling_spends', 'i64', COUNT), ('sapling_outputs', 'i64', COUNT), ('sprout_joinsplits', 'i64', COUNT)),
            ('txid',), version=3, bucket=50_000, reconcile_transactions=True),
    Dataset('transparent_outputs', 'transparent_outputs_query', 'Transparent outputs',
            'Every transparent output, coinbase included. address is NULL when the script has no address, such as '
            'pay-to-public-key and data outputs. An output is spent when transparent_inputs has a row whose prev_txid '
            'and prev_output_index name it.',
            (('txid', 'str', HASH), ('output_index', 'i64', 'index'), ('height', 'i64', 'block'),
             ('timestamp', 'i64', UNIX), ('address', 'str', 'address'), ('value', 'i64', ZAT),
             ('script_type', 'str', 'enum'), ('coinbase', 'bool', 'flag')),
            ('height', 'txid', 'output_index'), bucket=10_000, read_blocks=1_000,
            coverage='transparent_outputs', count_column='outputs'),
    Dataset('transparent_inputs', 'transparent_inputs_query', 'Transparent inputs',
            'Every transparent input, with the output it spends. value and address are those of the spent output. '
            'Coinbase inputs are absent because they spend nothing.',
            (('txid', 'str', HASH), ('input_index', 'i64', 'index'), ('height', 'i64', 'block'),
             ('timestamp', 'i64', UNIX), ('prev_txid', 'str', HASH), ('prev_output_index', 'i64', 'index'),
             ('address', 'str', 'address'), ('value', 'i64', ZAT)),
            ('height', 'txid', 'input_index'), bucket=10_000, read_blocks=1_000,
            coverage='transparent_inputs', count_column='inputs'),
    Dataset('flows', 'flows_query', 'Public pool flows',
            'Public shielding and deshielding boundary observations. direction is shield or deshield; pool is sprout, '
            'sapling, orchard, ironwood or mixed. Historical completeness is unverified.',
            (('txid', 'str', HASH), ('height', 'i64', 'block'), ('timestamp', 'i64', UNIX), ('direction', 'str', 'enum'),
             ('pool', 'str', 'enum'), ('amount', 'i64', ZAT)),
            ('height', 'txid', 'direction', 'pool', 'amount'), bucket=50_000, unique=False),
    Dataset('issuance', 'issuance_query', 'Block issuance',
            'Consensus block subsidy and its allocation per canonical block. subsidy = miner_subsidy + founders + '
            'funding_streams + lockbox. NULL means the schedule value is unavailable for that height, never zero.',
            (('height', 'i64', 'block'), ('hash', 'str', HASH), ('timestamp', 'i64', UNIX), ('subsidy', 'i64', ZAT),
             ('miner_subsidy', 'i64', ZAT), ('founders', 'i64', ZAT), ('funding_streams', 'i64', ZAT),
             ('lockbox', 'i64', ZAT), ('lockbox_disbursed', 'i64', ZAT), ('fees', 'i64', ZAT)),
            ('height',), bucket=50_000, one_per_height=True),
    Dataset('pool_balances', 'block_pool_changes_query', 'Pool balances per block',
            'Balance of every value pool after each canonical block, added up from the transactions themselves and '
            "checked against the node's own balance wherever ZecBlock recorded one. transparent_unaddressed is the part "
            'of transparent held by scripts that have no address. lockbox is computed from the issuance schedule up to '
            'height 3543404; after it, lockbox and fdldf are the balances the node reported, and NULL where none was '
            'recorded.',
            (('height', 'i64', 'block'), ('hash', 'str', HASH), ('timestamp', 'i64', UNIX), ('transparent', 'i64', ZAT),
             ('transparent_unaddressed', 'i64', ZAT), ('sprout', 'i64', ZAT), ('sapling', 'i64', ZAT),
             ('orchard', 'i64', ZAT), ('ironwood', 'i64', ZAT), ('lockbox', 'i64', ZAT), ('fdldf', 'i64', ZAT)),
            ('height',), bucket=50_000, read_blocks=5_000, coverage='value_pools_daily', one_per_height=True,
            builder='pool_balances'),
    Dataset('address_balances', 'addresses_query', 'Transparent address balances',
            'Every transparent address that holds ZEC at the snapshot block, post-quantum (tu1) addresses included. '
            'Each release replaces the table. The balances add up to transparent minus transparent_unaddressed in '
            'pool_balances at that block. One owner can hold many addresses.',
            (('address', 'str', 'address'), ('balance', 'i64', ZAT), ('first_seen', 'i64', UNIX)),
            ('address',), coverage='addresses', builder='address_balances'),
    Dataset('daily', 'daily_query', 'Daily pool history',
            'UTC daily counts and closing pool balances. Balances are stocks: never sum them across dates.',
            (('date', 'date', DAY), ('transactions', 'i64', COUNT), ('shielded_transactions', 'i64', COUNT),
             ('transparent_transactions', 'i64', COUNT), ('orchard', 'i64', ZAT), ('ironwood', 'i64', ZAT),
             ('sapling', 'i64', ZAT), ('sprout', 'i64', ZAT)),
            ('date',), coverage='daily', date_column='date'),
    Dataset('activity_daily', 'activity_daily_query', 'Daily activity',
            'Completed UTC days derived from canonical non-coinbase transactions. fees is NULL when any fee is missing.',
            (('date', 'date', DAY), ('blocks', 'i64', COUNT), ('transactions', 'i64', COUNT),
             ('shielded_transactions', 'i64', COUNT), ('transparent_transactions', 'i64', COUNT),
             ('unclassified_transactions', 'i64', COUNT), ('bytes', 'i64', 'bytes'), ('fees', 'i64', ZAT),
             ('missing_fees', 'i64', COUNT), ('missing_bytes', 'i64', COUNT)),
            ('date',), coverage='activity_daily', date_column='date'),
    Dataset('flow_daily', 'flow_daily_query', 'Daily pool flows',
            'Completed UTC day, pool and direction aggregates of recorded public boundary flows. amount is NULL when '
            'any amount is missing; absent rows do not certify zero flow.',
            (('date', 'date', DAY), ('pool', 'str', 'enum'), ('direction', 'str', 'enum'), ('records', 'i64', COUNT),
             ('amount', 'i64', ZAT), ('missing_amounts', 'i64', COUNT)),
            ('date', 'pool', 'direction'), coverage='flow_daily', date_column='date'),
    Dataset('supply_daily', 'supply_daily_query', 'Daily supply',
            'Chain state at the last canonical block of each completed UTC date, from the node archive. chain_supply '
            'is all ZEC in every value pool, including the NU6 lockbox.',
            (('date', 'date', DAY), ('height', 'i64', 'block'), ('hash', 'str', HASH), ('timestamp', 'i64', UNIX),
             ('chain_supply', 'i64', ZAT), ('lockbox', 'i64', ZAT), ('circulating_supply', 'i64', ZAT),
             ('net_change', 'i64', ZAT)),
            ('date',), coverage='supply_daily', date_column='date'),
    Dataset('issuance_daily', 'issuance_daily_query', 'Daily issuance',
            'Block subsidy and its allocation summed over the canonical heights first_height through last_height.',
            (('date', 'date', DAY), ('first_height', 'i64', 'block'), ('last_height', 'i64', 'block'),
             ('blocks', 'i64', COUNT), ('subsidy', 'i64', ZAT), ('miner_subsidy', 'i64', ZAT), ('founders', 'i64', ZAT),
             ('funding_streams', 'i64', ZAT), ('lockbox', 'i64', ZAT), ('lockbox_disbursed', 'i64', ZAT)),
            ('date',), coverage='issuance_daily', date_column='date'),
    Dataset('mining_daily', 'mining_daily_query', 'Daily mining pools',
            'Canonical blocks credited to each pool per completed UTC date by the ZecBlock pool registry. Unknown is '
            'unattributed; labels such as Private Miner B name a recurring payout address, not a verified identity.',
            (('date', 'date', DAY), ('pool', 'str', 'label'), ('blocks', 'i64', COUNT), ('day_blocks', 'i64', COUNT)),
            ('date', 'pool'), coverage='mining_daily', date_column='date'),
    Dataset('software_daily', 'software_daily_query', 'Daily node software',
            'Canonical blocks per self-reported coinbase software marker per completed UTC date. Markers are optional.',
            (('date', 'date', DAY), ('software', 'str', 'enum'), ('blocks', 'i64', COUNT), ('day_blocks', 'i64', COUNT)),
            ('date', 'software'), coverage='software_daily', date_column='date'),
    Dataset('utxo_daily', 'utxo_daily_query', 'Daily transparent UTXO set',
            'Transparent UTXO set at each UTC day end, split by output age in days (<30, 30-89, 90-179, 180-364, '
            '365-729, 730+), with spend statistics for that date.',
            (('date', 'date', DAY), ('utxos', 'i64', COUNT), ('unspent', 'i64', ZAT), ('age_lt_1m', 'i64', ZAT),
             ('age_1_3m', 'i64', ZAT), ('age_3_6m', 'i64', ZAT), ('age_6_12m', 'i64', ZAT), ('age_1_2y', 'i64', ZAT),
             ('age_gt_2y', 'i64', ZAT), ('spent_outputs', 'i64', COUNT), ('cdd', 'dec:4', 'ZEC-days'),
             ('avg_dormancy_days', 'dec:4', 'days'), ('realized_cap_usd', 'dec:2', 'USD'),
             ('avg_cost_basis_usd', 'dec:4', 'USD')),
            ('date',), coverage='utxo_daily', date_column='date'),
    Dataset('value_pools_daily', 'value_pools_daily_query', 'Daily node value pools',
            'Node-reported value-pool balances at the highest observed canonical block of each date. Balances are '
            'stocks. A pool the node did not monitor is NULL, and dates without an observation are absent.',
            (('date', 'date', DAY), ('height', 'i64', 'block'), ('hash', 'str', HASH), ('observed_blocks', 'i64', COUNT),
             ('day_blocks', 'i64', COUNT), ('transparent', 'i64', ZAT), ('sprout', 'i64', ZAT), ('sapling', 'i64', ZAT),
             ('orchard', 'i64', ZAT), ('ironwood', 'i64', ZAT), ('lockbox', 'i64', ZAT), ('nsm', 'i64', ZAT),
             ('chain_supply', 'i64', ZAT)),
            ('date',), coverage='value_pools_daily', date_column='date'),
    Dataset('swap_daily', 'swap_daily_query', 'Daily cross-chain swaps',
            'Successful ZEC swaps per completed UTC date, venue, direction and counterparty, from tracked venues only. '
            'Groups under 5 swaps are folded into other. chain and token are NULL for internal ZEC-to-ZEC swaps. zec '
            'and usd are rounded sums, NULL when under 5 swaps carry the value.',
            (('date', 'date', DAY), ('venue', 'str', 'enum'), ('direction', 'str', 'enum'), ('chain', 'str', 'label'),
             ('token', 'str', 'label'), ('swaps', 'i64', COUNT), ('zec', 'i64', 'whole ZEC'), ('usd', 'i64', 'whole USD'),
             ('missing_zec', 'i64', COUNT), ('missing_usd', 'i64', COUNT)),
            ('date', 'venue', 'direction', 'chain', 'token'), coverage='swap_daily', date_column='date',
            date_window_start='2025-01-01', date_window_days=90, nullable_keys=('chain', 'token')),
    Dataset('quantum_exposure_daily', 'quantum_exposure_daily_query', 'Daily quantum exposure',
            'One snapshot per UTC date from 2026-12-16 of transparent ZEC whose public key is already on-chain, split by '
            'holder label and by idle time. Balances are stocks: never sum them across dates. addresses, outputs and '
            'exchange_addresses are counts.',
            (('date', 'date', DAY), ('height', 'i64', 'block'), ('exposed', 'i64', ZAT), ('addresses', 'i64', COUNT),
             ('outputs', 'i64', COUNT), ('exchange', 'i64', ZAT), ('exchange_addresses', 'i64', COUNT),
             ('mining', 'i64', ZAT), ('other_labelled', 'i64', ZAT), ('unlabelled', 'i64', ZAT),
             ('idle_lt_1y', 'i64', ZAT), ('idle_1_3y', 'i64', ZAT), ('idle_3_5y', 'i64', ZAT),
             ('idle_5y_plus', 'i64', ZAT)),
            ('date',), coverage='quantum_exposure_daily', date_column='date'),
    Dataset('post_quantum_blocks', 'post_quantum_blocks_query', 'Post-quantum activity per block',
            'Bonsai post-quantum activity per canonical block from height 3,684,900, just before NU8. from_ columns are '
            'ZEC entering Bonsai coins and to_ columns are ZEC leaving them. from_exposed is the part of from_legacy '
            'whose public key was already on-chain, NULL when unknown.',
            (('height', 'i64', 'block'), ('timestamp', 'i64', UNIX), ('bonsai_transactions', 'i64', COUNT),
             ('bonsai_bytes', 'i64', 'bytes'), ('bonsai_fees', 'i64', ZAT), ('from_shielded', 'i64', ZAT),
             ('from_legacy', 'i64', ZAT), ('from_exposed', 'i64', ZAT), ('from_mining', 'i64', ZAT),
             ('to_shielded', 'i64', ZAT), ('to_legacy', 'i64', ZAT), ('to_fee', 'i64', ZAT)),
            ('height',), bucket=50_000, coverage='post_quantum_blocks', revisable=True),
    Dataset('post_quantum_transactions', 'post_quantum_transactions_query', 'Post-quantum transactions',
            'Each canonical transaction from NU8 (height 3,685,000) that creates or spends a Bonsai post-quantum coin, '
            'block rewards included. flow is into, out or within; with_shielded is true when it also moves value into '
            'or out of a shielded pool.',
            (('txid', 'str', HASH), ('height', 'i64', 'block'), ('timestamp', 'i64', UNIX), ('tx_index', 'i64', 'index'),
             ('flow', 'str', 'enum'), ('with_shielded', 'bool', 'flag')),
            ('txid',), bucket=50_000, coverage='post_quantum_transactions', revisable=True),
    Dataset('block_timing', 'block_timing_query', 'Block first-seen timing',
            'Earliest ZecBlock receipt of each canonical block its collectors received. lag_seconds is first_seen minus '
            'the miner-written header time, so it mixes miner clock offset with propagation to ZecBlock. Blocks neither '
            'collector saw are absent, not zero.',
            (('height', 'i64', 'block'), ('hash', 'str', HASH), ('timestamp', 'i64', UNIX), ('miner', 'str', ADDR),
             ('first_seen', 'dec:3', UNIX), ('lag_seconds', 'dec:3', 'seconds'), ('observed_by', 'str', 'enum')),
            ('height',), bucket=50_000, coverage='block_timing', delayed=True),
    Dataset('reorgs', 'reorgs_query', 'Chain reorganisations',
            'Each chain reorganisation the ZecBlock indexer detected and rolled back. fork_height is the first '
            'rolled-back height and depth is how many blocks were replaced.',
            (('reorg_id', 'i64', 'id'), ('fork_height', 'i64', 'block'), ('depth', 'i64', 'blocks'),
             ('reported_orphans', 'i64', COUNT), ('orphans', 'i64', COUNT), ('detected_at', 'i64', UNIX)),
            ('reorg_id',), coverage='reorgs', time_column='detected_at', delayed=True),
    Dataset('orphaned_blocks', 'orphaned_blocks_query', 'Orphaned blocks',
            'Each block replaced during a detected reorg. canonical_now is true when a later reorg restored the hash '
            'to the canonical chain.',
            (('height', 'i64', 'block'), ('hash', 'str', HASH), ('canonical_hash', 'str', HASH), ('timestamp', 'i64', UNIX),
             ('miner', 'str', ADDR), ('transactions', 'i64', COUNT), ('bytes', 'i64', 'bytes'), ('reorg_id', 'i64', 'id'),
             ('detected_at', 'i64', UNIX), ('canonical_now', 'bool', 'flag')),
            ('hash', 'reorg_id'), coverage='orphaned_blocks', time_column='detected_at', delayed=True),
)
