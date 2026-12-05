# Agent connect vectors

Shared by Keyring and the agent-connect plugin, so the sender and the reader cannot drift. Most are written here (by
`scripts/agent-connect/*.py`); the two below are the plugin's, copied byte for byte.

## `hcp-binding.json`

The agent's `keyring/agent/hcp-binding/1.0` message: its chat identity and its HCP identity named as one agent, the
valid message, fourteen refusals of the payload with their rules and order, and two of the envelope (`refuseEnvelope`:
the agent's signature damaged, and a payload member changed after it signed). Keyring reads it in
`../chat/__tests__/hcpBinding.test.ts`.

|            |                                                             |
| ---------- | ----------------------------------------------------------- |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #98 |
| **Path**   | `tests/fixtures/agent-connect/hcp-binding.json`             |
| **Commit** | `f00e427048dcc05d37db74aadb044e25876b0d1e` (the pin, #1657) |
| **Copied** | 2026-12-05                                                  |

## `settings-memories.json`

The `memories` and `defaultMemory` members of the owner's `keyring/agent/settings` payload (settings 1.x), and what the
plugin keeps of each: present, absent, blank, not a string, not a list, not bound, and beside unknown keys, with the slot
a save goes to. Keyring reads it in `../chat/__tests__/control.test.ts`: the plugin's reading, written out from the
vector, must give each case, and each payload Keyring's settings sender writes is read that way.

|            |                                                                                |
| ---------- | ------------------------------------------------------------------------------ |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #117                   |
| **Path**   | `tests/fixtures/agent-connect/settings-memories.json`                          |
| **Commit** | `7638002cb3b84fc3d1835e2b34e00548c9274333` (the integration tip, #117's merge) |
| **Copied** | 2026-12-05                                                                     |
