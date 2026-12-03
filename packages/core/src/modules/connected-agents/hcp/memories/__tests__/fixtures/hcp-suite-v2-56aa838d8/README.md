# DRAFT: the V2 `hcp/*` management schemas, from upstream `main` (and the unmerged chunked-transfer PR)

Draft 0.1 specifications, not published to the registry and not in the vendored `@openvtc/trust-tasks` (0.27.8, no
`hcp/*`). Fetched 2026-12-02 from trustoverip/dtgwg-trust-tasks-tf:

- `main` at `56aa838d8f0d013a63455054dc14a3a83cc5e106` (`SUITE_COMMIT.sha`): `hcp/_shared/0.1/*`, the payload schemas for
  `grants/list`, `directives/{list,set,remove}`, `rules/{set,list,remove}`, `entries/{hard-delete,confirm,set-categories,restrict-purposes}`,
  `import`, `export`, `audit/verify`, and `_framework/{0.2,0.3,0.4}`.
- PR #1486 (`feat/hcp-chunked-transfer`, DRAFT, NOT MERGED) at `e77615dff2514ad30a656a3c309da0ea107077d0`
  (`CHUNKED_PR_COMMIT.sha`): `hcp/export/initiate`, `hcp/transfer/get-chunk`, `hcp/transfer/end` and
  `vta/_shared/0.1/backup-transfer`. Re-fetch from `main` once it merges; drop this note then.

Used only by `managementPort.v2.test.ts` (one folder up): every request the port sends is checked against these. Files sit at the
suite's own paths under `specs/`. JSON-equal to the source, not byte-equal.
