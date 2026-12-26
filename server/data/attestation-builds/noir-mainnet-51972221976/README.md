# noir-mainnet — independently reproduced baseline

Source: `https://github.com/NoirWallet/zero-indexer-shim-nitro` at `3d28e338b9babb861057f4e47e40efff0acf4e99`
(tag `v1.1.0`; zero-indexer v0.3.0, `zero-indexer@15206e1`, with a patch that serves
`/attestation` from the Nitro Security Module). Endpoint: `tee.zknoir.com`.

[Reproduction run](https://github.com/Kenbak/zecblock/actions/runs/51972221976)
completed successfully on 2026-12-26. Noir runs its own Nitro host without Caution, so the
image was rebuilt from the recipe in the pinned commit (StageX profile,
`config/production.json`, Go 1.26.2). A second, clean runner then computed PCR0/1/2 from the
image contents with ZecBlock's own reader, which agreed with AWS `nitro-cli` 1.5.4. The
observer independently challenged the live endpoint at `2026-12-26T16:10:15.305Z` and passed
evidence, TLS and reproduced measurements.

The rebuilt image is byte-identical to the one Noir published for v1.1.0 (SHA-256
`03bd360b856380c1840808f760536b6c2aa62e7c5d41bd0ca9b9f547d8b25754`, `EIF.SHA256` in that release).
The source archive digest (`d649eae5…1d2d4b`) was independently regenerated from the public
Git commit locally and matched the CI record.

The settings in `built-manifest.json` were read from the measured image:
`ZIS_HUB=100.22.84.100:443` with `ZIS_HUB_TLS=hub.zcash.caution.co`,
`ZIS_BACKEND_TLS=na-jfk.metal.zec.rocks`, `ZIS_REQUIRE_DIVERSION=true` and
`ZIS_BROADCAST_ONLY=true`. `hub.zcash.caution.co` resolved to `100.22.84.100` on 2026-12-26.

- `candidate.json`: measurements, source pin, artifact digests and live check.
- `built-manifest.json`: pinned sources and the settings measured in the rebuilt image.
- `measurements.json`: PCR0/1/2 computed by ZecBlock from the image.
- `nitro-cli-describe.json`: AWS `nitro-cli` reading of the same image.

This records source/build reproduction, not a source-code security audit,
a guarantee about every wallet session, or uptime. The GitHub runners and pinned
build toolchain remain part of the observer's trust assumptions.
