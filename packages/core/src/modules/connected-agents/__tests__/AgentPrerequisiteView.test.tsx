/**
 * What agent connect needs before it can do anything (the 7.11 walk, companion 2026-11-28-al-2, findings 3 and 8): a
 * VTA, and a persona. Each case says what is missing and offers "Open My VTA", never a spinner and never a blank screen.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import AgentPrerequisiteView from '../screens/AgentPrerequisiteView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

describe('AgentPrerequisiteView', () => {
  it.each([
    ['noVta', 'AgentNoVta', 'ConnectedAgents.NoVtaTitle', 'ConnectedAgents.NoVtaBody'],
    ['noPersona', 'AgentNoPersona', 'ConnectedAgents.NoPersonaTitle', 'ConnectedAgents.NoPersonaBody'],
  ] as const)('%s says what is missing, and its button opens My VTA', (kind, testId, title, body) => {
    const onOpenMyVta = jest.fn()
    const view = show(<AgentPrerequisiteView kind={kind} onOpenMyVta={onOpenMyVta} />)
    expect(view.getByTestId(id(testId))).toBeTruthy()
    expect(view.getByText(title)).toBeTruthy()
    expect(view.getByText(body)).toBeTruthy()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(onOpenMyVta).toHaveBeenCalledTimes(1)
  })

  it('// control: with no way to open My VTA given, the words stand alone, with no button that does nothing', () => {
    const view = show(<AgentPrerequisiteView kind="noPersona" />)
    expect(view.getByText('ConnectedAgents.NoPersonaTitle')).toBeTruthy()
    expect(view.queryByTestId(id('AgentOpenMyVta'))).toBeNull()
  })
})
