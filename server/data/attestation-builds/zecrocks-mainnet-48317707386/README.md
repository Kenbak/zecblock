# zecrocks-mainnet — independently reproduced baseline

Source: `https://github.com/zecrocks/zeronym-shim-mainnet-deploy` at `095f65d5032afd69b00256b4980a15b983a97e25`
(tag `deploy-fdb613db-095f65d`; commit "zero-indexer-shim enclave from zero@00ad5ae").
Endpoint: `tee.unsafe.zec.rocks`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/48317707386)
completed successfully on 2026-12-09. The Caution CLI built from platform
`6735c71644f22a629f9b14fcb15cacbbd31885f9` (`https://git.caution.co/public/platform`,
binary SHA-256 `774f930d…8132d`) rebuilt the enclave, including its source-built
component set, from an archive of the exact source commit and verified PCR0/1/2
and TLS binding. The observer then independently challenged the live endpoint at
`2026-12-09T14:13:10.810Z` and passed evidence, TLS and reproduced measurements. The source archive
digest (`74bf7532…94588`) was independently regenerated from the public Git commit locally
and matched the CI record.

Its rebuilt manifest pins `ZIS_HUB=100.22.84.100:443` with `ZIS_HUB_TLS=hub.zcash.caution.co`
(replacing `54.151.176.23:443`) and adds `ZIS_REQUIRE_DIVERSION=true`.
`hub.zcash.caution.co` resolved to `100.22.84.100` on 2026-12-09.

- `candidate.json`: measurements, source/CLI pins, artifact digests and live check.
- `built-manifest.json`: actual rebuilt enclave provenance, matched to pinned inputs.
- `input-manifest.json`: unsigned build inputs, not trust by themselves.
- `trusted_hashes.json`: fresh Caution verification state with TLS binding.
- `verify.log`: source-backed verification output; initial PCR output is unverified
  until the final verification succeeds.

Generated `Containerfile.eif` SHA-256: `6f93dabfa3c967a3bc4d6594661a9b06a9ec873b93b0a6fe9dea948ed8d6473c`.
The recipe remains in the run artifact; its framework source is pinned in the
preserved manifest. This JSON/log evidence survives the 30-day artifact expiry.

This records source/build reproduction, not a source-code security audit,
a guarantee about every wallet session, or uptime. The GitHub runner and pinned
verification toolchain remain part of the observer's trust assumptions.
