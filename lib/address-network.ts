// Syntax is checked by the route and checksums by the API. Test prefixes are
// shared by all non-mainnet deployments, including Crosslink.
export function addressNetworkNotice(address: string, site: 'mainnet' | 'testnet' | 'crosslink') {
  const mainnet = /^(t[13]|tex1|zc|zs1|u1|tu1)/.test(address);
  if (mainnet === (site === 'mainnet')) return null;
  if (address.startsWith('turegtest1')) {
    return { title: 'This is a regtest address', description: 'It belongs to a development network.', target: null };
  }
  const target = mainnet ? 'mainnet' : 'testnet';
  return {
    title: `This is a ${target} address`,
    description: mainnet
      ? 'It belongs to the Zcash main network, where coins have value.'
      : 'It belongs to the Zcash test network, where coins have no value.',
    target,
  } as const;
}
