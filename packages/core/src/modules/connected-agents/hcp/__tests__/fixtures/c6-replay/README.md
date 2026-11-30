# C6 replay fixtures

Real VTA output for the HCP V0 flow, replayed through Keyring's HCP readers by `../../c6Replay.test.ts`.

- `a9-golden-684fc0b6f.json`: every exchange of VTI's A9 golden transcript,
  `vta-service/tests/it/hcp_demo.transcript.golden.txt` at VTI main `684fc0b6f`
  (file sha256 `364d14cd580f5788053cd76e7d153bd119a5d0995338866665881fe7193d7451`, last changed in `bb216b7f7`),
  parsed into JSON unchanged. The transcript is normalised by `hcp_demo.rs` (`Transcript::normalise`): DIDs are
  `<agent>`/`<vta>`/`<keyring>`/`<other-agent>`, every RFC 3339 time is `<time>`, every `urn:uuid:` is
  `urn:uuid:id-N`, challenges/digests/tokens/refs are numbered placeholders, proofs `<proof>`. The test rehydrates
  these placeholders with fixed values (documented in the test) before reading.
- `lab-run1.json`, `lab-run2.json`: the two official passes of the 2026-11-29 local lab run,
  `openvti-starter lab driver (scripts/hcp-lab.ts) output hcp-lab-run{1,2}.json` (VTA image `vta:hcp-684fc0b6`, i.e. VTI main
  `684fc0b6f` with the `hcp` feature; mediator 0.57.0 over a tunnel; the openvti-starter stand-in Management Client in
  Keyring's place; lab driver openvti-starter `lab/hcp-v0-2026-11-29` @ `4d06a65`, agent client `4ba8e2c`). Copied
  unchanged apart from one added top-level `source` member naming the origin (source sha256 run1 `5062cb02…a68f6`,
  run2 `03bfbff5…12375`). These hold unnormalised VTA responses (audit/read, disclosures/summary,
  grants/revoke, entries/create, task-consent/decision response, grants/revoked notice) but NOT the pushed
  `task-consent/request` document (the stand-in recorded only its rendered text).

Fixture sha256 (as formatted by the framework's prettier, 2-space JSON; the content is unchanged by the formatting):
`a9-golden-684fc0b6f.json` `7ae302e7…7f810f1e`, `lab-run1.json` `9b203f79…2be62c`, `lab-run2.json` `e44d45d5…3d58`. The lab captures name throwaway trycloudflare quick-tunnel hosts that no longer exist; nothing in
them is a secret (the lab's DIDs and grants were made for the run and discarded with its stack).

What the replay found when first run against PR #1130 @ `563e61293`: `hcpPurposeLabel` did not recognise the
registry's kebab-case `task-execution` purpose name, so every real read showed as "for another purpose" (fixed in
`whatItSaw/labels.ts`). The demo VTA's `preferences` category is not an HCP 4.5 registered name and labels as
`other`; Keyring writes the registered `general_preferences`.
