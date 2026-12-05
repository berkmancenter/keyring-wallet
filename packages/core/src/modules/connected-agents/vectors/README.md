# Agent connect vectors

Shared by Keyring and the agent-connect plugin, so the sender and the reader cannot drift. Most are written here (by
`scripts/agent-connect/*.py`); the one below is the plugin's, copied byte for byte.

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
