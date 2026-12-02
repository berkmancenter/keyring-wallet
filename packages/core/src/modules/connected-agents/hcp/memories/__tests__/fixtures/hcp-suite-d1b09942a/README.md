# DRAFT: the `hcp/entries/get`, `withdraw` and `revise` schemas, from upstream `main`, not yet published to the registry

**Draft 0.1 specifications, merged but not yet published.** From the `main` branch of
trustoverip/dtgwg-trust-tasks-tf at the commit in `SUITE_COMMIT.sha` (`d1b09942a68b2ee6bc42fb7491114c6eaf23dc23`, `main` on 2026-12-01, re-pinned from `4e2dd42fa` (the merge of #1380); every file held here at that pin is JSON-equal at this commit; fetched 2026-12-01): the same
pin as the `hcp/*` schemas in `../../../../__tests__/fixtures/hcp-suite-d1b09942a/`. Nothing checked against these
is proven against a real service yet.

They are here for the C10 seam's tests (`../../`): every payload `hcpManagementCall` sends for these three tasks is
checked against them. The backlog brief had part 1 vendor them in that folder; part 1's vendoring was not done, so
they are vendored here, as the "Answers on" part did for `directives/set`. Only the three payload files are copied:
the shared files they name (`_shared/0.1/common`, `context-entry`, `disclosure`, `entry-write`) are read from that
folder, and `_shared/0.1/directive` (named by `entries/get`'s response) from
`../../../answersOn/__tests__/fixtures/hcp-suite-d1b09942a/`, both at this commit. When the suite changes, re-fetch
every folder at the new commit.

**Layout kept**, as in that folder: the files sit at the suite's own paths under `specs/`, and the test adds each
payload schema under the URL of its file, so its relative `$ref`s resolve to the shared `$id`s.

**Formatted.** Left to prettier: the files are JSON-equal to the source, not byte-equal.

| File here                                            | Source (`main` at `d1b09942a`)                       |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `specs/hcp/entries/get/0.1/payload.schema.json`      | `specs/hcp/entries/get/0.1/payload.schema.json`      |
| `specs/hcp/entries/withdraw/0.1/payload.schema.json` | `specs/hcp/entries/withdraw/0.1/payload.schema.json` |
| `specs/hcp/entries/revise/0.1/payload.schema.json`   | `specs/hcp/entries/revise/0.1/payload.schema.json`   |

## Added at this pin: `hcp/export/0.1` and the three 0.2 entries tasks

Vendored for the memories list and its edit and delete (C10, T16), which need them before any code is written
against them. Nothing sends these yet; `../suite02.test.ts` only compiles them and checks that each refuses its own
invalid examples. They are tokenless for a Management Client: `accessToken` is optional in each, and `0.1` is
unchanged. `entries/{get,revise,withdraw}/0.2` address an entry by `entryId`; `export/0.1` returns every entry in any
state with its `entryId`. The `_shared/0.1/export.schema.json` they name, and the `delegation` and `standing-rule`
files it names, sit in `../../../../__tests__/fixtures/hcp-suite-d1b09942a/` with the other shared files
(`audit-event` and `directive` are read from the "What it saw" and "Answers on" folders).

| File here                                                      | Source (`main` at `d1b09942a`)                                 |
| -------------------------------------------------------------- | -------------------------------------------------------------- |
| `specs/hcp/export/0.1/payload.schema.json`                     | `specs/hcp/export/0.1/payload.schema.json`                     |
| `specs/hcp/export/0.1/payload.invalid-examples.json`           | `specs/hcp/export/0.1/payload.invalid-examples.json`           |
| `specs/hcp/entries/get/0.2/payload.schema.json`                | `specs/hcp/entries/get/0.2/payload.schema.json`                |
| `specs/hcp/entries/get/0.2/payload.invalid-examples.json`      | `specs/hcp/entries/get/0.2/payload.invalid-examples.json`      |
| `specs/hcp/entries/revise/0.2/payload.schema.json`             | `specs/hcp/entries/revise/0.2/payload.schema.json`             |
| `specs/hcp/entries/revise/0.2/payload.invalid-examples.json`   | `specs/hcp/entries/revise/0.2/payload.invalid-examples.json`   |
| `specs/hcp/entries/withdraw/0.2/payload.schema.json`           | `specs/hcp/entries/withdraw/0.2/payload.schema.json`           |
| `specs/hcp/entries/withdraw/0.2/payload.invalid-examples.json` | `specs/hcp/entries/withdraw/0.2/payload.invalid-examples.json` |

The 0.2 specifications are trust-tasks-tf #1468, with the Request wording fixed by #1470 (both merged at or before
this commit). The export specification is on `main` at this commit. Attribution as above: Trust Tasks
specifications `hcp/export` **0.1** and `hcp/entries/{get,revise,withdraw}` **0.2**, from
https://github.com/trustoverip/dtgwg-trust-tasks-tf at commit `d1b09942a68b2ee6bc42fb7491114c6eaf23dc23`.

## Licence

The registry is published under the **Open Web Foundation Final Specification Agreement 1.0 (OWFa 1.0)**
(`LICENSE.md` at the commit above), whose §2.1 grants a perpetual, worldwide, royalty-free copyright licence to
reproduce and distribute the Specification, and whose §2.2 makes attribution a condition of that grant.

**Attribution:** Trust Tasks specifications, `hcp/entries/get` **0.1**, `hcp/entries/withdraw` **0.1** and
`hcp/entries/revise` **0.1** (carrying the Human Context Protocol 2.0-draft-3), from
https://github.com/trustoverip/dtgwg-trust-tasks-tf at commit `d1b09942a68b2ee6bc42fb7491114c6eaf23dc23`. Keep this
with the files, and update the versions if a schema is re-vendored from another version.
