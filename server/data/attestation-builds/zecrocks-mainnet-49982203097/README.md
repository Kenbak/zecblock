# zecrocks-mainnet — independently reproduced baseline

Source: `https://github.com/zecrocks/zero-shim-deploy` at `b94de2dcdff6e402da335bfbe2b6847cb3cec32d`
(tag `deploy-f9afb8be-b94de2d`; "redeploy zero-indexer v0.3.0 (15206e1) after plan renewal").
Its tree is identical to `563c505` ("zero-indexer-shim enclave from zero@15206e1", zero-indexer v0.3.0).
Endpoint: `zero.zec.rocks`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/49982203097)
completed successfully on 2026-12-17. The Caution CLI 0.2.6 built from
`8fdb4e2bcc852a5810ad6dfcf0e28b1c99424adf` (`https://git.caution.co/public/cli`,
binary SHA-256 `6bddee69…fc1c9`) rebuilt the enclave from an archive of the exact
source commit, using the framework pinned in its manifest (standalone
`git.caution.co/public/enclave-builder` at `dfed19e4ee342ec0d5234669310ac1e89411e353`),
and verified PCR0/1/2 and TLS binding. The observer then independently challenged
the live endpoint at `2026-12-17T05:31:12.548Z` and passed evidence, TLS and
reproduced measurements. The source archive digest (`cd796cb4…b8dc1`) was
independently regenerated from the public Git commit locally and matched the CI record.

Its rebuilt manifest pins `ZIS_HUB=100.22.84.100:443` with `ZIS_HUB_TLS=hub.zcash.caution.co`,
`ZIS_BACKEND_TLS=na-jfk.metal.zec.rocks` and `ZIS_REQUIRE_DIVERSION=true`.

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
