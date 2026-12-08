# Agent connect vectors

Shared by Keyring and the agent-connect plugin, so the sender and the reader cannot drift. Most are written here (by
`scripts/agent-connect/*.py`); the four below are the plugin's, copied byte for byte.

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

## `room-offer-1.2.json`

The listing the plugin keeps of a room offer's `recordMembers` (room offer 1.2): none, valid, empty, unsorted and
padded, not a list, an entry that is not a string, empty, blank or over 64 bytes, 64 and 65 entries, and an offer from a
sender that is not the paired Keyring chat. Keyring reads it in `../chat/__tests__/control.test.ts`: the plugin's
reading, written out from the vector, must give each case, and each offer `buildRoomOffer` builds and sends is read that
way.

|            |                                                                              |
| ---------- | ---------------------------------------------------------------------------- |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #122                 |
| **Path**   | `tests/fixtures/agent-connect/room-offer-1.2.json`                           |
| **Commit** | `57438f74e006015437b2a1bbf0396e5f1b93002c` (the integration tip, after #124) |
| **Copied** | 2026-12-05                                                                   |

## `hcp-fetch.json`

The one-scan fetch (`hcp/grants/fetch-request` 0.1 and `hcp/grants/issued` 0.1): the code a site shows (type
`/vti/flow/hcp-fetch/0.1`), the fetch request Keyring would send its VTA as the Management Client (`legA`), and the legs
the VTA and the site exchange (`legB` to `ack`). Keyring does not send the fetch request yet; it reads the vector in
`../__tests__/hcpFetchVector.test.ts` for what it does with such a code today (never read as an HCP connect code, refused
by the link reader), with the sender's cases marked pending.

|            |                                                                              |
| ---------- | ---------------------------------------------------------------------------- |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #124                 |
| **Path**   | `tests/fixtures/agent-connect/hcp-fetch.json`                                |
| **Commit** | `57438f74e006015437b2a1bbf0396e5f1b93002c` (the integration tip, after #124) |
| **Copied** | 2026-12-05                                                                   |

## `room-read-grant-1.0.json`

The room read grant `keyring/agent/room-read-grant/1.0` (`docs/plans/agent-connect-plan/2026-12-07-bam.md` §3, step
R3): a grant the plugin takes, with its window capped at D69's bounds, and each refusal (unknown scope, another room,
another agent, ended, and each malformed member). Keyring reads it in `../rooms/__tests__/readGrant.test.ts`: its copy
of the plugin's reading (`readRoomReadGrant`) must give each case, and `buildRoomReadGrant` must write the vector's grant
exactly. Nothing sends a grant yet (steps R4 and R5).

|            |                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| **Source** | https://github.com/albertoleon7794/vta-agent-memory, PR #144 (draft)                                                  |
| **Path**   | `tests/fixtures/agent-connect/room-read-grant-1.0.json`                                                               |
| **Commit** | `c713705294ff6998b9a816b2270dea385891dff7` on `feat/room-read-grant`; blob `e627b93f668cb9940859ae5057c69b67648ca5f2` |
| **Copied** | 2026-12-07                                                                                                            |

## `room-agent-context-opt-out-1.0.json`

The member opt-out record, kind `agentContextOptOut` (`docs/plans/agent-connect-plan/2026-12-07-bam.md` §4.2 and §5.4,
step R6): "Keep my messages out of agents' context in this room". **Written here, by Keyring**, which writes the record;
the plugin copies this file unchanged to `tests/fixtures/agent-connect/room-agent-context-opt-out-1.0.json` and holds
its reader to every case. Keyring reads it in `../rooms/__tests__/roomOptOut.test.ts` (`optedOutOf`, `optOutMembers`).

|            |                                                       |
| ---------- | ----------------------------------------------------- |
| **Source** | this repo, `feat/room-read-r5-r6` (Keyring PR #1786)  |
| **Path**   | `packages/core/src/modules/connected-agents/vectors/` |
| **Copied** | not a copy: Keyring is the source                     |
