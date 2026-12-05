# Agent connect vectors

Shared by Keyring and the agent-connect plugin, so the sender and the reader cannot drift. Most are written here (by
`scripts/agent-connect/*.py`); the one below is the plugin's, copied byte for byte.

## `hcp-binding.json`

The agent's `keyring/agent/hcp-binding/1.0` message: its chat identity and its HCP identity named as one agent, the
valid message and fourteen refusals with their rules and order. Keyring reads it in
`../chat/__tests__/hcpBinding.test.ts`.

|            |                                                             |
| ---------- | ----------------------------------------------------------- |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #98 |
| **Path**   | `tests/fixtures/agent-connect/hcp-binding.json`             |
| **Commit** | `b787eb2db2fd4225aa896a02cd3ebcddcaf45440` (PR #98's merge) |
| **Copied** | 2026-12-05                                                  |
