/**
 * A memory-access request in Requests opens the memory-access approval screen (`HcpConnect`), the same flow a scanned
 * connect link starts, rather than the generic request card. A memory-access request can be approved only on the
 * memory-access approval screen: a request card that shows one offers Decline only ({@link mayApproveOnCard}).
 *
 * The flow finds a request by its connect link: the agent's key and the thread the request answers. This file writes
 * that link from the request itself, and only when the flow would find this very request with it. Read only: nothing
 * here changes or decides a request.
 *
 * @module trust-tasks/screens/memoryAccessRequest
 */
import { hcpApprovalThread, isHcpApprovalFor, readHcpEffects } from '../../connected-agents/hcp/approvals'
import { hcpConnectLink, readHcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { HCP_GRANTS_REQUEST } from '../../connected-agents/hcp/types'
import { mayApprove } from '../module/afterStepDown'
import type { VtiApproval } from '../module/vtaAgent'

const URN_UUID = 'urn:uuid:'

/** Whether a request asks for memory access (an HCP grant request). */
export const isMemoryAccessRequest = (approval: Pick<VtiApproval, 'taskType'>): boolean =>
  approval.taskType === HCP_GRANTS_REQUEST

/**
 * Whether a request card may offer Approve: as `mayApprove` says, except for a memory-access request, which can be
 * approved only on the memory-access approval screen.
 */
export const mayApproveOnCard = (approval: Parameters<typeof mayApprove>[0] & Pick<VtiApproval, 'taskType'>): boolean =>
  mayApprove(approval) && !isMemoryAccessRequest(approval)

/**
 * The connect link that opens the memory-access approval screen on `approval`, or undefined when it is not a
 * memory-access request from this person's own agent, or one the screen would not find by that link.
 */
export function memoryAccessLink(approval: VtiApproval): string | undefined {
  if (approval.forAgent || approval.taskType !== HCP_GRANTS_REQUEST) return undefined
  const effects = readHcpEffects(approval)
  const thread = effects ? hcpApprovalThread(approval, effects) : undefined
  if (!thread?.startsWith(URN_UUID)) return undefined
  let link: string
  try {
    link = hcpConnectLink({ clientVid: approval.requester, uuid: thread.slice(URN_UUID.length) })
  } catch {
    return undefined
  }
  const read = readHcpConnectLink(link)
  return read && isHcpApprovalFor(approval, read) ? link : undefined
}
