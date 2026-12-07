/**
 * Room reads R5's Room info controls: the switch where it is offered, one line saying why where it is not, the confirm
 * sheet (the under-18 question the first time, then the end choices), the badge and the label. The test translation
 * answers the key (`__mocks__/react-i18next.ts`), so lines are checked by key and testID.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import type { RoomAgentInRoom } from '../../connected-agents/rooms/hooks'
import RoomReadControls, { type RoomReadActions } from '../components/RoomReadControls'

const id = testIdWithKey
const agent = (reads: RoomAgentInRoom['reads']): RoomAgentInRoom => ({
  agentId: 'a1',
  name: 'Tutor',
  memoryNames: [],
  owner: 'Ada',
  ...(reads ? { reads } : {}),
})
const actions = (): RoomReadActions & { turnOn: jest.Mock; turnOff: jest.Mock } => ({
  turnOn: jest.fn(async () => true),
  turnOff: jest.fn(async () => true),
})
const draw = (agents: RoomAgentInRoom[], a = actions()) => ({
  a,
  tree: render(
    <BasicAppContext>
      <RoomReadControls agents={agents} actions={a} />
    </BasicAppContext>
  ),
})

describe('RoomReadControls', () => {
  it('draws nothing for an agent without reads (the room reads switch off)', () => {
    const { tree } = draw([agent(undefined)])
    expect(tree.queryByTestId(id('RoomReadSwitch'))).toBeNull()
    expect(tree.queryByTestId(id('RoomRead-a1'))).toBeNull()
  })

  it('says why there is no switch, with no switch', () => {
    const { tree } = draw([agent({ availability: { show: false, why: 'agentNotUpdated' }, labelKeys: [] })])
    expect(tree.queryByTestId(id('RoomReadSwitch'))).toBeNull()
    expect(tree.getByTestId(id('RoomReadWhy'))).toHaveTextContent('ConnectedAgents.RoomReads.WhyUpdateAgent')
  })

  it('asks the under-18 question first; a yes turns nothing on', async () => {
    const { tree, a } = draw([agent({ availability: { show: true }, labelKeys: [] })])
    fireEvent(tree.getByTestId(id('RoomReadSwitch')), 'valueChange', true)
    expect(tree.getByTestId(id('RoomReadUnder18Yes'))).toBeTruthy()
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomReadUnder18Yes'))))
    expect(a.turnOn).toHaveBeenCalledWith('a1', { end: 'sevenDays', under18: true })
  })

  it('after a no, offers the end choices with 7 days chosen, and turns on with the one picked', async () => {
    const { tree, a } = draw([agent({ availability: { show: true }, labelKeys: [] })])
    fireEvent(tree.getByTestId(id('RoomReadSwitch')), 'valueChange', true)
    fireEvent.press(tree.getByTestId(id('RoomReadUnder18No')))
    expect(tree.getByTestId(id('RoomReadEnd-sevenDays')).props.accessibilityState).toEqual({ checked: true })
    fireEvent.press(tree.getByTestId(id('RoomReadEnd-oneDay')))
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomReadTurnOn'))))
    expect(a.turnOn).toHaveBeenCalledWith('a1', { end: 'oneDay', under18: false })
  })

  it('skips the question once the room has an answer', () => {
    const { tree } = draw([agent({ availability: { show: true }, labelKeys: [], classRoom: 'notMinors' })])
    fireEvent(tree.getByTestId(id('RoomReadSwitch')), 'valueChange', true)
    expect(tree.queryByTestId(id('RoomReadUnder18Yes'))).toBeNull()
    expect(tree.getByTestId(id('RoomReadTurnOn'))).toBeTruthy()
  })

  it('while on: the badge and the label, and off asks nothing', async () => {
    const { tree, a } = draw([
      agent({
        availability: { show: true },
        badge: { state: 'on', endsAt: null },
        labelKeys: ['ConnectedAgents.RoomReads.LabelAgent'],
      }),
    ])
    expect(tree.getByTestId(id('RoomReadBadge'))).toHaveTextContent('ConnectedAgents.RoomReads.BadgeOnUntilOff')
    expect(tree.getByTestId(id('RoomReadLabel'))).toHaveTextContent('ConnectedAgents.RoomReads.LabelAgent')
    await act(async () => fireEvent(tree.getByTestId(id('RoomReadSwitch')), 'valueChange', false))
    expect(a.turnOff).toHaveBeenCalledWith('a1')
  })

  it('draws an ended grant as ended', () => {
    const { tree } = draw([agent({ availability: { show: true }, badge: { state: 'ended' }, labelKeys: [] })])
    expect(tree.getByTestId(id('RoomReadBadge'))).toHaveTextContent('ConnectedAgents.RoomReads.BadgeEnded')
  })
})
