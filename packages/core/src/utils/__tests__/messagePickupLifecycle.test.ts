import { DidCommMediatorPickupStrategy } from '@credo-ts/didcomm'

import { defaultMessagePickupLifecycle, forgetWalletReplaced } from '../messagePickupLifecycle'

const makeAgent = () => {
  const calls: string[] = []
  const mediationRecipient = {
    stopMessagePickup: jest.fn(async () => {
      calls.push('stop')
    }),
    initiateMessagePickup: jest.fn(async () => {
      calls.push('initiate')
    }),
  }
  return { agent: { modules: { didcomm: { mediationRecipient } } } as any, mediationRecipient, calls }
}

describe('defaultMessagePickupLifecycle', () => {
  it('stops pickup when the app goes to the background', async () => {
    const { agent, mediationRecipient, calls } = makeAgent()
    await defaultMessagePickupLifecycle.onBackground(agent)
    expect(calls).toEqual(['stop'])
    expect(mediationRecipient.initiateMessagePickup).not.toHaveBeenCalled()
  })

  it('on return stops, then starts PickUpV2 polling with the strategy named', async () => {
    const { agent, mediationRecipient, calls } = makeAgent()
    await defaultMessagePickupLifecycle.onForeground(agent)
    expect(calls).toEqual(['stop', 'initiate'])
    expect(mediationRecipient.initiateMessagePickup).toHaveBeenCalledWith(
      undefined,
      DidCommMediatorPickupStrategy.PickUpV2
    )
  })
})

describe('defaultMessagePickupLifecycle: a wallet import', () => {
  afterEach(() => forgetWalletReplaced())

  it('stops pickup, and no return to the foreground in this run starts it again', async () => {
    const { agent, mediationRecipient, calls } = makeAgent()
    await defaultMessagePickupLifecycle.onWalletReplace?.(agent)
    expect(calls).toEqual(['stop'])
    await defaultMessagePickupLifecycle.onForeground(agent)
    expect(calls).toEqual(['stop'])
    expect(mediationRecipient.initiateMessagePickup).not.toHaveBeenCalled()
  })

  it('CONTROL: in a run with no import, a return starts pickup again', async () => {
    const { agent, calls } = makeAgent()
    await defaultMessagePickupLifecycle.onForeground(agent)
    expect(calls).toEqual(['stop', 'initiate'])
  })
})
