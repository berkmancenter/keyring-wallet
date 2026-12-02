/**
 * The filled-in pairing command, a stopgap until D63 (Alberto, 12-02): the command itself, the line that shows it
 * with Copy, where it is drawn (the connect form and the scan view's paste step), and the hook that fills it from
 * the VTA this phone administers and this phone's own key.
 */
import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render, renderHook } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { vtaAgent, type VtaAgentState } from '../../trust-tasks/module/vtaAgent'
import PairCommandLine from '../components/PairCommandLine'
import { pairCommand, usePairCommand } from '../pairCommand'
import ConnectAgentForm, { ConnectGuard } from '../screens/ConnectAgentForm'
import ConnectScanView from '../screens/ConnectScanView'

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const VTA = 'did:webvh:QmAbc123:vta.example.com:mine'
const PHONE = 'did:peer:2.Vz6MkThisPhone00000001'
const COMMAND = `vta-agent-memory pair --vta-did ${VTA} --granter-did ${PHONE}`

afterEach(() => jest.restoreAllMocks())

describe('pairCommand', () => {
  it('fills in the VTA and this phone as the granter', () => {
    expect(pairCommand(VTA, PHONE)).toBe(COMMAND)
  })

  it('gives nothing while either is unknown, so no line shows with a gap', () => {
    expect(pairCommand(undefined, PHONE)).toBeUndefined()
    expect(pairCommand(VTA, undefined)).toBeUndefined()
    expect(pairCommand('', PHONE)).toBeUndefined()
  })

  it('gives nothing for a value a shell would read differently, or that is not a DID', () => {
    for (const bad of [
      'did:web:a b',
      'did:web:a;rm',
      'did:web:$(x)',
      "did:web:a'b",
      'https://vta.example.com',
      // Text before "did:" (pins the start of the check) and a line break (pins its end).
      '$(x)did:web:a',
      'x;did:web:a',
      'x;rm -rf ~;did:web:a',
      'did:web:a\nrm',
    ])
      expect([bad, pairCommand(bad, PHONE), pairCommand(VTA, bad)]).toEqual([bad, undefined, undefined])
  })
})

describe('PairCommandLine', () => {
  it('shows the label and the command, selectable, and Copy puts the command on the clipboard and says Copied', () => {
    const tree = show(<PairCommandLine command={COMMAND} />)
    expect(tree.getByText('ConnectedAgents.PairCommandLabel')).toBeTruthy()
    const text = tree.getByTestId(id('PairCommandText'))
    expect(text).toHaveTextContent(COMMAND)
    expect(text.props.selectable).toBe(true)
    expect(tree.getByTestId(id('PairCommandCopy'))).toHaveTextContent(/Chat\.Copy$/)
    fireEvent.press(tree.getByTestId(id('PairCommandCopy')))
    expect(Clipboard.setString).toHaveBeenCalledWith(COMMAND)
    expect(tree.getByTestId(id('PairCommandCopy'))).toHaveTextContent(/Chat\.Copied$/)
  })
})

describe('where it is drawn', () => {
  const form = (pair?: string) =>
    show(
      <ConnectAgentForm
        guard={'ok' as ConnectGuard}
        memories={[]}
        onCreateMemory={jest.fn()}
        onContinue={jest.fn()}
        onClose={jest.fn()}
        pairCommand={pair}
      />
    )

  it('the connect form draws it with the command, and CONTROL: not without one', () => {
    expect(form(COMMAND).getByTestId(id('PairCommandText'))).toHaveTextContent(COMMAND)
    expect(form(undefined).queryByTestId(id('PairCommand'))).toBeNull()
  })

  it('the scan view draws it on the paste step, not over the camera', () => {
    const tree = show(<ConnectScanView camera={null} onLink={jest.fn()} pairCommand={COMMAND} />)
    expect(tree.queryByTestId(id('PairCommand'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
    expect(tree.getByTestId(id('PairCommandText'))).toHaveTextContent(COMMAND)
  })
})

describe('usePairCommand', () => {
  const state = (over: Partial<VtaAgentState>) =>
    jest.spyOn(vtaAgent, 'getState').mockReturnValue({ ...vtaAgent.getState(), ...over } as VtaAgentState)

  it('fills it from the linked VTA and this phone’s manager key', () => {
    state({ link: { kind: 'linked', vtaDid: VTA } as VtaAgentState['link'], managerDid: PHONE })
    const { result } = renderHook(() => usePairCommand())
    expect(result.current).toBe(COMMAND)
  })

  it('CONTROL: gives nothing while the phone is not linked, or has no manager key yet', () => {
    state({ link: { kind: 'notLinked' } as VtaAgentState['link'], managerDid: PHONE })
    expect(renderHook(() => usePairCommand()).result.current).toBeUndefined()
    state({ link: { kind: 'linked', vtaDid: VTA } as VtaAgentState['link'], managerDid: undefined })
    act(() => undefined)
    expect(renderHook(() => usePairCommand()).result.current).toBeUndefined()
  })
})
