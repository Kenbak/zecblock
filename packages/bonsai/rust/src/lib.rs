//! Bonsai (post-quantum transparent) keys and transactions, compiled to WebAssembly.
//!
//! A [`BonsaiKey`] lives only in this module's memory. [`build_transfer`] spends Bonsai
//! coins of one key to Bonsai addresses with Zakura Common's v7 transaction builder,
//! which signs every input, and returns the raw transaction for broadcast.

use core::convert::Infallible;

use rand::{rngs::StdRng, SeedableRng};
use transparent::{
    builder::TransparentSigningSet,
    bundle::OutPoint,
    pq::{bonsai, single_key, ParameterSet},
};
use wasm_bindgen::prelude::*;
use zcash_address::unified::{pq_lookup, PqReceiver, PqScheme};
use zcash_primitives::transaction::{
    builder::{BuildConfig, Builder, BundlePadding},
    fees::zip317,
    v7::PqTxOut,
};
use zcash_protocol::{
    consensus::{BlockHeight, MainNetwork, NetworkType, NetworkUpgrade, Parameters, TEST_NETWORK},
    value::Zatoshis,
};

fn err(e: impl core::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

/// The chain a transaction is built for: the network and its NU8 height, which a
/// Testnet fork such as Bonsai Testnet sets for itself.
#[derive(Clone, Copy)]
struct Chain {
    kind: NetworkType,
    nu8: BlockHeight,
}

impl Parameters for Chain {
    fn network_type(&self) -> NetworkType {
        self.kind
    }

    fn activation_height(&self, nu: NetworkUpgrade) -> Option<BlockHeight> {
        if nu == NetworkUpgrade::Nu8 {
            return Some(self.nu8);
        }
        match self.kind {
            NetworkType::Main => MainNetwork.activation_height(nu),
            NetworkType::Test => TEST_NETWORK.activation_height(nu),
            // Regtest devnets activate every earlier upgrade at height 1.
            NetworkType::Regtest => Some(BlockHeight::from_u32(1)),
        }
    }
}

fn network_type(network: &str) -> Result<NetworkType, JsError> {
    match network {
        "main" | "mainnet" => Ok(NetworkType::Main),
        "test" | "testnet" => Ok(NetworkType::Test),
        "regtest" => Ok(NetworkType::Regtest),
        other => Err(JsError::new(&format!("unknown network {other}"))),
    }
}

fn address_of(kind: NetworkType, commitment: [u8; 32]) -> String {
    pq_lookup::encode(kind, PqReceiver::new(PqScheme::Bonsai, commitment))
}

/// A Bonsai signing key. The seed never leaves WebAssembly memory once it is passed in.
#[wasm_bindgen]
pub struct BonsaiKey {
    key: bonsai::SigningKey,
    public_key: [u8; bonsai::PUBLIC_KEY_BYTES],
    commitment: [u8; 32],
}

#[wasm_bindgen]
impl BonsaiKey {
    /// Builds a key from a 60-byte seed: a 40-byte secret, then a 20-byte public seed.
    /// Callers pass fresh random bytes (`crypto.getRandomValues`). `custody` builds the
    /// long-lived key type (2^28 signatures) instead of the regular one (2^21).
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &[u8], custody: bool) -> Result<BonsaiKey, JsError> {
        let seed: &[u8; bonsai::SEED_BYTES] = seed
            .try_into()
            .map_err(|_| JsError::new("a Bonsai seed is 60 bytes"))?;
        let mode = if custody { bonsai::KeyMode::Custody } else { bonsai::KeyMode::Regular };
        let key = bonsai::SigningKey::from_seed(mode, seed);
        let public_key = key.public_key();
        let commitment = single_key::commitment(ParameterSet::Bonsai, &public_key).map_err(err)?;
        Ok(BonsaiKey { key, public_key, commitment })
    }

    /// The 40-byte public key, hex.
    #[wasm_bindgen(js_name = publicKey)]
    pub fn public_key(&self) -> String {
        hex::encode(self.public_key)
    }

    /// The 32-byte commitment that outputs paying this key carry, hex.
    pub fn commitment(&self) -> String {
        hex::encode(self.commitment)
    }

    /// The key's address (`tu1…`, `tutest1…`, `turegtest1…`).
    pub fn address(&self, network: &str) -> Result<String, JsError> {
        Ok(address_of(network_type(network)?, self.commitment))
    }
}

