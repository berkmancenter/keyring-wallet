/** The testIDs of the VtaAgentSettings screen: the contract the e2e drivers and the tests hold against. Values never change meaning; add, never rename. */
export const VtaAgentSettingsIds = {
  screen: 'AgentSettingsScreen',
  nameCard: 'AgentNameCard',
  nameInput: 'AgentNameInput',
  nameSave: 'AgentNameSave',
  nameReset: 'AgentNameReset',
  /** "Your VTA's address", in view without opening Details: the current agent's DID and "Copy address" (12-05). */
  addressCard: 'AgentAddressCard',
  address: 'AgentAddress',
  addressCopy: 'AgentAddressCopy',
  others: 'AgentOthers',
  unlinkOtherCard: 'AgentUnlinkOtherCard',
  unlinkOtherConfirm: 'AgentUnlinkOtherConfirm',
  unlinkOtherCancel: 'AgentUnlinkOtherCancel',
  awaitingConsent: 'AgentAwaitingConsent',
  activity: 'AgentActivity',
  detailsToggle: 'AgentDetailsToggle',
  details: 'AgentDetails',
  /** Copy, under the agent's address in Details: puts the current agent's DID on the clipboard. */
  detailsCopyAgent: 'AgentDetailsCopyAgent',
  unlink: 'AgentUnlink',
  unlinkCard: 'AgentUnlinkCard',
  unlinkTitle: 'AgentUnlinkTitle',
  unlinkBody: 'AgentUnlinkBody',
  unlinkNext: 'AgentUnlinkNext',
  unlinkConfirm: 'AgentUnlinkConfirm',
  unlinkCancel: 'AgentUnlinkCancel',
} as const
export type VtaAgentSettingsId = (typeof VtaAgentSettingsIds)[keyof typeof VtaAgentSettingsIds]
