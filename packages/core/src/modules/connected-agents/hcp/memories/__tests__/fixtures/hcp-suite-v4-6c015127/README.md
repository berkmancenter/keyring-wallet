# hcp-suite-v4-6c015127

The payload schemas and invalid examples of four Trust Tasks that the earlier pins do not hold, with the shared files
they name, from the `main` branch of https://github.com/trustoverip/dtgwg-trust-tasks-tf at the commit in
`SUITE_COMMIT.sha` (`6c015127837fad6158b7be526c275b0e1d9abbef`, `main` on 2026-12-10, 44 commits after `41f32f7f2`):

- `hcp/entries/create/0.2` (HCP 2.0-draft-3 at 324c4ee: a purpose on every write, the completion-only result)
- `hcp/management-client/get/0.1`, `hcp/management-client/set/0.1`, `hcp/management-client/removal-notice/0.1`

Nothing sends these yet. `../suite04.test.ts` compiles them and checks that each refuses its own invalid examples. The
management port reads them only where the VTA's discovery lists them.

**Byte-identical** copies (kept out of prettier, see `packages/.prettierignore`), each file at its own path under
`specs/`. The test adds each payload schema under the URL of its file, so the relative `$ref`s resolve to the shared
`$id`s. `_shared/0.1/common.schema.json` here is the version at this commit (16 lines longer than the one in
`../hcp-suite-41f32f7f2`: `CompletionResult` and `PurposeCode` of the 0.2 writes); `context-entry`, `disclosure` and
`entry-write` are unchanged since `41f32f7f2`, and `_framework/0.2` is the same file as in `../hcp-suite-v2-56aa838d8`.
They are held here so this folder is self-contained.

| File here                                                                                         | Source (`main` at `6c015127`) |
| ------------------------------------------------------------------------------------------------- | ----------------------------- |
| `specs/hcp/entries/create/0.2/payload.{schema,invalid-examples}.json`                             | same path                     |
| `specs/hcp/management-client/{get,set,removal-notice}/0.1/payload.{schema,invalid-examples}.json` | same path                     |
| `specs/hcp/_shared/0.1/{common,context-entry,disclosure,entry-write}.schema.json`                 | same path                     |
| `specs/hcp/_shared/0.2/management-client-key.schema.json`                                         | same path                     |
| `specs/_framework/0.2/framework.schema.json`                                                      | same path                     |

Checked at this commit: `hcp/entries/get/0.3` held in `../hcp-suite-41f32f7f2` is byte-equal to `main`; `entries/revise/0.3`,
`entries/withdraw/0.3` and `import/0.2` held in `../hcp-suite-v3-324c4ee` (bundle schemas, `$ref`s inlined) are equal to
`main`'s payload schemas once the `$ref`s are dereferenced and prose keys ignored.

## Licence

The registry is published under the **Open Web Foundation Final Specification Agreement 1.0 (OWFa 1.0)**
(`LICENSE.md` at the commit above), whose §2.2 makes attribution a condition of the licence.

**Attribution:** Trust Tasks specifications `hcp/entries/create` **0.2** and `hcp/management-client/{get,set,removal-notice}`
**0.1**, from https://github.com/trustoverip/dtgwg-trust-tasks-tf at commit `6c015127837fad6158b7be526c275b0e1d9abbef`.
Keep this with the files, and update the versions if a schema is re-vendored from another version.