/// Checks a Bonsai address for `network` and returns its canonical spelling.
#[wasm_bindgen(js_name = canonicalAddress)]
pub fn canonical_address(address: &str, network: &str) -> Result<String, JsError> {
    let lookup = pq_lookup::parse(address, network_type(network)?).map_err(|e| err(format!("{e:?}")))?;
    if lookup.scheme() != PqScheme::Bonsai {
        return Err(JsError::new("not a Bonsai address"));
    }
    Ok(lookup.into_canonical())
}

fn standard() -> BuildConfig {
    BuildConfig::Standard {
        sapling_anchor: None,
        orchard_anchor: None,
        ironwood_anchor: None,
        orchard_padding: BundlePadding::DEFAULT,
        ironwood_padding: BundlePadding::DEFAULT,
    }
}

fn zat(value: u64) -> Result<Zatoshis, JsError> {
    Zatoshis::from_u64(value).map_err(|_| JsError::new("value out of range"))
}

fn commitment_of(address: &str, kind: NetworkType) -> Result<[u8; 32], JsError> {
    let lookup = pq_lookup::parse(address, kind).map_err(|e| err(format!("{address}: {e:?}")))?;
    if lookup.scheme() != PqScheme::Bonsai {
        return Err(JsError::new("not a Bonsai address"));
    }
    Ok(*lookup.commitment())
}

fn parse_value(v: &JsValue) -> Result<u64, JsError> {
    if let Some(s) = v.as_string() {
        return s.parse::<u64>().map_err(|_| JsError::new("values are integer zatoshi strings"));
    }
    match v.as_f64() {
        Some(n) if n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0 => Ok(n as u64),
        _ => Err(JsError::new("values are integer zatoshis")),
    }
}

fn array(v: &JsValue, what: &str) -> Result<Vec<JsValue>, JsError> {
    if !js_sys::Array::is_array(v) {
        return Err(JsError::new(&format!("{what} must be an array")));
    }
    Ok(js_sys::Array::from(v).iter().collect())
}

/// One coin to spend: `[txid, vout, valueZat]`, txid in display order.
struct Coin {
    txid: [u8; 32],
    vout: u32,
    value: u64,
}

fn coins(v: &JsValue) -> Result<Vec<Coin>, JsError> {
    array(v, "inputs")?
        .iter()
        .map(|item| {
            let t = array(item, "each input")?;
            if t.len() != 3 {
                return Err(JsError::new("each input is [txid, vout, valueZat]"));
            }
            let mut txid: [u8; 32] = hex::decode(t[0].as_string().unwrap_or_default())
                .map_err(err)?
                .try_into()
                .map_err(|_| JsError::new("a txid is 32 bytes of hex"))?;
            txid.reverse();
            let vout = t[1].as_f64().filter(|n| *n >= 0.0 && n.fract() == 0.0 && *n < 4_294_967_296.0)
                .ok_or_else(|| JsError::new("vout must be an integer"))? as u32;
            Ok(Coin { txid, vout, value: parse_value(&t[2])? })
        })
        .collect()
}

fn payments(v: &JsValue, kind: NetworkType) -> Result<Vec<([u8; 32], u64)>, JsError> {
    array(v, "outputs")?
        .iter()
        .map(|item| {
            let t = array(item, "each output")?;
            if t.len() != 2 {
                return Err(JsError::new("each output is [address, valueZat]"));
            }
            let address = t[0].as_string().ok_or_else(|| JsError::new("an address is a string"))?;
            Ok((commitment_of(&address, kind)?, parse_value(&t[1])?))
        })
        .collect()
}

/// A builder holding the given coins (to be signed outside it) and outputs.
fn builder_for(
    chain: Chain,
    target: BlockHeight,
    key: &BonsaiKey,
    inputs: &[Coin],
    outputs: &[([u8; 32], u64)],
) -> Result<Builder<Chain, ()>, JsError> {
    let mut builder = Builder::new(chain, target, standard());
    for coin in inputs {
        let out = PqTxOut::new(zat(coin.value)?, ParameterSet::Bonsai, key.commitment);
        builder
            .add_transparent_pq_input_external::<Infallible>(&key.public_key, OutPoint::new(coin.txid, coin.vout), out)
            .map_err(err)?;
    }
    for (commitment, value) in outputs {
        builder
            .add_transparent_pq_output::<Infallible>(ParameterSet::Bonsai, commitment, zat(*value)?)
            .map_err(err)?;
    }
    Ok(builder)
}

