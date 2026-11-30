import { INDY_PROOF_REQUEST_ATTACHMENT_ID, DidCommRequestPresentationV1Message } from '@credo-ts/anoncreds'
import { useAgent, useProofById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
  DidCommAttachment,
  DidCommAttachmentData,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import '@testing-library/jest-native'
import { cleanup, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

describe('ProofChangeCredential Screen', () => {
  const testEmail = 'test@email.com'
  const testTime = '2022-02-11 20:00:18.180718'
  const testAge = '16'
  const testEmail2 = 'test2@email.com'
  const testTime2 = '2023-02-11 20:00:18.180718'
  const testAge2 = '17'

  const { id: presentationMessageId } = new DidCommRequestPresentationV1Message({
    comment: 'some comment',
    requestAttachments: [
      new DidCommAttachment({
        id: INDY_PROOF_REQUEST_ATTACHMENT_ID,
        mimeType: 'application/json',
        data: new DidCommAttachmentData({
          json: {
            name: 'test proof request',
            version: '1.0.0',
            nonce: '1',
            requestedAttributes: {
              email: {
                name: 'email',
              },
              time: {
                name: 'time',
              },
            },
            requestedPredicates: {
              age: {
                name: 'age',
                pType: '<=',
                pValue: 18,
              },
            },
          },
        }),
      }),
    ],
  })

  const attributeBase = {
    referent: '',
    schemaId: '',
    credentialDefinitionId: 'AAAAAAAAAAAAAAAAAAAAAA:3:CL:1234:test',
    toJSON: jest.fn(),
  }

  const testProofRequest = new DidCommProofExchangeRecord({
    role: DidCommProofRole.Prover,
    connectionId: '',
    threadId: presentationMessageId,
    state: DidCommProofState.RequestReceived,
    protocolVersion: 'V1',
  })

  const testProofFormatData = {
    request: {
      indy: {
        requested_attributes: {
          email: {
            name: 'email',
            restrictions: [
              {
                cred_def_id: attributeBase.credentialDefinitionId,
              },
            ],
          },
          time: {
            name: 'time',
            restrictions: [
              {
                cred_def_id: attributeBase.credentialDefinitionId,
              },
            ],
          },
        },
        requested_predicates: {
          age: {
            name: 'age',
            p_type: '<=',
            p_value: 18,
            restrictions: [{ cred_def_id: attributeBase.credentialDefinitionId }],
          },
        },
      },
    },
  }

  const { id: credentialId } = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: '1',
    state: DidCommCredentialState.Done,
    credentialAttributes: [
      {
        name: 'email',
        value: testEmail,
        toJSON: jest.fn(),
      },
      {
        name: 'time',
        value: testTime,
        toJSON: jest.fn(),
      },
      {
        name: 'age',
        value: testAge,
        toJSON: jest.fn(),
      },
    ],
    protocolVersion: 'v1',
  })
  const { id: credentialId2 } = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: '1',
    state: DidCommCredentialState.Done,
    credentialAttributes: [
      {
        name: 'email',
        value: testEmail2,
        toJSON: jest.fn(),
      },
      {
        name: 'time',
        value: testTime2,
        toJSON: jest.fn(),
      },
      {
        name: 'age',
        value: testAge2,
        toJSON: jest.fn(),
      },
    ],
    protocolVersion: 'v1',
  })

  const testRetrievedCredentials2 = {
    proofFormats: {
      indy: {
        predicates: {
          age: [
            {
              credentialId: credentialId,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                credentialId: credentialId,
                attributes: { age: testAge },
              },
            },
            {
              credentialId: credentialId2,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                credentialId: credentialId2,
                attributes: { age: testAge2 },
              },
            },
          ],
        },
        attributes: {
          email: [
            {
              credentialId: credentialId,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                credentialId: credentialId,
                attributes: { email: testEmail },
              },
            },
            {
              credentialId: credentialId2,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                credentialId: credentialId2,
                attributes: { email: testEmail2 },
              },
            },
          ],
          time: [
            {
              credentialId: credentialId,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                attributes: { time: testTime },
                credentialId: credentialId,
              },
            },
            {
              credentialId: credentialId2,
              revealed: true,
              credentialInfo: {
                ...attributeBase,
                attributes: { time: testTime2 },
                credentialId: credentialId2,
              },
            },
          ],
        },
      },
    },
  }
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('with multiple credentials', () => {
    beforeEach(() => {
      jest.clearAllMocks()

      // @ts-expect-error useProofById will be replaced with a mock which does have this method
      useProofById.mockReturnValue(testProofRequest)
    })

    test('test credential selection', async () => {
      const { agent } = useAgent()

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.modules.didcomm.proofs.getFormatData.mockResolvedValue(testProofFormatData)

      // @ts-expect-error this method will be replaced with a mock which does have this method
      agent?.modules.didcomm.proofs.getCredentialsForRequest.mockResolvedValue(testRetrievedCredentials2)

      const navigation = useNavigation()

      const onCredChange = jest.fn()
      const tree = render(
        <BasicAppContext>
          <ProofChangeCredential
            navigation={navigation as any}
            route={
              {
                params: {
                  proofId: testProofRequest.id,
                  selectedCred: credentialId,
                  altCredentials: [credentialId, credentialId2],
                  onCredChange,
                },
              } as any
            }
          />
        </BasicAppContext>
      )

      // findBy, not getBy: the row exists only once the credentials have loaded, and until then the screen shows
      // RecordLoading. (A `waitFor(() => { timeTravel(1000) })` here returned at once, its callback never throwing, so
      // it waited for nothing; findBy waits, advancing the fake timers as it polls.)
      const firstCred = await tree.findByTestId(testIdWithKey(`select:${credentialId}`))
      expect(firstCred).not.toBeNull()
      fireEvent(firstCred, 'press')
      expect(navigation.goBack).toBeCalledTimes(1)
      expect(onCredChange).toBeCalledTimes(1)
    })

    test('a slow credential load: the row is selected once it has loaded, not looked for while RecordLoading shows', async () => {
      const { agent } = useAgent()

      const proofs = agent?.modules.didcomm.proofs as unknown as {
        getFormatData: jest.Mock
        getCredentialsForRequest: jest.Mock
      }
      proofs.getFormatData.mockResolvedValue(testProofFormatData)
      // The credentials arrive 300 ms late, as a loaded CI runner can make them: the flake this guards against. The
      // screen asks twice (retrieveCredentialsForProof's Promise.all), so both calls are set here: the test must not
      // lean on what an earlier test left (clearAllMocks keeps implementations).
      const slow = () => new Promise((resolve) => setTimeout(() => resolve(testRetrievedCredentials2), 300))
      proofs.getCredentialsForRequest.mockImplementationOnce(slow).mockImplementationOnce(slow)

      const navigation = useNavigation()
      const onCredChange = jest.fn()
      const tree = render(
        <BasicAppContext>
          <ProofChangeCredential
            navigation={navigation as any}
            route={
              {
                params: {
                  proofId: testProofRequest.id,
                  selectedCred: credentialId,
                  altCredentials: [credentialId, credentialId2],
                  onCredChange,
                },
              } as any
            }
          />
        </BasicAppContext>
      )

      // Still loading at first: the row is not there yet.
      expect(tree.queryByTestId(testIdWithKey(`select:${credentialId}`))).toBeNull()
      const firstCred = await tree.findByTestId(testIdWithKey(`select:${credentialId}`))
      fireEvent(firstCred, 'press')
      expect(navigation.goBack).toBeCalledTimes(1)
      expect(onCredChange).toBeCalledTimes(1)
      expect(proofs.getCredentialsForRequest).toHaveBeenCalledTimes(2)
    })
  })
})
