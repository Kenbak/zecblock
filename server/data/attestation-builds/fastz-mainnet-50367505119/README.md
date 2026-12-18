# fastz-mainnet — independently reproduced baseline

Source: `https://github.com/zcashlabs/fastz-zero-indexer-shim` at `d9bead5ccd0cfe9c79065a280f420ef60a1472bd`
(tag `deploy-2`; "zero-indexer-shim enclave from zero@15206e1", zero-indexer v0.3.0).
Endpoint: `shield.fastz.cash`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/50367505119)
(attempt 2; attempt 1 stopped before building because `git.caution.co` cut the TLS
handshake while the CLI was being cloned) completed successfully on 2026-12-18. The Caution
CLI 0.2.6 built from `8fdb4e2bcc852a5810ad6dfcf0e28b1c99424adf` (`https://git.caution.co/public/cli`,
binary SHA-256 `6bddee69…fc1c9`) rebuilt the enclave from an archive of the exact
source commit, using the framework pinned in its manifest (standalone
`git.caution.co/public/enclave-builder` at `dfed19e4ee342ec0d5234669310ac1e89411e353`),
and verified PCR0/1/2 and TLS binding. The observer then independently challenged
the live endpoint at `2026-12-18T19:31:33.559Z` and passed evidence, TLS and
reproduced measurements. The source archive digest (`cf4cdca4…03236`) was
independently regenerated from the public Git commit locally and matched the CI record.

Its rebuilt manifest pins `ZIS_HUB=100.22.84.100:443` with `ZIS_HUB_TLS=hub.zcash.caution.co`,
`ZIS_BACKEND_TLS=iad.fastz.cash` and `ZIS_REQUIRE_DIVERSION=true`.
`hub.zcash.caution.co` resolved to `100.22.84.100` on 2026-12-18.

- `candidate.json`: measurements, source/CLI pins, artifact digests and live check.
- `built-manifest.json`: actual rebuilt enclave provenance, matched to pinned inputs.
- `input-manifest.json`: unsigned build inputs, not trust by themselves.
- `trusted_hashes.json`: fresh Caution verification state with TLS binding.
- `verify.log`: source-backed verification output; initial PCR output is unverified
  until the final verification succeeds.

Generated `Containerfile.eif` SHA-256: `6f93dabfa3c967a3bc4d6594661a9b06a9ec873b93b0a6fe9dea948ed8d6473c`.
This JSON/log evidence survives the 30-day artifact expiry.

This records source/build reproduction, not a source-code security audit,
a guarantee about every wallet session, or uptime. The GitHub runner and pinned
verification toolchain remain part of the observer's trust assumptions.
