/**
 * OpenID links behind their Developer switch (off by default). The app now registers Credo's `openid4vc` holder, so
 * an OpenID offer or presentation request would reach a real issuer or verifier. While the switch is off, the link is
 * routed as before and the OpenID screen stops before any Credo call and shows its error, so nothing is fetched. With
 * it on, the screen asks Credo as written. Keyring's own links are routed before these and never reach them.
 */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../src/constants'
import { useOpenID } from '../../../src/modules/openid/hooks/openid'
import {
  isOpenIdLinksEnabled,
  OPENID_LINKS_OFF,
  setOpenIdLinksEnabled,
} from '../../../src/modules/openid/openIdLinksFlag'
import { BifoldError } from '../../../src/types/error'
import { Screens, Stacks } from '../../../src/types/navigators'
import { connectFromScanOrDeepLink } from '../../../src/utils/helpers'
import { BasicAppContext } from '../../helpers/app'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const mockResolveRequest = jest.fn()
const mockResolveOffer = jest.fn()
const mockAgent = {
  config: { logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() } },
  modules: { openid4vc: { holder: { resolveOpenId4VpAuthorizationRequest: mockResolveRequest } } },
  openid4vc: { holder: { resolveCredentialOffer: mockResolveOffer } },
}
jest.mock('@bifold/react-hooks', () => ({
  ...jest.requireActual('@bifold/react-hooks'),
  useAgent: () => ({ agent: mockAgent }),
}))

const REQUEST = 'openid4vp://?request_uri=https%3A%2F%2Fverifier.example%2Frequest%2F1'
const OFFER = 'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Foffer%2F1'

/** The errors the OpenID screen is sent, in this test. */
const errors: BifoldError[] = []
let sub: { remove: () => void } | undefined

const wrapper = ({ children }: { children: React.ReactNode }) => <BasicAppContext>{children}</BasicAppContext>

beforeEach(() => {
  errors.length = 0
  sub = DeviceEventEmitter.addListener(EventTypes.OPENID_CONNECTION_ERROR, (e: BifoldError) => errors.push(e))
  setOpenIdLinksEnabled(false)
  mockResolveRequest.mockReset()
  mockResolveOffer.mockReset()
})

afterEach(() => sub?.remove())

describe('the switch', () => {
  it('is off by default', () => {
    jest.isolateModules(() => {
      // A fresh copy of the module: the default, not what an earlier test set.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const fresh = require('../../../src/modules/openid/openIdLinksFlag')
      expect(fresh.isOpenIdLinksEnabled()).toBe(false)
    })
    setOpenIdLinksEnabled(true)
    expect(isOpenIdLinksEnabled()).toBe(true)
  })
})

describe('the OpenID screen (useOpenID)', () => {
  it.each([
    ['a presentation request', { openIDPresentationUri: REQUEST }, mockResolveRequest],
    ['a credential offer', { openIDUri: OFFER }, mockResolveOffer],
  ] as const)("off: %s ends in the screen's error, and Credo is never asked", async (_name, params, credoCall) => {
    renderHook(() => useOpenID(params), { wrapper })
    await waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0].description).toBe(OPENID_LINKS_OFF)
    expect(credoCall).not.toHaveBeenCalled()
  })

  it.each([
    ['a presentation request', { openIDPresentationUri: REQUEST }, mockResolveRequest, REQUEST],
    ['a credential offer', { openIDUri: OFFER }, mockResolveOffer, OFFER],
  ] as const)('CONTROL, on: %s is resolved by Credo', async (_name, params, credoCall, uri) => {
    setOpenIdLinksEnabled(true)
    credoCall.mockRejectedValue(new Error('the test verifier is not reached'))
    renderHook(() => useOpenID(params), { wrapper })
    await waitFor(() => expect(credoCall).toHaveBeenCalledTimes(1))
    expect(credoCall.mock.calls[0][0]).toBe(uri)
    for (const e of errors) expect(e.description).not.toBe(OPENID_LINKS_OFF)
  })
})

describe('routing: the switch does not change it', () => {
  const route = async (uri: string) => {
    const navigation = { navigate: jest.fn() }
    const agent = new Proxy({}, { get: () => undefined })
    const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() }
    await connectFromScanOrDeepLink(uri, agent as never, logger as never, navigation, false)
    return navigation.navigate.mock.calls
  }

  it.each([false, true])(
    'switch %s: a presentation request and an offer go to the OpenID screen, as before',
    async (on) => {
      setOpenIdLinksEnabled(on)
      expect(await route(REQUEST)).toEqual([
        [Stacks.ConnectionStack, { screen: Screens.OpenIDConnection, params: { openIDPresentationUri: REQUEST } }],
      ])
      expect(await route(OFFER)).toEqual([
        [Stacks.ConnectionStack, { screen: Screens.OpenIDConnection, params: { openIDUri: OFFER } }],
      ])
    }
  )
})
