# Agent connect: wording accepted on 2026-12-02, for the implementer

For the implementer, from the UI/UX lane. Two wording proposals were accepted as proposed on 2026-12-02: a line for a
change of memories that lands only in part, and the words for the memories' Management Client failures. This brief
gives the exact English, where each goes, and the French and Brazilian Portuguese. It also lists the words accepted
for the first live run on a phone (store build 283), which are already built, so the decided words of the day are in
one place.

**The English is decided.** The French and Portuguese are PROPOSED: no native reader has read them. Mark them proposed
in the PR too, as in `2026-12-01-agent-connect-translations.md`.

**Plan §6 moves with the keys.** The copy test (`components.test.tsx`) reads plan §6's quotes against the English keys,
so a key and its §6 line change in the same PR; until then a key is listed in `proposedCopy.ts`.

## 1. A change of memories that lands only in part

When a change of memories answers `capabilitiesNotApplied` (D61): the memories changed, but the capability change with
them (a take-back of `memory-write`) did not, and `finishTakeBacks` tries it again. Today the shared "not applied"
line shows, in the error tone (`actionLine.ts`). It gets a line of its own, in the **warn** tone, as
`ExtendNoCredential` and `KeepNotRecorded` have, since the change went through in part.

| Key                    | en                                                                                 | fr                                                                            | pt-br                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `ChangeMemoriesPartly` | Its memories changed, but what it can do with them didn't. Keyring will try again. | Ses mémoires ont changé, mais pas ce qu'il peut en faire. Keyring réessaiera. | As memórias dele mudaram, mas não o que ele pode fazer com elas. O Keyring vai tentar de novo. |

"Keyring will try again" follows `RevokeNotConfirmedBody`'s "Keyring will check again". **When:** with the next
change to the memory-change screens.

## 2. The memories' Management Client failures (C10)

`hcp/memories/managementPort.ts` (#1386) answers these failures and draws nothing ("Words are the screens'"). They
show on the memory screens of step 7.16 once C10 puts memories on HCP (Delete memory by `entries/withdraw`, edit by
`entries/revise`). **When:** with C10, which waits on §11 Q9 and on the VTA serving 0.2.

| Failure                                                     | Key                        | en                                                                                                | fr                                                                                                                          | pt-br                                                                                            |
| ----------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `unreachable`                                               | `FailUnreachable` (exists) | We couldn't reach your VTA, so nothing changed.                                                   | (exists)                                                                                                                    | (exists)                                                                                         |
| `versionConflict` (an edit)                                 | `HcpMemoryChanged`         | This memory changed after you opened it. Nothing was saved. Open it again, then make your change. | Cette mémoire a changé depuis que vous l'avez ouverte. Rien n'a été enregistré. Rouvrez-la, puis faites votre modification. | Esta memória mudou depois que você a abriu. Nada foi salvo. Abra-a de novo e faça sua alteração. |
| `notAvailable` (the VTA's `permissionDenied`; never "gone") | `HcpMemoryRefused`         | Your VTA didn't allow this, so nothing changed.                                                   | Votre VTA ne l'a pas permis, donc rien n'a changé.                                                                          | Seu VTA não permitiu isso, então nada mudou.                                                     |
| `unsupported`                                               | `HcpMemoryUnsupported`     | Your VTA can't do this yet, so nothing changed.                                                   | Votre VTA ne peut pas encore le faire, donc rien n'a changé.                                                                | Seu VTA ainda não consegue fazer isso, então nada mudou.                                         |
| `error`                                                     | `HcpMemoryFailed`          | Couldn't change the memory. Try again.                                                            | Impossible de modifier la mémoire. Réessayez.                                                                               | Não foi possível alterar a memória. Tente de novo.                                               |
| `invalidInput` (the text fails `hcpMemoryTextValid`)        | (none yet)                 | a line at the field, worded with the edit screen's design, by the text rule's limits              |                                                                                                                             |                                                                                                  |
| `off`                                                       | (none)                     | nothing shown                                                                                     |                                                                                                                             |                                                                                                  |

## 3. One agent, two identities (§11 Q11): no new words

Q11 is decided as two identities with one Revoke that ends the grant and then the entry, and "the person must never
see them as two agents". The list keeps one row per agent with its words. A grant revoke that is refused after the
entry ends is told by the existing `RevokeNotConfirmedBody` ('"{{name}}" may still have access. Keyring will check
again.').

## 4. Already built: the first live run on a phone (store build 283)

Accepted on 2026-12-01 and built; each is in `proposedCopy.ts` until plan §6 quotes it.

| Finding                       | Key                                                              | en                                                    | PR    |
| ----------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- | ----- |
| F5, the chat's strip          | `ChatWhereItAnswers`                                             | It answers when its session is open in your terminal. | #1368 |
| F7, the details' mention line | `MentionInRooms` (the room sheet keeps `MentionAs`)              | In a room, type @{{handle}} to ask it.                | #1359 |
| F8, under "Keep it connected" | `KeepConnectedHelper`                                            | Without this, it disconnects at {{time}}.             | #1359 |
| F9, an empty memory           | `MemoryCount_zero`, `MemoryCountNoDate_zero`                     | Empty, changed {{date}} / Empty                       | #1359 |
| F10, under "Change memories"  | `ChangeMemoriesHelper`                                           | Choose which of your memories it can use.             | #1359 |
| F11, once revoked             | `RevokedOutcome`                                                 | You revoked "{{name}}". Your VTA no longer lists it.  | #1359 |
| F12, a memory's delete        | `Delete`, `DeleteMemoryBody_one`/`_other` (en "the items in it") | Delete memory                                         | #1361 |
| The pairing command (stopgap) | `PairCommandLabel`, removed when D63 lands                       | Run this in a terminal on your computer:              | #1388 |

**Replaced the same day.** Seen on a phone with 283.4, the command filled the connect form. Alberto replaced the
label and the command box with one line and Share, and a link under it (#1395): `PairCommandShareLine`, "Send the
pairing command to your computer and run it. It shows a code to scan.", with `Global.Share`, and `PairCommandHowTo`,
"How to set it up", which opens the getting-started page on `main`. `PairCommandLabel` is removed; the command is no
longer drawn on the screen.

## Who does what

| Part                                   | Whose                                                |
| -------------------------------------- | ---------------------------------------------------- |
| Part 1's key, its tone and its §6 line | the lane that next changes the memory-change screens |
| Part 2's keys and §6 lines             | the lane that builds C10's screens, with C10         |
| The kit mockups and canvas frames      | the UI/UX lane                                       |
