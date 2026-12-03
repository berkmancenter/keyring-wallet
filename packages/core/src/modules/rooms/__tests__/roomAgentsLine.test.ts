/**
 * Room info's agents section, said as one line once per change (283.11: every room was silent, and nothing said why):
 * offered, persona matched, and how many agents are here, addable and of other personas. No ids, no names.
 */
import { NO_ROOM_AGENTS } from '../../connected-agents/rooms/hooks'
import { roomAgentsLine } from '../components/AddAgentFlow'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

describe('roomAgentsLine', () => {
  it('a room not offered: says so', () => {
    expect(roomAgentsLine(NO_ROOM_AGENTS)).toBe(
      '[Rooms:Agents] offered no, persona matched no, here 0, addable 0, elsewhere 0'
    )
  })

  it('offered, the persona not matched, agents only of other personas: says each, with no id or name', () => {
    const line = roomAgentsLine({
      ...NO_ROOM_AGENTS,
      offered: true,
      persona: '',
      personaDid: 'did:webvh:host:cluster-flavor',
      elsewhere: { personaNames: ['keyring-mwjxspub'], agents: 1 },
    })
    expect(line).toBe('[Rooms:Agents] offered yes, persona matched no, here 0, addable 0, elsewhere 1')
    expect(line).not.toMatch(/did:|keyring-mw|cluster/)
  })

  it('CONTROL: offered and matched, with an agent here and one to add', () => {
    expect(
      roomAgentsLine({
        ...NO_ROOM_AGENTS,
        offered: true,
        persona: 'Ada',
        inRoom: [{ agentId: 'a', name: 'A', memoryNames: [], owner: 'Ada' }],
        addable: [{ agentId: 'b', name: 'B', memoryNames: [], widens: null }],
      })
    ).toBe('[Rooms:Agents] offered yes, persona matched yes, here 1, addable 1, elsewhere 0')
  })
})
