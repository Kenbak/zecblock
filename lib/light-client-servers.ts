// Public light client servers run by ZecBlock (gRPC, CompactTxStreamer over TLS).
export const LIGHT_CLIENT_SERVERS = [
  { network: 'mainnet', label: 'Mainnet', address: 'rpc.zecblock.com:443' },
  { network: 'testnet', label: 'Testnet', address: 'testnet.rpc.zecblock.com:443' },
] as const;
