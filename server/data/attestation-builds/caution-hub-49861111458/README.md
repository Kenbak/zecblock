# caution-hub — independently reproduced baseline

Source: `https://git.caution.co/public/zeronym-hub` at `9cb53003519c6f3f77a5bbef35bc1a4a2ed441bb`
(branch `v0.3.0-9cb5300`; zero-indexer v0.3.0, `zero@15206e1`). The source has no tag,
so none is recorded. Endpoint: `hub.zcash.caution.co`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/49861111458)
completed successfully on 2026-12-16. The Caution CLI 0.2.6 built from
`8fdb4e2bcc852a5810ad6dfcf0e28b1c99424adf` (`https://git.caution.co/public/cli`,
binary SHA-256 `6bddee69…fc1c9`) rebuilt the enclave from an archive of the exact
source commit, using the framework pinned in its manifest (standalone
`git.caution.co/public/enclave-builder` at `dfed19e4ee342ec0d5234669310ac1e89411e353`),
and verified PCR0/1/2 and TLS binding. The observer then independently challenged
the live endpoint at `2026-12-16T17:56:50.721Z` and passed evidence, TLS and
reproduced measurements. The source archive digest (`1e984a05…2911e`) was
independently regenerated from the public Git commit locally and matched the CI record.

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
