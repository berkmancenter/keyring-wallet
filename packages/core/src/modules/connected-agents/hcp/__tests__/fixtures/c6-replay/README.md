# C6 replay fixtures

Real VTA output for the HCP V0 flow, replayed through Keyring's HCP readers by `../../c6Replay.test.ts`.

- `a9-golden-3a1abb27.json`: the same, from the A9 golden at VTI main `3a1abb27` (`3a1abb27d4e9ef4f938a356501f67523b5b6f533`;
  file sha256 `68160e2f563e1ecf96d742aa8414027a6aba3c5b1eb1dcc48309b17fe9192f5c`, last changed in `150892bedd`, #2935),
  parsed by the same parser. It replaces `a9-golden-1cb1ab7f0a.json` in the replay. The only change is #2935's: the
  delivered `revocation.notified` row's `data` gains `attempts` and `lastUseUntil`, which the notice poll ignores
  (the replay checks they are there). #2939 (binding before status) does not change the golden. The parse was checked
  by re-parsing the 1cb1ab7f0a golden into its fixture, byte for byte after the framework's prettier.
- `a9-golden-1cb1ab7f0a.json`: every exchange of VTI's A9 golden transcript,
  `vta-service/tests/it/hcp_demo.transcript.golden.txt` at VTI main `1cb1ab7f0a` (all V0 tasks, with #2905 and #2906;
  file sha256 `f6ccca6386d48ae5ffa02e640c5a3a9a7e8b9401929531fc3654bf9f8ac67e37`, last changed in `d1b974e73`, #2905),
  parsed into JSON unchanged. The transcript is normalised by `hcp_demo.rs` (`Transcript::normalise`): DIDs are
  `<agent>`/`<vta>`/`<keyring>`/`<other-agent>`, every RFC 3339 time is `<time>`, every `urn:uuid:` is
  `urn:uuid:id-N`, challenges/digests/tokens/refs/hex ids are numbered placeholders, proofs `<proof>`. The test
  rehydrates these placeholders with fixed values (documented in the test) before reading. It replaces
  `a9-golden-684fc0b6f.json` (the demo image's golden); the only change is #2905's: a tokenless create's Entry names
  the person by the VTA's pairwise id (`urn:vti:hcp:subject:<hex-2>`) in `subject`, `assertedBy` and the client's
  `operator`, where 684fc0b6f echoed the `subject.id` sent, and the `context.created` audit row names them as
  `participants.authorizingPrincipal`. The parse was checked by re-parsing the 684fc0b6f golden into the old fixture,
  byte for byte as JSON.
- `lab-run1.json`, `lab-run2.json`: the two official passes of the 2026-11-29 local lab run,
  `openvti-starter lab driver (scripts/hcp-lab.ts) output hcp-lab-run{1,2}.json` (VTA image `vta:hcp-684fc0b6`, i.e. VTI main
  `684fc0b6f` with the `hcp` feature; mediator 0.57.0 over a tunnel; the openvti-starter stand-in Management Client in
  Keyring's place; lab driver openvti-starter `lab/hcp-v0-2026-11-29` @ `4d06a65`, agent client `4ba8e2c`). Copied
  unchanged apart from one added top-level `source` member naming the origin (source sha256 run1 `5062cb02…a68f6`,
  run2 `03bfbff5…12375`). These hold unnormalised VTA responses (audit/read, disclosures/summary,
  grants/revoke, entries/create, task-consent/decision response, grants/revoked notice) but NOT the pushed
  `task-consent/request` document (the stand-in recorded only its rendered text).

Fixture sha256 (as formatted by the framework's prettier, 2-space JSON; the content is unchanged by the formatting):
`a9-golden-3a1abb27.json` `93a40835…330090ec`, `a9-golden-1cb1ab7f0a.json` `1678924f…fc7e1656`, `lab-run1.json` `9b203f79…2be62c`, `lab-run2.json` `e44d45d5…3d58`. The lab captures name throwaway trycloudflare quick-tunnel hosts that no longer exist; nothing in
them is a secret (the lab's DIDs and grants were made for the run and discarded with its stack).

What the replay found when first run against PR #1130 @ `563e61293`: `hcpPurposeLabel` did not recognise the
registry's kebab-case `task-execution` purpose name, so every real read showed as "for another purpose" (fixed in
`whatItSaw/labels.ts`). The demo VTA's `preferences` category is not an HCP 4.5 registered name and labels as
`other`; Keyring writes the registered `general_preferences`.
