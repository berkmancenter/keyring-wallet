import { AGENT_COLORS } from '../../components/agentStyle'
import type { HcpStatusKept } from '../status'

/** Green while connected, grey once ended (the base chip's tones, canvas note o1, item 7). The details use it too. */
export const HCP_CHIP_TONE: Record<HcpStatusKept['key'], { bg: string; fg: string }> = {
  StatusConnected: { bg: AGENT_COLORS.okBg, fg: AGENT_COLORS.okText },
  StatusConnectedUntil: { bg: AGENT_COLORS.okBg, fg: AGENT_COLORS.okText },
  StatusExpired: { bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
  StatusRevoked: { bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
}
