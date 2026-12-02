# DRAFT: the `hcp/entries/get`, `withdraw` and `revise` schemas, from upstream `main`, not yet published to the registry

**Draft 0.1 specifications, merged but not yet published.** From the `main` branch of
trustoverip/dtgwg-trust-tasks-tf at the commit in `SUITE_COMMIT.sha` (`41f32f7f2554dc64e18b879e80fda29c231bf52f`, `main` on 2026-12-02, the merge of #1475; re-pinned from `f1c276b21` (the merge of #1473, and before it `d1b09942a` and `4e2dd42fa`, the merge of #1380); every file held here at the old pin is JSON-equal at this commit, none changed upstream; fetched 2026-12-01): the same
pin as the `hcp/*` schemas in `../../../../__tests__/fixtures/hcp-suite-41f32f7f2/`. Nothing checked against these
is proven against a real service yet.

They are here for the C10 seam's tests (`../../`): every payload `hcpManagementCall` sends for these three tasks is
checked against them. The backlog brief had part 1 vendor them in that folder; part 1's vendoring was not done, so
they are vendored here, as the "Answers on" part did for `directives/set`. Only the three payload files are copied:
the shared files they name (`_shared/0.1/common`, `context-entry`, `disclosure`, `entry-write`) are read from that
folder, and `_shared/0.1/directive` (named by `entries/get`'s response) from
`../../../answersOn/__tests__/fixtures/hcp-suite-41f32f7f2/`, both at this commit. When the suite changes, re-fetch
every folder at the new commit.

**Layout kept**, as in that folder: the files sit at the suite's own paths under `specs/`, and the test adds each
payload schema under the URL of its file, so its relative `$ref`s resolve to the shared `$id`s.

**Formatted.** Left to prettier: the files are JSON-equal to the source, not byte-equal.

| File here                                            | Source (`main` at `41f32f7f2`)                       |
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
files it names, sit in `../../../../__tests__/fixtures/hcp-suite-41f32f7f2/` with the other shared files
(`audit-event` and `directive` are read from the "What it saw" and "Answers on" folders).

| File here                                                      | Source (`main` at `41f32f7f2`)                                 |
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
specifications `hcp/export` **0.1**, `hcp/entries/{get,revise,withdraw}` **0.2** and `hcp/entries/get` **0.3**, from
https://github.com/trustoverip/dtgwg-trust-tasks-tf at commit `41f32f7f2554dc64e18b879e80fda29c231bf52f`.

## Added at this pin: `hcp/entries/get/0.3`

Vendored for the Management Client's tokenless read (trust-tasks-tf #1473, merged 2026-12-02 00:41Z, squash commit
`f1c276b218a07778dc711c5d78b548618bfcd844`). In 0.3 `purpose` is no longer required by the schema: a Management Client
that carries no `accessToken` names none. A request that does carry `accessToken` must still state `purpose`; that is a
prose rule of the specification which the schema does not check, so there is no schema-invalid example for it. `get/0.2`
stays: a VTA older than vta-service 0.92.0 (which serves get 0.3, released with vta-sdk 0.100.0) serves only 0.2. Upstream, #1473 changed only `entries/get/0.3` (new) and the suite's
`QUESTIONS.md`; every other file held here is unchanged from `d1b09942a`. #1475 (question 61, the duplicate-execution record outlives the acceptance window) changed no file held here: only the `spec.md` of the create, revise, withdraw and hard-delete tasks and `QUESTIONS.md`.

| File here                                                 | Source (`main` at `41f32f7f2`)                            |
| --------------------------------------------------------- | --------------------------------------------------------- |
| `specs/hcp/entries/get/0.3/payload.schema.json`           | `specs/hcp/entries/get/0.3/payload.schema.json`           |
| `specs/hcp/entries/get/0.3/payload.invalid-examples.json` | `specs/hcp/entries/get/0.3/payload.invalid-examples.json` |

## Licence

The registry is published under the **Open Web Foundation Final Specification Agreement 1.0 (OWFa 1.0)**
(`LICENSE.md` at the commit above), whose §2.1 grants a perpetual, worldwide, royalty-free copyright licence to
reproduce and distribute the Specification, and whose §2.2 makes attribution a condition of that grant.

**Attribution:** Trust Tasks specifications, `hcp/entries/get` **0.1**, `hcp/entries/withdraw` **0.1** and
`hcp/entries/revise` **0.1** (carrying the Human Context Protocol 2.0-draft-3), from
https://github.com/trustoverip/dtgwg-trust-tasks-tf at commit `41f32f7f2554dc64e18b879e80fda29c231bf52f`. Keep this
with the files, and update the versions if a schema is re-vendored from another version.
