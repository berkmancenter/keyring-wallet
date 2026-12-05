import { AGENT_COLORS } from '../../components/agentStyle'
import type { HcpStatus } from '../status'

/** Green while connected, grey once ended (the base chip's tones, canvas note o1, item 7). The details use it too. */
export const HCP_CHIP_TONE: Record<HcpStatus['key'], { bg: string; fg: string }> = {
  StatusConnectedUntil: { bg: AGENT_COLORS.okBg, fg: AGENT_COLORS.okText },
  StatusExpired: { bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
  StatusRevoked: { bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
}
