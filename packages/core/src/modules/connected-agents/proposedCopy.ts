/**
 * The ConnectedAgents.* strings whose words the plan does not have yet (docs/plans/agent-connect-plan.md §6). Each
 * waits on the step 7.7 plan-line PR and is named there by the finding beside it; a screen that shows one says so in
 * a TODO naming the same finding. When the plan owner rules, the words change in the three locale files and the key
 * leaves this list; a key the plan drops is removed from the locale files too.
 *
 * A test derives the rule from the plan itself: every ConnectedAgents.* string is either quoted in §6 (settled), cut
 * from a §6 string by the plan's own no-room rule ({@link NO_ROOM_FORMS}), or listed here; and a string listed here
 * that §6 now quotes fails until it leaves the list. A change to settled words (P-h, "Personalise") is not listed:
 * the shipped words are the plan's until the ruling changes §6.
 *
 * @module connected-agents/proposedCopy
 */
export const PROPOSED_COPY: Readonly<Record<string, string>> = {
  MemoriesTitle: 'backlog (memories list heading, step 7.16): no words in the plan',
  DeleteMemoryBodyNoAgents_one: 'backlog (step 7.16): the delete body when no agent is bound',
  DeleteMemoryBodyNoAgents_other: 'backlog (step 7.16): as above',
  DeleteMemoryHeld: 'backlog (step 7.16): a delete held by an approval rule, never "Try again"',
  DeleteMemoryRecordsLeft_one: 'backlog (step 7.16): records not updated after a delete',
  DeleteMemoryRecordsLeft_other: 'backlog (step 7.16): as above',
  UnnamedAgent: 'backlog (step 7.16): an agent with no name in the delete body',
  NumberDigitFilled: 'accessibility: §6 says each digit is announced as it is typed, not in which words',
  AddRoomRefused: 'backlog 3 ruling 2 (step 7.13): the VTA refused the room add; §6 and §3.10 give no words',
  AddRoomUnreachable: 'backlog 3 ruling 2 (step 7.13): the VTA was unreachable at the room add; §3.10 gives no words',
  AddRoomNotAddable: 'backlog 3 ruling 2 (step 7.13): the agent left the addable list between the list and the press',
  AnswersOthersNotSaved: 'backlog 3 ruling 2 (step 7.14): Keyring could not store an "Answers other people" change',
  AddToRoomBodyAllRooms:
    'backlog 3 (step 7.13, decided 11-28): the add sheet says the agent can use every room of the persona',
  AddToRoomBodyAlready:
    'backlog 3 (step 7.13, decided 11-28): the add sheet for an agent that can already use the persona rooms',
  AgentsUseEveryRoom: 'backlog 3 (step 7.13, decided 11-28): room info says the same, in place of the one-room note',
  CanUseEveryRoomAs: 'backlog 3 (steps 7.13 and 7.14, decided 11-28): the same, in What it remembers and the details',
  AgentsNotInAttributed:
    'backlog 3 (step 7.13, decided 11-28): agents work in open rooms only; the add is off in an attributed room',
  AnswersOthersPending:
    'backlog 3 ruling 3 (step 7.14): the change is stored, not yet sent; `settings` has no acknowledgement',
  MentionedYouIn_one:
    'backlog 3 B2 = (a) (step 7.14): the plural key of §6\'s "<member> mentioned you in <room>.", judged by its _other',
  MentionedYouIn_other:
    'backlog 3 B2 = (a) (step 7.14): §6 asks for "a count when there are several in an hour" and gives no count words',
  SentFixedReply:
    'backlog 3 B2 = (a) (step 7.14): RM4\'s "Sent the fixed reply" line, now drawn by Keyring; §6 gives no words',
  ActionGone: '#1122 obligation 1: an action on an agent whose record is gone (noRecord)',
  ActionNotOffered: '#1122 obligation 1: an action the agent status no longer offers (notOffered)',
  ActionNotListed: '#1122 obligation 1: an action on an agent the VTA no longer lists (notListed)',
  ActionExpired:
    'the expired failure code: an Extend, Keep it connected or memory change for an agent whose access has already ended on the VTA; nothing is sent',
  ActionNotConfirmed:
    '#1122 obligation 1: an action the VTA did not confirm: not reached, refused, or sent with no answer (unreachable)',
  ActionNotApplied: '#1122 obligation 1: an action the VTA answered whose read-back does not show it (notApplied)',
  RestoreLastMemory: '#1122 obligation 1: a Restore or memory change that would leave no memory (lastMemory)',
  ExtendNoCredential: '#1122 obligation 1: an Extend done whose new credential was not issued (vdc)',
  RemoveNotAvailable:
    '#1122 obligation 1: a Remove the VTA still lists, with the step 7.10 revoke absent (revokeUnavailable)',
  RemoveNotConfirmed:
    '#1122 obligation 1: a Remove whose revoke a full listing does not show done (revokeNotConfirmed)',
  RemoveGoneUnproven: '#1122 obligation 1: a Remove with no deviceId, the entry absence unproven (goneUnproven)',
  KeepNotSaved: '#1122 obligation 1: a Keep it connected whose intent was not saved, so nothing was sent (notSaved)',
  KeepNotRecorded: '#1122 obligation 1: a Keep it connected the VTA made and the phone did not record (notRecorded)',
  KeepNoCredential: '#1122 obligation 1: a Keep it connected made whose new credential was not issued (vdc)',
  NoVtaTitle: 'the 7.11 walk, finding 3: an agent screen with no VTA linked, which was blank',
  NoVtaBody: 'the 7.11 walk, finding 3: as above; menu is the Settings tab label',
  NoPersonaTitle: 'the 7.11 walk, finding 8: connect with no persona, which spun on checking for good',
  NoPersonaBody: 'the 7.11 walk, finding 8: as above; menu is the Settings tab label',
  OpenMyVta: 'the 7.11 walk, findings 3 and 8: the one way on from either',
  PersonasUnreadTitle: "#1173's review: connect when the personas could not be read, never shown as having none",
  PersonasUnreadBody: "#1173's review: as above",
  CheckAgain: "#1173's review: reads the personas again; a failed local read may well work the next time",
  WhatItSawNotTold:
    'WO-24 (7.29 C4, #1171): What it saw, a revoke notice not shown delivered (HCP 6.2.3, data.outcome abandoned)',
  // Step 7.23, give a credential (the 7.23 brief, U23-0). Ruling 7: the words §6 does not cover.
  CredentialExpiredRemoved: '7.23 ruling 7: a given credential that expired, its item marked (ruling 4)',
  WholeCredentialShared:
    '7.23 rulings 2 and 7: a credential the VTA can present only whole, every row ticked and fixed (interim (a))',
  CredentialChanged: '7.23 rulings 6 and 7: an item something other than Keyring rewrote (interim (a))',
  CredentialTooLarge: '7.23 ruling 7: too large for a memory even as its claims alone (K23-b, tooLarge)',
  CredentialNotPresentable: '7.23 ruling 7: the VTA cannot present it now (notPresentable)',
  CredentialCannotBeGivenYet:
    "7.23 ruling 7: VTI-45's refusal, a subject the vault's consent check cannot take, not a did:key (malformedRequest)",
  CredentialUnreachable: '7.23 ruling 7: the VTA unreachable at the give; offered again (unreachable)',
  CredentialAgentNotActive:
    '7.23 ruling 7: an agent not active (notActive). Not "extend it": §6 offers an expired agent Connect again, not Extend',
  // Step 7.23: the rest of the give's outcome lines (U23-b: each GiveOutcome has its own line, no generic failure).
  CredentialFormatUnsupported: '7.23 (U23-b): the VTA presents no credential of this format (formatUnsupported)',
  CredentialClaimNotHeld: '7.23 (U23-b): a ticked claim the credential does not carry (claimNotHeld)',
  CredentialWouldOverDisclose: '7.23 (U23-b): the credential cannot leave out a claim not ticked (wouldOverDisclose)',
  CredentialNotFound: '7.23 (U23-b): the vault does not hold it, or not with a subject key Keyring may use (notFound)',
  CredentialMemoryNotHeld: '7.23 (U23-b): a memory the entry does not hold yet, or not a given memory (notBound)',
  CredentialKeyTaken: "7.23 (U23-b): the item's key holds something Keyring did not write; left (keyTaken)",
  CredentialHeldForApproval: '7.23 (U23-b): the VTA held the present for approval, never "Try again" (heldForApproval)',
  CredentialGiven: '7.23 (U23-b): the give done; §6 words no outcome line (given, presentation)',
  CredentialGivenClaimsOnly: '7.23 (U23-b): the give done as the claims alone, over 64 KiB (given, claimsOnly)',
  // Step 7.23: forms §6's credential copy needs and does not word.
  ShareTheseBodyNoDate:
    '7.23 (U23-b): the approval body of a credential with no end date; §6 words only "until <date>"',
  FieldList: '7.23 (U23-b): "<fields>" in the approval body, the last two joined',
  CredentialIssuedBy: '7.23 ruling 2: the issuer above the rows, not a field to pick',
  CredentialValid: '7.23 (U23-c): a valid item with no end date; §6 words only "Valid until <date>"',
  SentByKeyring: "7.23 ruling 5 (U23-c): the Keyring mark on the chat line, said aloud; not the owner's bubble",
}

