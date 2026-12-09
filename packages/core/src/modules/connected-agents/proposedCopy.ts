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
  // Alberto (12-08), after the demo build's "Change memories" showed only "New memory": the agent's own memory is
  // never in the picker, so an owner with no other memory saw an empty list with no word why.
  ChangeMemoriesOwn:
    'Alberto (12-08): under "Memory it can use", the agent\'s own memory is always its own and is not in the list',
  ChangeMemoriesNoneYet: 'Alberto (12-08): the owner has no other memory, so the list shows only "New memory"',
  // eb (12-02): setup before the scanner, and the community check before it (coordinator picked A).
  WhatIsAnAgent: "283.x (eb, 12-02): the first-time AI agents tab's body, what an agent is, before the setup steps",
  SetupStepCommand:
    '283.x (eb, 12-02): step 1 of the first-time tab, numbered by the layout, with the pairing command row',
  SetupStepScan: '283.x (eb, 12-02): step 2 of the first-time tab, before Connect opens the scanner',
  ScanNeedsCommunity:
    '283.x (eb, 12-02; coordinator picked A): non-blocking note on the HCP scanner when this VTA lists no identity; base agents need one, memory access does not (read, not measured)',
  // 283.9 (eb, 12-02; Alberto's notes): "Acting as" names people, never a persona's label.
  ActingAsOtherVta:
    "283.9 (eb, 12-02): a room's persona held by another VTA, said above Acting as instead of nothing chosen",
  ActingAsOtherVtaSwitch: '283.9 (eb, 12-02): how to connect one for it, only while that VTA is linked here',
  PersonaInCommunity: '283.9 (eb, 12-02): a persona with no display name, by its community',
  PersonaSince: '283.9 (eb, 12-02): line 3, only on two identities that would read the same',
  DeleteMemoryBodyNoAgents_one: 'backlog (step 7.16): the delete body when no agent is bound',
  DeleteMemoryBodyNoAgents_other: 'backlog (step 7.16): as above',
  DeleteMemoryHeld: 'backlog (step 7.16): a delete held by an approval rule, never "Try again"',
  DeleteMemoryRecordsLeft_one: 'backlog (step 7.16): records not updated after a delete',
  DeleteMemoryRecordsLeft_other: 'backlog (step 7.16): as above',
  // Run 1 F12 (Alberto, approved 12-01); §6 quotes them in the plan and canvas change that follows.
  DeleteMemoryBody_one: 'run 1 F12 (approved 12-01): en "the items in it", since "it remembers" read as the agent',
  DeleteMemoryBody_other: 'run 1 F12 (approved 12-01): as above',
  UnnamedAgent: 'backlog (step 7.16): an agent with no name in the delete body',
  NumberDigitFilled: 'accessibility: §6 says each digit is announced as it is typed, not in which words',
  // Approved by Alberto 12-02 as a stopgap; removed with pairCommand.ts when D63 lands, never quoted in §6.
  PairCommandShareLine: 'stopgap until D63 (Alberto 12-02, after 283.4): the line beside Share for the pairing command',
  PairCommandHowTo: 'stopgap until D63 (Alberto 12-02): opens the getting-started page under the Share line',
  // Alberto (12-08), from the partner side's note: the share text assumed the plugin was installed. Install comes first.
  PairShareStepInstall:
    'stopgap until D63 (Alberto 12-08): the first of the four steps Share sends, above the install, marketplace and plugin lines',
  PairShareInstallAgain:
    'stopgap until D63 (Alberto 12-08): Claude Code refuses a second marketplace of the name from another source; the remove line',
  PairShareStep1: 'stopgap until D63 (12-05; 2. from 12-08): the second of the four steps, above the pairing command',
  PairShareStep2:
    'stopgap until D63 (12-05; 3. from 12-08): the third step, above the start command; the same folder as the install step',
  PairShareStep3:
    'stopgap until D63 (12-05; 4. from 12-08): the fourth step, above the room-session command; run once to log in, then rooms are answered in the background (plugin README, fork.15)',
  // Run 1 F5 (Alberto, approved 12-01); §6 quotes it in the plan and canvas change that follows.
  ChatWhereItAnswers: 'run 1 F5 (approved 12-01): the way forward under the chat strip, never "not running"',
  AddRoomRefused: 'backlog 3 ruling 2 (step 7.13): the VTA refused the room add; §6 and §3.10 give no words',
  AddRoomUnreachable: 'backlog 3 ruling 2 (step 7.13): the VTA was unreachable at the room add; §3.10 gives no words',
  AddRoomNotAddable: 'backlog 3 ruling 2 (step 7.13): the agent left the addable list between the list and the press',
  AnswersOthersNotSaved: 'backlog 3 ruling 2 (step 7.14): Keyring could not store an "Answers other people" change',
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
  SuggestNoteNoProfile:
    "plugin #110 suggest_note (coordinator, 12-05): an agent's suggested note where the VTA does not serve the profile; no Add",
  ActionGone:
    '#1122 obligation 1: an action on an agent whose record is gone (noRecord); "so nothing changed" added (12-02)',
  ActionNotOffered: '#1122 obligation 1: an action the agent status no longer offers (notOffered)',
  ActionNotListed: '#1122 obligation 1: an action on an agent the VTA no longer lists (notListed)',
  ActionExpired:
    'the expired failure code: an Extend, Keep it connected or memory change for an agent whose access has already ended on the VTA; nothing is sent',
  ActionNotConfirmed:
    '#1122 obligation 1: an action the VTA did not confirm: not reached, refused, or sent with no answer (unreachable)',
  ActionNotApplied: '#1122 obligation 1: an action the VTA answered whose read-back does not show it (notApplied)',
  RestoreLastMemory: '#1122 obligation 1: a Restore or memory change that would leave no memory (lastMemory)',
  ExtendNoCredential: '#1122 obligation 1: an Extend done whose new credential was not issued (vdc)',
  Removing: "283.x (eb, 12-03; IN-1281): in Remove's place while it runs; never a success before it is shown gone",
  RemoveNotAvailable:
    '#1122 obligation 1: a Remove the VTA still lists, with the step 7.10 revoke absent (revokeUnavailable)',
  RemoveNotConfirmed:
    '#1122 obligation 1: a Remove whose revoke a full listing does not show done (revokeNotConfirmed)',
  CodeWhileConnecting:
    '283.x (eb, 12-03; IN-1283): an agent code that arrived while one is being connected; never opened over it',
  CodeWaits:
    '283.x (eb, 12-03; IN-1283): an agent code opened from outside while something else is open on the AI agents tab',
  CodeNotServed: '283.x (eb, 12-03; IN-1283): a Memory access code where the VTA answered that it lacks the lane',
  CodeNotChecked: '283.x (eb, 12-03; IN-1283): a Memory access code where the VTA gave no list, so it is not known',
  MemoriesLoadFailed:
    '283.x (eb, 12-03): the memory pickers and Your memories, where the memories could not be listed; with TryAgain',
  ListLoadFailed:
    '283.7 (eb, 12-02): the AI agents list could not be read, or not within its wait; with "Try again", never a cause',
  MemoryNamesFailed:
    '283.7 (eb, 12-02): the memories\' names could not be listed and none is known; in the access line\'s place, with "Try again"',
  MemoryNameUnknown: '283.7 (eb, 12-02): a memory row whose name could not be listed, in muted text, never as its name',
  RemoveGoneUnproven: '#1122 obligation 1: a Remove with no deviceId, the entry absence unproven (goneUnproven)',
  RemoveOtherVta: 'a Remove of an agent that belongs to a VTA other than the one linked now (otherVta)',
  RevokeOtherVta: 'a Revoke of an agent that belongs to a VTA other than the one linked now (notConfirmed, otherVta)',
  OtherVtaLine: 'a row or details of an agent that belongs to a VTA other than the one linked now',
  KeepNotSaved: '#1122 obligation 1: a Keep it connected whose intent was not saved, so nothing was sent (notSaved)',
  KeepNotRecorded: '#1122 obligation 1: a Keep it connected the VTA made and the phone did not record (notRecorded)',
  KeepNoCredential: '#1122 obligation 1: a Keep it connected made whose new credential was not issued (vdc)',
  KeepConnectedStillAsking:
    '283.x (eb, 12-03; Alberto: ~25 s sheet limit): the sheet closed early and the act runs on; says it is still asking, and that the page shows the result. True whether it later succeeds or fails; no time, no "try again"',
  ExtendStillAsking:
    '283.x (eb, 12-03; Alberto: ~25 s sheet limit): the sheet closed early and the act runs on; says it is still asking, and that the page shows the result. True whether it later succeeds or fails; no time, no "try again"',
  NoVtaTitle: 'the 7.11 walk, finding 3: an agent screen with no VTA linked, which was blank',
  NoVtaBody: 'the 7.11 walk, finding 3: as above; menu is the Settings tab label',
  NoPersonaTitle: 'the 7.11 walk, finding 8: connect with no persona; IN-1213 (eb, 12-02): "Join a community first"',
  NoPersonaBody:
    'the 7.11 walk, finding 8; IN-1213 (eb, 12-02): join first, or bring them back under My VTA; menu is Settings',
  JoinCommunity: "IN-1213 (eb, 12-02): no persona, the way on is joining a community, not My VTA's home (a dead end)",
  OpenMyVta: 'the 7.11 walk, findings 3 and 8: the one way on from either',
  PersonasUnreadTitle: "#1173's review: connect when the personas could not be read, never shown as having none",
  PersonasUnreadBody: "#1173's review: as above",
  CheckAgain: "#1173's review: reads the personas again; a failed local read may well work the next time",
  WhatItSawNotTold:
    'WO-24 (7.29 C4, #1171): What it saw, a revoke notice not shown delivered (HCP 6.2.3, data.outcome abandoned)',
  // Alberto's first live run (build 283, 12-01): approved wording; §6 quotes it in the plan and canvas change that follows.
  MentionInRooms:
    "run 1 F7 (approved 12-01): the agent details' mention line, where and why; the room sheet keeps MentionAs",
  KeepConnectedHelper: 'run 1 F8 (approved 12-01): what "Keep it connected" changes, under its button',
  ChangeMemoriesHelper: 'run 1 F10 (approved 12-01): what "Change memories" does, under its label',
  RevokedOutcome: 'run 1 F11 (approved 12-01): what revoking did, on the details once revoked',
  MemoryCount_zero: 'run 1 F9 (approved 12-01): an empty memory reads "Empty", not "0 items"',
  MemoryCountNoDate_zero: 'run 1 F9 (approved 12-01): as above, with no last change',
  KeyChanged:
    '12-04: the changed-key line on the list row, the details and the chat, saying what the chat does with new messages from that key',
  // Your profile (12-05, the project lead's decision): HCP readers are never listed as AI agents; their screen says what
  // is on the person's profile and who can read it.
  YourProfile: "Your profile (12-05): the screen's title, and its row on the AI agents list and on My VTA",
  YourProfileRowSub: 'Your profile (12-05): under the row on the AI agents list',
  ProfileOnIt: "Your profile (12-05): the heading over the person's HCP notes",
  ProfileEmpty: 'Your profile (12-05): the profile was read and holds no note',
  ProfileWhoReads: 'Your profile (12-05): the heading over the readers (apps, schools, an AI agent reading by HCP)',
  ProfileNoReaders: 'Your profile (12-05): the readers were read and there is none',
  // Management Client (12-06, item 29): the card on Your profile naming the phones that answer for the person; first drafts.
  MgmtClientTitle: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientThisPhone: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientMain: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoving: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientNone: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientMakeThis: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientOther: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientConfig: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientNotEligible: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientTooMany: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientNotListed: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientLastKey: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemovalPending: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientTooManyRemovals: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientNoPendingRemoval: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientOthersListed: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientUnreachable: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientFailed: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientAdd: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientAddTitle: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientAddLooking: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientAddNone: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientAddFailed: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientMakeMain: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveThis: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveAsk: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveSelfBody: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveSelfMain: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveOtherBody: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveLostNote: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientRemoveLost: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  MgmtClientCancelRemoval: 'Management Client (12-06, plan item 29): first draft, on the Your profile card',
  ProfileLoadFailed: 'Your profile (12-05): the readers could not be read, or not within their wait; with TryAgain',
  // Your profile (12-05, the lead): deleting the notes on it (a soft delete, by withdraw). ProfileNoteDelete and
  // ProfileNoteDeleteConfirm ("Delete") are not listed: §6 already quotes "Delete", so they are settled words.
  ProfileNoteDeleteTitle: 'Your profile (12-05): the confirm before one note is deleted',
  ProfileNoteDeleteBody: 'Your profile (12-05): what deleting one note changes for the readers the person approved',
  ProfileNoteDeleteFailed: 'Your profile (12-05): under a note whose delete failed; the note stays listed',
  ProfileDeleteAll: 'Your profile (12-05): the link under the notes, only while at least one is listed',
  ProfileDeleteAllTitle_one: 'Your profile (12-05): the confirm before every listed note is deleted, with one listed',
  ProfileDeleteAllTitle_other: 'Your profile (12-05): as above, with more than one listed',
  ProfileDeleteAllBody: 'Your profile (12-05): what deleting every note changes for the readers the person approved',
  ProfileDeleteAllConfirm: "Your profile (12-05): the confirm's button for deleting every listed note",
  ProfileDeleteAllPartly: 'Your profile (12-05): after a Delete all that left some, with Try again for only those',
  ReaderUntil: "Your profile (12-05): a reader's temporary access, with its end time",
  ReaderKept: 'Your profile (12-05): a reader kept connected, with no end time',
  ReaderEnded: 'Your profile (12-05): a revoked or expired reader, with Remove',
  ReaderUnnamed: 'Your profile (12-05): a reader stored with no name',
  ReaderNameUnchecked:
    "Your profile (12-05): under each reader's name, standing on its own (the VtaAsk line needs its question)",
  // Remove past agents, 12-05: Remove on a revoked agent, asked first, and one link for every past row.
  RemovePastTitle: 'remove past agents, 12-05: the question before a revoked or expired agent is removed',
  RemovePastBody: 'remove past agents, 12-05: its body',
  RemoveAllPast: 'remove past agents, 12-05: the link under the list, shown only while a past row is listed',
  RemoveAllPastTitle: 'remove past agents, 12-05: the one question before every past row is removed',
  RemoveAllPastBody: 'remove past agents, 12-05: its body, with how many past rows there are',
  // Access ended, 12-05: an active record whose entry a full listing no longer shows (`entryGoneAt`).
  StatusAccessEnded: 'access ended, 12-05: the chip on a row whose entry the VTA no longer lists',
  AccessEndedBody: 'access ended, 12-05: the details line under it, naming Remove and Connect again',
  // eb (12-05): two base agents of one name are told apart by when each was connected.
  ConnectedOn:
    '12-05 (eb): on the list, only on base rows whose name another row shares; with the time when they share the day too',
  // One scan (12-05, the lead): what was scanned may be a site, so nothing on the HCP connect path says "agent".
  HcpConnectHeader: 'one scan (12-05): the HCP connect screen\'s header, neutral where "Connect an agent" was',
  HcpNameThisSite: 'one scan (12-05): the HCP name step with no name from the code, where "Name this agent" was',
  // 12-06 (the lead): a request opened from Requests is not named by the person; the requester's kept name, else this.
  UnnamedReader:
    '12-06 (the lead): the name of a reader opened from Requests when this phone keeps none for it; neutral, never "site"',
  // Agent's own profile access, 12-05 (approved as written, kept here until §6 quotes them): the agent's details while
  // the HCP connection its binding joins to it is live (`linked/rows.ts`, `profileAccessOf`).
  ProfileAccessUntil: "agent's own profile access, 12-05: the details line while its grant is live, with its end",
  ProfileAccess: "agent's own profile access, 12-05: as above, for a grant with no end",
  StopProfileAccess: "agent's own profile access, 12-05: the button that ends only the grant, under that line",
  StopProfileAccessTitle: "agent's own profile access, 12-05: the question before it, naming the agent",
  StopProfileAccessBody: "agent's own profile access, 12-05: its body, saying the agent stays connected",
  StopProfileAccessStop: "agent's own profile access, 12-05: the question's Stop button, beside Cancel",
  // Bridge follow-ups (12-05): an item added reads so, and a memories row says it opens.
  AddToProfileAdded:
    'bridge follow-ups (12-05): on a memory item this phone added to the profile this session, in place of "Add to my profile"',
  MemoryRowOpenHint:
    'bridge follow-ups (12-05): the screen reader hint on a "Your memories" row, now one button that opens the memory',
  // Step 7.31 part 3 (12-05): a memory item's delete, after D68 (each agent its own memory; memories are not shared
  // with sites), so the body names the agents and the profile copy, not "sites and tools".
  DeleteItemBodyAgents:
    "step 7.31 part 3 (12-05): the item delete's body, after D68; §6's earlier body named sites and tools, which read no memory",
  MemoryItemDeleteFailed: 'step 7.31 part 3 (12-05): an item delete that did not go through; the item stays listed',
  RunsOn:
    "heartbeat 1.1 (12-06): the agent's own claim of what it runs on, on its details; display only, its words say it is the agent's",
  RunsOnModel: 'heartbeat 1.1 (12-06): as above, with the model',
  OwnReadRequestTitle_one:
    "own agent's read request in its chat (12-06): who asks, what and how long; a card like the suggested note's, off by default",
  OwnReadRequestTitle_other: 'own agent read request (12-06): as above',
  OwnReadRequestCheck: 'own agent read request (12-06): the phone checks it is you before it can read',
  OwnReadRequestDecline: "own agent read request (12-06): the card's Decline",
  OwnReadRequestApproved: 'own agent read request (12-06): the card once approved',
  OwnReadRequestDeclined: 'own agent read request (12-06): the card once declined',
  OwnReadRequestNotApproved: 'own agent read request (12-06): an Approve that did not go through; the buttons stay',
  // Room info's wait (12-06): "Agents in this room" was absent until its answer, and a failed read looked like none.
  AgentsChecking: 'room info\'s wait (12-06): under "Agents in this room" until the room\'s agents are first read',
  AgentsCheckFailed:
    'room info\'s wait (12-06): under "Agents in this room" when they could not be read; pressing it reads again',
}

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
  OthersReply: '§3.13',
}
