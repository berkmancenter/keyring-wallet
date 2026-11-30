/**
 * "Its identity" for a verified agent (backlog 6, DLG-N; plan §3.16 layer 3): a `did:webvh` author's verified agent
 * name, read through the rooms port's `verifiedName` (`verifiedAgentNameOf`: a claim in `alsoKnownAs` that resolves
 * forward to the same DID), so these tests pass a fake fetch. A `did:key` gets none, and nothing is fetched.
 *
 * The shared VDC vectors sign as `did:key`. For the `did:webvh` author, their pair is re-pointed at that DID (the
 * subject, the acceptance's issuer and its `accepts` digest), and the proofs are judged by a verifier that holds each
 * to its expected controller: DLG-P's tests check the real proofs.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { taskDigestMultibase } from '@bifold/trust-tasks'
import { DidKey, type Agent } from '@credo-ts/core'
import { render, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../utils/testable'
import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import AgentIdentityBody, { type AgentIdentity } from '../../screens/AgentIdentityBody'
import { connectedAgentsServices, verifiedAgentNameOf, type VtaSession } from '../../services'
import type { VdcProofVerifier } from '../../vdc'
import type { MemberDelegationPort } from '../addToRoom'
import { DELEGATION_MEMBER } from '../delegationRecord'
import { useAgentIdentity } from '../hooks'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

type Credential = Record<string, unknown> & { issuer: string; credentialSubject: Record<string, unknown> }
const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
  dids: { ownerPersona: string; agentDid: string }
  grant: Credential
  acceptance: Credential
}
const OWNER = vectors.dids.ownerPersona
const KEY_AGENT = vectors.dids.agentDid
const WEBVH = 'did:webvh:QmExampleScid:agents.example.org:notes'
const NAME = 'https://agents.example.org/@notes'
const ROOM = 'did:webvh:room:book-club'
const NOW = Date.parse('2026-11-21T12:00:00Z')

/** The vectors' pair, delegating to `did` instead. */
function pairFor(did: string) {
  const grant = { ...vectors.grant, credentialSubject: { ...vectors.grant.credentialSubject, id: did } }
  const acceptance = {
    ...vectors.acceptance,
    issuer: did,
    credentialSubject: { ...vectors.acceptance.credentialSubject, delegation: { accepts: taskDigestMultibase(grant) } },
  }
  return { grant, acceptance }
}
/** Each proof held to its expected controller, as the real check does (the signatures are DLG-P's tests). */
const byIssuer: VdcProofVerifier = async (credential, controller) => credential.issuer === controller

/** A DID document claiming `NAME`, and a host that answers `NAME` with a redirect to `location`. */
function nameWorld(location: string) {
  const resolveDidDocument = jest.fn(async (did: string) =>
    did.startsWith('did:key:') ? DidKey.fromDid(did).didDocument : { id: did, alsoKnownAs: [NAME] }
  )
  const fetchImpl = jest.fn(async () => ({ status: 302, headers: { get: () => location } }))
  return { agent: { dids: { resolveDidDocument } } as unknown as Agent, resolveDidDocument, fetchImpl }
}

function wrapperFor(port: MemberDelegationPort) {
  const services = {
    clock: () => NOW,
    listConnections: async () => [],
    personas: async () => [{ did: OWNER, name: 'Noor at home' }],
    rooms: port,
  } as unknown as ConnectedAgentsServices
  const Wrap = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  return Wrap
}

const identityOf = async (port: MemberDelegationPort, did: string) => {
  const { result } = renderHook(() => useAgentIdentity(ROOM, did, { byAgent: true }), { wrapper: wrapperFor(port) })
  await waitFor(() => expect(result.current.kind).toBe('verified'))
  return result.current as AgentIdentity
}