fn fee_of(builder: &Builder<Chain, ()>) -> Result<u64, JsError> {
    #[allow(deprecated)]
    let fee = builder.get_fee(&zip317::FeeRule::standard()).map_err(err)?;
    Ok(fee.into_u64())
}

/// The ZIP 317 fee, in zatoshis, of a transfer that spends `inputs` coins of one Bonsai
/// key to `outputs` Bonsai outputs.
#[wasm_bindgen(js_name = transferFee)]
pub fn transfer_fee(inputs: u32, outputs: u32, network: &str, nu8_height: u32) -> Result<u64, JsError> {
    let key = BonsaiKey::new(&[7; bonsai::SEED_BYTES], false)?;
    let chain = Chain { kind: network_type(network)?, nu8: BlockHeight::from_u32(nu8_height) };
    let ins: Vec<Coin> = (0..inputs).map(|vout| Coin { txid: [0; 32], vout, value: 1 }).collect();
    let outs = vec![(key.commitment, 0); outputs as usize];
    fee_of(&builder_for(chain, chain.nu8, &key, &ins, &outs)?)
}

/// A built, signed transaction.
#[wasm_bindgen(getter_with_clone)]
pub struct BuiltTransaction {
    /// Raw transaction, hex.
    pub hex: String,
    /// Transaction id, hex in display order.
    pub txid: String,
    /// Fee in zatoshis, as a decimal string.
    pub fee: String,
    /// Change paid back to `change_address`, in zatoshis, as a decimal string.
    pub change: String,
    /// Size in bytes.
    pub size: u32,
    /// Index of the change output among the transaction's outputs, or -1 without change.
    #[wasm_bindgen(js_name = changeIndex)]
    pub change_index: i32,
}

/// Spends Bonsai coins of `key` and pays Bonsai addresses.
///
/// `inputs` holds `[txid, vout, valueZat]` for confirmed unspent outputs that pay `key`
/// (txid in display order). `outputs` holds `[address, valueZat]`. Value beyond the
/// outputs and the ZIP 317 fee goes to `change_address` when given; without one there
/// must be none left over. Values are integer zatoshis (strings or safe integers).
/// `target_height` is the next block's height and `nu8_height` the chain's NU8 height.
#[wasm_bindgen(js_name = buildTransfer)]
#[allow(clippy::too_many_arguments)]
pub fn build_transfer(
    key: &BonsaiKey,
    network: &str,
    nu8_height: u32,
    target_height: u32,
    inputs: JsValue,
    outputs: JsValue,
    change_address: Option<String>,
) -> Result<BuiltTransaction, JsError> {
    let kind = network_type(network)?;
    if target_height < nu8_height {
        return Err(JsError::new("NU8 is not active at the target height"));
    }
    let chain = Chain { kind, nu8: BlockHeight::from_u32(nu8_height) };
    let target = BlockHeight::from_u32(target_height);
    let inputs = coins(&inputs)?;
    let mut outputs = payments(&outputs, kind)?;
    if inputs.is_empty() || outputs.is_empty() {
        return Err(JsError::new("a transfer needs at least one input and one output"));
    }
    let total_in = inputs.iter().try_fold(0u64, |a, c| a.checked_add(c.value))
        .ok_or_else(|| JsError::new("input overflow"))?;
    let total_out = outputs.iter().try_fold(0u64, |a, o| a.checked_add(o.1))
        .ok_or_else(|| JsError::new("output overflow"))?;
    let short = || JsError::new("the coins do not cover the payment and the fee");

    let mut change = 0u64;
    let mut change_index = -1i32;
    if let Some(address) = change_address.as_deref() {
        let commitment = commitment_of(address, kind)?;
        let mut with_change = outputs.clone();
        with_change.push((commitment, 0));
        let fee = fee_of(&builder_for(chain, target, key, &inputs, &with_change)?)?;
        change = total_in.checked_sub(total_out).and_then(|v| v.checked_sub(fee)).ok_or_else(short)?;
        if change > 0 {
            change_index = outputs.len() as i32;
            outputs.push((commitment, change));
        }
    }
    let builder = builder_for(chain, target, key, &inputs, &outputs)?;
    let fee = fee_of(&builder)?;
    if total_in.checked_sub(total_out + change).ok_or_else(short)? != fee {
        return Err(JsError::new(&format!(
            "the coins leave {} zatoshis, but the fee is {fee}",
            total_in.saturating_sub(total_out + change)
        )));
    }

    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed).map_err(|e| err(format!("{e:?}")))?;
    let mut unsigned = builder
        .build_for_pq_signing(
            &TransparentSigningSet::new(),
            &[],
            &[],
            StdRng::from_seed(seed),
            &NoSapling,
            &NoSapling,
            &zip317::FeeRule::standard(),
        )
        .map_err(err)?;
    let signatures = unsigned
        .pq_signing_requests()
        .iter()
        .map(|r| Ok((r.id(), key.key.sign(r.digest(), r.signing_context()).map_err(err)?)))
        .collect::<Result<Vec<_>, JsError>>()?;
    unsigned.apply_pq_signatures(signatures).map_err(err)?;
    let result = unsigned.finish().map_err(err)?;
    let tx = result.transaction();
    let mut bytes = Vec::new();
    tx.write(&mut bytes).map_err(err)?;
    Ok(BuiltTransaction {
        txid: tx.txid().to_string(),
        size: bytes.len() as u32,
        hex: hex::encode(bytes),
        fee: fee.to_string(),
        change: change.to_string(),
        change_index,
    })
}