/**
 * The step 7.23 keys ("Give a credential", the 7.23 brief's U23-0), settled and proposed. Every French and Portuguese
 * string among them is PROPOSED (backlog 3's rule, Alberto 11-28): the release gate stays closed until native readers
 * have read them. Kept as a list so a test can hold the three languages to the same keys and the copy rules.
 */
export const CREDENTIAL_COPY_KEYS: readonly string[] = [
  'GiveToAnAgent',
  'GivePickTitle',
  'GivePickAgent',
  'KeepItIn',
  'CanUseOnlyMemories',
  'AgentHasNoMemory',
  'AddACredential',
  'PickCredentialFor',
  'NoCredentialsToGive',
  'GiveCredentialTitle',
  'GiveCredentialBody',
  'CredentialIssuedBy',
  'WholeCredentialShared',
  'WhatItsFor',
  'WhatItsForHint',
  'ShareTheseTitle',
  'ShareTheseBody',
  'ShareTheseBodyNoDate',
  'FieldList',
  'SeesOnlyTheseFields',
  'Share',
  'NotNow',
  'CredentialGiven',
  'CredentialGivenClaimsOnly',
  'CredentialNotPresentable',
  'CredentialCannotBeGivenYet',
  'CredentialFormatUnsupported',
  'CredentialClaimNotHeld',
  'CredentialWouldOverDisclose',
  'CredentialNotFound',
  'CredentialTooLarge',
  'CredentialAgentNotActive',
  'CredentialMemoryNotHeld',
  'CredentialKeyTaken',
  'CredentialUnreachable',
  'CredentialHeldForApproval',
  'MemoryCredentials',
  'CredentialValidUntil',
  'CredentialValid',
  'CredentialRevokedRemoved',
  'CredentialExpiredRemoved',
  'CredentialChanged',
  'OtherThingsItRemembers',
  'NoCredentialsInMemory',
  'CredentialRevokedChat',
  'SentByKeyring',
]

/**
 * Strings that are a §6 string with its room sentence left out, by the plan's own rule for P0 ("The no-room form":
 * "20 omits "This also applies in <rooms>.""). Settled, but not quoted on their own. Each must be part of a §6 string.
 *
 * What qualifies: a cut, by that rule, of a string §6 quotes, and nothing else. A string that is merely close to §6
 * words is a proposal (PROPOSED_COPY), not a no-room form.
 */
export const NO_ROOM_FORMS: Readonly<Record<string, string>> = {
  WidenBody: 'change memories, widening: §6 body without "This also applies in <rooms>."',
}

/**
 * Strings the plan settles outside §6, the section the copy is otherwise kept in: quoted verbatim in the section named
 * (a test checks it there). Settled, so not waiting on a ruling; listed so §6 stays the strict rule and each exception
 * is a decision someone made, with its source beside it.
 */
export const SETTLED_ELSEWHERE: Readonly<Record<string, string>> = {
  ActingAs: '§7.7',
  OthersReply: '§3.13',
}
