/**
 * Room reads R6 in Room info: the member's opt-out toggle and the governance's ceiling setting, against fake ports
 * (the app has no room-record write path yet, `connected-agents/rooms/roomReads.ts` RoomRecordSettings).
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import AgentContextOptOut, { type AgentContextOptOutPort } from '../components/AgentContextOptOut'
import RoomAgentReadsCeilingSetting, { type RoomAgentReadsCeilingPort } from '../components/RoomAgentReadsCeiling'

const id = testIdWithKey
const ROOM = 'did:webvh:host.example:room-b'
const ME = 'did:webvh:persona.example:bo'

describe('AgentContextOptOut', () => {
  const port = (show = true) => {
    let on = false
    const p = {
      optOut: jest.fn(async () => (show ? { show: true, on } : { show: false })),
      setOptOut: jest.fn(async (input: { exclude: boolean }) => {
        on = input.exclude
        return { ok: true as const, key: 'k' }
      }),
    }
    return p as typeof p & AgentContextOptOutPort
  }

  it('draws nothing where the room does not take the opt-out', async () => {
    const p = port(false)
    const tree = render(
      <BasicAppContext>
        <AgentContextOptOut roomId={ROOM} memberDid={ME} member="Bo" port={p} />
      </BasicAppContext>
    )
    await waitFor(() => expect(p.optOut).toHaveBeenCalledWith(ROOM, ME))
    expect(tree.queryByTestId(id('RoomOptOut'))).toBeNull()
  })

  it('writes the choice with its sentence and draws it on', async () => {
    const p = port()
    const tree = render(
      <BasicAppContext>
        <AgentContextOptOut roomId={ROOM} memberDid={ME} member="Bo" port={p} />
      </BasicAppContext>
    )
    const toggle = await tree.findByTestId(id('RoomOptOutSwitch'))
    expect(tree.getByText('ConnectedAgents.RoomOptOutSubline')).toBeTruthy()
    await act(async () => {
      fireEvent(toggle, 'valueChange', true)
    })
    expect(p.setOptOut).toHaveBeenCalledWith(expect.objectContaining({ roomId: ROOM, exclude: true, member: 'Bo' }))
    const words = p.setOptOut.mock.calls[0][0] as unknown as {
      words: (w: { exclude: boolean; member: string }) => string
    }
    expect(words.words({ exclude: true, member: 'Bo' })).toBe('ConnectedAgents.RoomOptOutNoticeOn')
    await waitFor(() => expect(tree.getByTestId(id('RoomOptOutSwitch')).props.value).toBe(true))
  })
})

describe('RoomAgentReadsCeilingSetting', () => {
  const port = (record?: Record<string, unknown>) => {
    let kept = record
    return {
      roomRecord: jest.fn(async () => kept),
      setCeiling: jest.fn(async (_roomId: string, ceiling: string) => {
        kept = ceiling === 'notAllowed' ? { agents: 'notAllowed' } : { agents: 'allowed', agentReads: ceiling }
      }),
    } satisfies RoomAgentReadsCeilingPort
  }

  it('draws nothing where the room record cannot be read', async () => {
    const p = port(undefined)
    const tree = render(
      <BasicAppContext>
        <RoomAgentReadsCeilingSetting roomId={ROOM} port={p} />
      </BasicAppContext>
    )
    await waitFor(() => expect(p.roomRecord).toHaveBeenCalled())
    expect(tree.queryByTestId(id('RoomCeiling'))).toBeNull()
  })

  it('shows the stated ceiling, and writes the one chosen', async () => {
    const p = port({ agentReads: 'mentionsOnly' })
    const changed = jest.fn()
    const tree = render(
      <BasicAppContext>
        <RoomAgentReadsCeilingSetting roomId={ROOM} port={p} onChanged={changed} />
      </BasicAppContext>
    )
    const mentions = await tree.findByTestId(id('RoomCeilingMentionsOnly'))
    expect(mentions.props.accessibilityState.checked).toBe(true)
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('RoomCeilingRecentPosts')))
    })
    expect(p.setCeiling).toHaveBeenCalledWith(ROOM, 'recentPosts')
    expect(changed).toHaveBeenCalled()
    await waitFor(() =>
      expect(tree.getByTestId(id('RoomCeilingRecentPosts')).props.accessibilityState.checked).toBe(true)
    )
  })
})
