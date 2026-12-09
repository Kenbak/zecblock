# caution-hub — independently reproduced baseline

Source: `https://git.caution.co/public/zeronym-hub` at `717f6848f5a4403f6fb7255580b9368e80a77fdc`
(branch `v0.2.0-717f684`, commit "Publish zero-indexer hub v0.2.0 deployment snapshot";
no tag is recorded). Endpoint: `hub.zcash.caution.co`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/48317701436)
completed successfully on 2026-12-09. The Caution CLI built from platform
`6735c71644f22a629f9b14fcb15cacbbd31885f9` (`https://git.caution.co/public/platform`,
binary SHA-256 `774f930d…8132d`) rebuilt the enclave, including its source-built
component set, from an archive of the exact source commit and verified PCR0/1/2
and TLS binding. The observer then independently challenged the live endpoint at
`2026-12-09T14:12:32.537Z` and passed evidence, TLS and reproduced measurements. The source archive
digest (`ebddfbbb…21777`) was independently regenerated from the public Git commit locally
and matched the CI record.

The rebuilt manifest's run command sets `ZIH_NETWORK=mainnet`, `ZIH_HTTP_SUBMIT=true`
and one indexer, `45.77.213.114:443` with TLS name `hub-indexer.shieldedinfra.net`.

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
