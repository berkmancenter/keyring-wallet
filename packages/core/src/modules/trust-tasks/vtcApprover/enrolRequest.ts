/**
 * The documents of an approver's enrolment, as an identity sends them: unsigned, for its agent to sign. None of them
 * is an approval.
 *
 * @module trust-tasks/vtcApprover/enrolRequest
 */
import { utils } from '@credo-ts/core'

import { wireTimestamp } from '../documentProof'

import { StatementError, takeEnrolmentOf } from './approverStatement'
import { outgoing, type About, type Outgoing } from './outgoing'

const APPROVER = 'https://trusttasks.org/spec/auth/step-up/approver'

export const ENROL_TYPE = {
  redeemStart: `${APPROVER}/redeem/start/0.1`,
  redeemFinish: `${APPROVER}/redeem/finish/0.1`,
  list: `${APPROVER}/list/0.1`,
} as const

type Place = { communityDid: string; identityDid: string }

function request(type: string, about: About & Place, payload: Record<string, unknown>, now: number): Outgoing {
  return outgoing(
    {
      id: `urn:uuid:${utils.uuid()}`,
      type,
      issuer: about.identityDid,
      recipient: about.communityDid,
      issuedAt: wireTimestamp(new Date(Math.floor(now / 1000) * 1000)),
      payload,
    },
    about
  )
}

/** Open the enrolment an invite is for. */
export const redeemStartRequest = (
  { communityDid, identityDid }: Place,
  { token, claimCode }: { token: string; claimCode: string },
  now: number = Date.now()
) => request(ENROL_TYPE.redeemStart, { communityDid, identityDid }, { token, claimCode }, now)

/** Which approvers the community has for the identity. */
export const listRequest = ({ communityDid, identityDid }: Place, now: number = Date.now()) =>
  request(ENROL_TYPE.list, { communityDid, identityDid }, { subject: identityDid }, now)

/** Finish an enrolment, only with the statement signed for it, once. */
export function redeemFinishRequest(statement: Record<string, unknown>, label?: string, now: number = Date.now()) {
  const enrolment = takeEnrolmentOf(statement)
  if (!enrolment) throw new StatementError('otherStatement')
  const { communityDid, subject: identityDid, enrollmentId, approverDid, expiresAt } = enrolment
  return request(
    ENROL_TYPE.redeemFinish,
    { communityDid, identityDid, expiresAt, approver: { did: approverDid, use: 'enrol' } },
    { enrollmentId, approverDid, statement, ...(label ? { label } : {}) },
    now
  )
}
