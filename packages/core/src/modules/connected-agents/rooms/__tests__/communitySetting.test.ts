/** Ruling 7's interim: the room-record member `agents`, read strictly; anything unclear is not stated (counts as no). */
import { communityAgentsSetting, roomRecordAgentsSetting } from '../communitySetting'

describe('communityAgentsSetting', () => {
  it('reads an explicit yes as allowed', () => {
    expect(communityAgentsSetting(true)).toBe('allowed')
    expect(communityAgentsSetting('allowed')).toBe('allowed')
  })

  it('reads an explicit no as notAllowed', () => {
    expect(communityAgentsSetting(false)).toBe('notAllowed')
    expect(communityAgentsSetting('notAllowed')).toBe('notAllowed')
  })

  it.each([undefined, null, 'yes', 'Allowed', 1, {}, 'notStated'])('reads %p as notStated', (value) => {
    expect(communityAgentsSetting(value)).toBe('notStated')
  })

  it('reads a room record without the member as notStated; control: with it, as stated', () => {
    expect(roomRecordAgentsSetting(undefined)).toBe('notStated')
    expect(roomRecordAgentsSetting({ name: 'Book club' })).toBe('notStated')
    // control:
    expect(roomRecordAgentsSetting({ agents: true })).toBe('allowed')
  })
})
