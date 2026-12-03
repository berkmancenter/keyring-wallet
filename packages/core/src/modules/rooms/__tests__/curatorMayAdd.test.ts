/**
 * Alberto (283.11): "Allow it for the room's curator". Where the room's community has not said whether agents are
 * allowed, the room's admins and curators (its verbs, as the members tab words them) may add their agent; others are
 * told only they can. A community that says no, and an attributed room, are as before.
 */
import { roleForAgents } from '../../connected-agents/rooms/hooks'
import { addOffReason, addOnReason } from '../components/agentAddRule'
import { addAgentOffReason } from '../components/ComposerMoreSheet'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

describe('who may add an agent where the community has not said', () => {
  it('the role, from the room’s verbs: admin wins over curate; a writer is neither; one who left is neither', () => {
    expect(roleForAgents({ standing: 'member', verbs: ['read', 'write', 'curate', 'admin'] })).toBe('admin')
    expect(roleForAgents({ standing: 'member', verbs: ['read', 'write', 'curate'] })).toBe('curator')
    expect(roleForAgents({ standing: 'member', verbs: ['read', 'write'] })).toBeUndefined()
    expect(roleForAgents({ standing: 'removed', verbs: ['curate'] })).toBeUndefined()
  })

  it('notStated, as a curator or admin: Add is on, with their own line', () => {
    expect(addOffReason('open', 'notStated', 'curator')).toBeUndefined()
    expect(addOnReason('open', 'notStated', 'curator')).toBe('Rooms.CuratorMayAddAgent')
    expect(addOffReason('open', 'notStated', 'admin')).toBeUndefined()
    expect(addOnReason('open', 'notStated', 'admin')).toBe('Rooms.AdminMayAddAgent')
    // The composer's "+" sheet, the same rule.
    expect(addAgentOffReason('open', 'notStated', 'curator')).toBeUndefined()
  })

  it('CONTROL: notStated, as a plain member: Add is off, and the line says only curators and admins can', () => {
    expect(addOffReason('open', 'notStated', undefined)).toBe('Rooms.OnlyCuratorsAddAgents')
    expect(addOnReason('open', 'notStated', undefined)).toBeUndefined()
    expect(addAgentOffReason('open', 'notStated', undefined)).toBe('Rooms.OnlyCuratorsAddAgents')
  })

  it('CONTROL: notAllowed, even as a curator or admin: off, as before', () => {
    expect(addOffReason('open', 'no', 'admin')).toBe('ConnectedAgents.CommunityNo')
    expect(addOnReason('open', 'no', 'admin')).toBeUndefined()
  })

  it('CONTROL: an attributed room, even as a curator: off, as before; an allowed room: on, with no line', () => {
    expect(addOffReason('attributed', 'notStated', 'curator')).toBe('ConnectedAgents.AgentsNotInAttributed')
    expect(addOnReason('attributed', 'notStated', 'curator')).toBeUndefined()
    expect(addOffReason('open', 'yes', undefined)).toBeUndefined()
    expect(addOnReason('open', 'yes', 'curator')).toBeUndefined()
  })
})
