/**
 * The phone's agent module list (getBCAgentModules; container-imp.ts registers useBCAgentSetup, which builds the agent
 * from it, never from @bifold/core's getAgentModules). It registers Credo's OpenID holder, which every OpenID screen
 * calls, and only the holder. dcql and x509 come from Credo's own default modules.
 */
import { getBCAgentModules } from './bc-agent-modules'

// Natives the list only constructs: these tests read the list, nothing native runs.
jest.mock('@credo-ts/react-native', () => ({ SecureEnvironmentKeyManagementService: class {} }))

const modules = () =>
  getBCAgentModules({
    walletSecret: { id: 'test', key: 'test' },
    indyNetworks: [],
    mediatorInvitationUrl: 'https://mediator.example/invite',
  } as never) as unknown as Record<string, { holder?: unknown; issuer?: unknown; verifier?: unknown }>

describe('getBCAgentModules', () => {
  it('registers the OpenID holder, with no issuer or verifier', () => {
    const openid4vc = modules().openid4vc
    expect(openid4vc).toBeDefined()
    expect(typeof openid4vc.holder).toBe('object')
    expect(openid4vc.issuer).toBeUndefined()
    expect(openid4vc.verifier).toBeUndefined()
  })

  it('CONTROL: every other module is as before, and none of its own dcql or x509', () => {
    expect(Object.keys(modules()).sort()).toEqual([
      'anoncreds',
      'askar',
      'attestationStorage',
      'dataIntegritySuite',
      'didcomm',
      'dids',
      'indyVdr',
      'kms',
      'openid4vc',
      'relationshipDid',
      'w3cCredentials',
    ])
  })
})
