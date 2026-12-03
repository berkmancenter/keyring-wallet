# DRAFT: the V2 `hcp/*` management schemas, from upstream `main` (and the merged chunked-transfer PR #1486)

Draft 0.1 specifications, not published to the registry and not in the vendored `@openvtc/trust-tasks` (0.27.8, no
`hcp/*`). Fetched 2026-12-02 from trustoverip/dtgwg-trust-tasks-tf:

- `main` at `56aa838d8f0d013a63455054dc14a3a83cc5e106` (`SUITE_COMMIT.sha`): `hcp/_shared/0.1/*`, the payload schemas for
  `grants/list`, `directives/{list,set,remove}`, `rules/{set,list,remove}`, `entries/{hard-delete,confirm,set-categories,restrict-purposes}`,
  `import`, `export`, `audit/verify`, and `_framework/{0.2,0.3,0.4}`.
- PR #1486 (`feat/hcp-chunked-transfer`, now MERGED, merge commit `fc76f1d4b`, `CHUNKED_PR_COMMIT.sha`): `hcp/export/initiate`,
  `hcp/import/initiate`, `hcp/import/finalize`, `hcp/transfer/{get-chunk,put-chunk,end}` and
  `vta/_shared/0.1/backup-transfer`. Every file first fetched at `e77615dff` is unchanged at the merge (JSON-equal); the
  import-side schemas and `put-chunk` were added at `fc76f1d4b`. Later `main` edits their descriptions and cross-references (checked, not vendored).
- `hcp/_shared/0.1/grant.schema.json` is from `main` at `122ebe23a` (after PR #1487): it adds the optional
  `requestThreadId`; the rest of the file is as at `56aa838d8`.

Used only by `managementPort.v2.test.ts` (one folder up): every request the port sends is checked against these. Files sit at the
suite's own paths under `specs/`. JSON-equal to the source, not byte-equal.
