/**
 * NEAR Intents configuration
 *
 * Chain display names and the key check. Swaps are fetched by the sync job
 * (jobs/sync-crosschain-swaps.js) and served from the database.
 * Docs: https://docs.near-intents.org/near-intents/integration/distribution-channels/intents-explorer-api
 * Swagger: https://explorer.near-intents.org/api/docs
 */

// Chain display config
const CHAIN_CONFIG = {
  btc: { color: '#F7931A', symbol: 'BTC', name: 'Bitcoin' },
  eth: { color: '#627EEA', symbol: 'ETH', name: 'Ethereum' },
  sol: { color: '#14F195', symbol: 'SOL', name: 'Solana' },
  near: { color: '#00C08B', symbol: 'NEAR', name: 'NEAR' },
  doge: { color: '#C2A633', symbol: 'DOGE', name: 'Dogecoin' },
  xrp: { color: '#23292F', symbol: 'XRP', name: 'Ripple' },
  zec: { color: '#F4B728', symbol: 'ZEC', name: 'Zcash' },
  base: { color: '#0052FF', symbol: 'BASE', name: 'Base' },
  arb: { color: '#28A0F0', symbol: 'ARB', name: 'Arbitrum' },
  pol: { color: '#8247E5', symbol: 'POL', name: 'Polygon' },
  bsc: { color: '#F3BA2F', symbol: 'BNB', name: 'BNB Chain' },
  avax: { color: '#E84142', symbol: 'AVAX', name: 'Avalanche' },
  tron: { color: '#FF0013', symbol: 'TRX', name: 'Tron' },
  usdc: { color: '#2775CA', symbol: 'USDC', name: 'USDC' },
  usdt: { color: '#26A17B', symbol: 'USDT', name: 'Tether' },
  op: { color: '#FF0420', symbol: 'OP', name: 'Optimism' },
  ftm: { color: '#1969FF', symbol: 'FTM', name: 'Fantom' },
  sui: { color: '#6FBCF0', symbol: 'SUI', name: 'Sui' },
  apt: { color: '#000000', symbol: 'APT', name: 'Aptos' },
};

/**
 * NEAR Intents configuration
 */
class NearIntentsClient {
  constructor(apiKey = null) {
    this.apiKey = apiKey || process.env.NEAR_INTENTS_API_KEY;
  }

  /**
   * Check if API key is configured
   */
  hasApiKey() {
    return !!this.apiKey;
  }
}

// Singleton instance
let clientInstance = null;

/**
 * Get NEAR Intents client instance
 */
function getNearIntentsClient() {
  if (!clientInstance) {
    clientInstance = new NearIntentsClient();
  }
  return clientInstance;
}

module.exports = {
  NearIntentsClient,
  getNearIntentsClient,
  CHAIN_CONFIG,
};