const nameLine = (identity: AgentIdentity) =>
  render(
    <BasicAppContext>
      <AgentIdentityBody identity={identity as never} />
    </BasicAppContext>
  ).getByTestId(testIdWithKey('AgentIdentityVerifiedName'))

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe("a verified agent's name (DLG-N)", () => {
  it('a did:webvh whose name document verifies shows the name', async () => {
    const world = nameWorld(WEBVH)
    const port: MemberDelegationPort = {
      memberDelegation: async () => ({
        profileBody: { title: 'Notes', [DELEGATION_MEMBER]: pairFor(WEBVH) },
        roomListsDelegation: true,
      }),
      verifyVdc: byIssuer,
      verifiedName: verifiedAgentNameOf(world.agent, world.fetchImpl),
    }
    const identity = await identityOf(port, WEBVH)
    expect(identity).toMatchObject({ kind: 'verified', did: WEBVH, owner: 'Noor at home', verifiedName: NAME })
    expect(world.fetchImpl).toHaveBeenCalledWith(NAME, { method: 'GET', redirect: 'manual' })
    expect(nameLine(identity)).toHaveTextContent(/ConnectedAgents\.VerifiedName$/)
  })

  it('the sheet draws the name as domain/@name; the identity keeps the whole https:// claim', async () => {
    const world = nameWorld(WEBVH)
    const port: MemberDelegationPort = {
      memberDelegation: async () => ({
        profileBody: { title: 'Notes', [DELEGATION_MEMBER]: pairFor(WEBVH) },
        roomListsDelegation: true,
      }),
      verifyVdc: byIssuer,
      verifiedName: verifiedAgentNameOf(world.agent, world.fetchImpl),
    }
    const identity = await identityOf(port, WEBVH)
    // control: the value that is matched, compared or copied still carries the scheme.
    expect(identity).toMatchObject({ verifiedName: 'https://agents.example.org/@notes' })
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const translated = require('react-i18next') as { useTranslation: () => unknown }
    const mocked = translated.useTranslation
    const t = (key: string, options?: { name?: string }) => (options?.name ? `${key}:name=${options.name}` : key)
    translated.useTranslation = () => ({ t, i18n: { language: 'en', t } })
    try {
      const line = nameLine(identity)
      expect(line).toHaveTextContent(/ConnectedAgents\.VerifiedName:name=agents\.example\.org\/@notes$/)
      expect(line).not.toHaveTextContent(/https:/)
    } finally {
      translated.useTranslation = mocked
    }
  })

  it('control: one whose name doesn\'t lead back to it shows "No verified name"', async () => {
    const world = nameWorld('did:webvh:QmSomeoneElse:agents.example.org:other')
    const port: MemberDelegationPort = {
      memberDelegation: async () => ({
        profileBody: { title: 'Notes', [DELEGATION_MEMBER]: pairFor(WEBVH) },
        roomListsDelegation: true,
      }),
      verifyVdc: byIssuer,
      verifiedName: verifiedAgentNameOf(world.agent, world.fetchImpl),
    }
    const identity = await identityOf(port, WEBVH)
    expect(identity).not.toHaveProperty('verifiedName')
    expect(world.fetchImpl).toHaveBeenCalled()
    expect(nameLine(identity)).toHaveTextContent(/ConnectedAgents\.NoVerifiedName$/)
  })

  it('a did:key makes no fetch, and shows "No verified name"', async () => {
    const world = nameWorld(KEY_AGENT)
    const verifiedName = jest.fn(verifiedAgentNameOf(world.agent, world.fetchImpl))
    const resolver = { dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument } } as never
    const port: MemberDelegationPort = {
      memberDelegation: async () => ({
        profileBody: { title: 'Helper', [DELEGATION_MEMBER]: { grant: vectors.grant, acceptance: vectors.acceptance } },
        roomListsDelegation: true,
      }),
      // The real proofs here: the vectors' own did:key pair.
      verifyVdc: (credential, controller) =>
        verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' }),
      verifiedName,
    }
    const identity = await identityOf(port, KEY_AGENT)
    expect(identity).not.toHaveProperty('verifiedName')
    expect(verifiedName).not.toHaveBeenCalled()
    expect(world.fetchImpl).not.toHaveBeenCalled()
    expect(nameLine(identity)).toHaveTextContent(/ConnectedAgents\.NoVerifiedName$/)
    // Asked directly, the reader itself resolves and fetches nothing for a did:key either.
    expect(await verifiedAgentNameOf(world.agent, world.fetchImpl)(KEY_AGENT)).toBeUndefined()
    expect(world.resolveDidDocument).not.toHaveBeenCalled()
    expect(world.fetchImpl).not.toHaveBeenCalled()
  })

  it("the services' port reads nothing with the switch off; control: on, it reads", async () => {
    const resolveDidDocument = jest.fn(async (did: string) => ({ id: did, alsoKnownAs: [] }))
    const agent = {
      genericRecords: {},
      kms: { randomBytes: () => new Uint8Array(0) },
      dids: { resolveDidDocument },
    } as unknown as Agent
    const session: VtaSession = {
      withAgentSession: async () => {
        throw new Error('no VTA in this test')
      },
      getState: () => ({}),
    }
    const { rooms } = connectedAgentsServices(agent, 'did:webvh:QmVta:vta.example.org', session, async () => [])
    setAgentRoomsEnabled(false)
    expect(await rooms!.verifiedName!(WEBVH)).toBeUndefined()
    expect(resolveDidDocument).not.toHaveBeenCalled()
    setAgentRoomsEnabled(true)
    expect(await rooms!.verifiedName!(WEBVH)).toBeUndefined()
    expect(resolveDidDocument).toHaveBeenCalledWith(WEBVH)
    // control: a did:key is never resolved, switch on or not.
    resolveDidDocument.mockClear()
    expect(await rooms!.verifiedName!(KEY_AGENT)).toBeUndefined()
    expect(resolveDidDocument).not.toHaveBeenCalled()
  })
})
