/** The testIDs of the "Which VTA?" screen: the contract the e2e drivers and the tests hold against. Add, never rename. */
export const VtaAskIds = {
  screen: 'VtaAsk',
  confirm: 'VtaAskConfirm',
  // Not drawn since the short question (the name is in the title); kept, never reused.
  name: 'VtaAskName',
  unverified: 'VtaAskUnverified',
  contact: 'VtaAskContact',
  sends: 'VtaAskSends',
  // Not drawn since the short question; kept, never reused.
  then: 'VtaAskThen',
  expires: 'VtaAskExpires',
  yes: 'VtaAskYes',
  no: 'VtaAskNo',
  sending: 'VtaAskSending',
  result: 'VtaAskResult',
  done: 'VtaAskDone',
  // The short question (one-scan path): its title, and "Details", closed until opened, holding the rows.
  title: 'VtaAskTitle',
  detailsToggle: 'VtaAskDetailsToggle',
  details: 'VtaAskDetails',
  // The one line under the title: the site only gets the VTA's address.
  onlyAddress: 'VtaAskOnlyAddress',
} as const