/// Placeholder prover. A transaction without Sapling parts never asks for a proof.
struct NoSapling;

impl sapling::prover::SpendProver for NoSapling {
    type Proof = sapling::bundle::GrothProofBytes;
    #[allow(clippy::too_many_arguments)]
    fn prepare_circuit(
        _: sapling::ProofGenerationKey,
        _: sapling::Diversifier,
        _: sapling::Rseed,
        _: sapling::value::NoteValue,
        _: jubjub::Fr,
        _: sapling::value::ValueCommitTrapdoor,
        _: bls12_381::Scalar,
        _: sapling::MerklePath,
    ) -> Option<sapling::circuit::Spend> {
        None
    }
    fn create_proof<R: rand_core::Rng>(&self, _: sapling::circuit::Spend, _: &mut R) -> Self::Proof {
        unreachable!("no Sapling spends")
    }
    fn encode_proof(proof: Self::Proof) -> sapling::bundle::GrothProofBytes {
        proof
    }
}

impl sapling::prover::OutputProver for NoSapling {
    type Proof = sapling::bundle::GrothProofBytes;
    fn prepare_circuit(
        _: &sapling::keys::EphemeralSecretKey,
        _: sapling::PaymentAddress,
        _: jubjub::Fr,
        _: sapling::value::NoteValue,
        _: sapling::value::ValueCommitTrapdoor,
    ) -> sapling::circuit::Output {
        unreachable!("no Sapling outputs")
    }
    fn create_proof<R: rand_core::Rng>(&self, _: sapling::circuit::Output, _: &mut R) -> Self::Proof {
        unreachable!("no Sapling outputs")
    }
    fn encode_proof(proof: Self::Proof) -> sapling::bundle::GrothProofBytes {
        proof
    }
}

/// Parses a raw transaction and checks its v7 rules and every post-quantum signature,
/// given the coins it spends as `[txid, vout, valueZat]` (the same shape as
/// `buildTransfer`), all of which pay `owner_address`. Returns the txid. Used by tests and
/// by servers before they broadcast.
#[wasm_bindgen(js_name = verifyTransfer)]
pub fn verify_transfer(
    tx_hex: &str,
    network: &str,
    owner_address: &str,
    inputs: JsValue,
) -> Result<String, JsError> {
    use zcash_primitives::transaction::Transaction;
    use zcash_protocol::consensus::BranchId;
    let kind = network_type(network)?;
    let commitment = commitment_of(owner_address, kind)?;
    let tx = Transaction::read(&hex::decode(tx_hex).map_err(err)?[..], BranchId::Nu8).map_err(err)?;
    tx.check_v7_transaction_rules().map_err(|e| err(format!("{e:?}")))?;
    // Common takes the spent coins alone; the outpoints are accepted so the API stays
    // the same if coin + outpoint ever enter the digest. Since Common 38ce63141 (#871)
    // PQ spends are signed under a fixed context with no network.
    let previous = coins(&inputs)?
        .iter()
        .map(|c| Ok(PqTxOut::new(zat(c.value)?, ParameterSet::Bonsai, commitment)))
        .collect::<Result<Vec<_>, JsError>>()?;
    let prepared = tx.prepare_pq_inputs(&[], &previous).map_err(|e| err(format!("{e:?}")))?;
    for i in 0..previous.len() {
        prepared.verify(i).map_err(|e| err(format!("input {i}: {e:?}")))?;
    }
    Ok(tx.txid().to_string())
}
