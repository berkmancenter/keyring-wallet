# Agent connect: three accepted wording proposals, for the implementer (2026-12-01)

For the implementer (fb's lane), from the UI/UX lane. Three wording proposals were accepted as proposed on 2026-12-01:
the confirmation step after #1290, what a sent chat message shows, and the findings of the 2026-12-01 lab walk
(companion `2026-12-01-al-2.md`). This brief gives the exact English for each new or changed string, where it goes,
and the French and Brazilian Portuguese.

**The English is decided, except where a line says it is a new proposal or replaces an accepted sentence.** The French
and Portuguese are PROPOSED: no native reader has read them. Mark them proposed in the PR too, as in
`2026-12-01-agent-connect-translations.md`.

**Conditional.** Part 3 point 1 (the phone's confirmation title) applies only if fb's measurement of the empty-title
cause calls for dropping the quotes.

**Plan §6 moves with the keys.** The copy test (`components.test.tsx`) reads plan §6's quotes against the English keys,
so a key and its §6 line change in the same PR. Line numbers are on `feat/agent-connect` at `7e72de0d1`.

## 1. The confirmation step after #1290

**1. A failed phone check shows a line inside the screen, not a system alert,** on all four acts: Approve, Extend,
Keep it connected and Change memories. The line sits under the act's button, and the screen or sheet stays open for
another try. A cancel still says nothing. The words are today's `CreateAgent.NotConfirmed`, so no new translation:

|       | Text                                                                            |
| ----- | ------------------------------------------------------------------------------- |
| en    | Keyring couldn't confirm it's you. Try again, or use your passcode.             |
| fr    | Keyring n'a pas pu confirmer que c'est vous. Réessayez, ou utilisez votre code. |
| pt-br | O Keyring não conseguiu confirmar que é você. Tente de novo ou use seu código.  |

**2. The no-screen-lock sentence for an AI agent, as new agent-connect keys.** `CreateAgent.NeedsScreenLockIos` and
`NeedsScreenLockAndroid` stay as they are for the person's own VTA agent; agent connect gets its own pair.

|       | Android                                                                                                                                                                                                                        | iPhone                                                                                                                                                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| en    | Keyring checks it's you with your phone's lock before an AI agent gets access. Turn on a fingerprint, face unlock or a screen lock in Settings first.                                                                          | Keyring checks it's you with your phone's lock before an AI agent gets access. Turn on Face ID, Touch ID or a passcode in Settings first.                                   |
| fr    | Keyring vérifie que c'est vous grâce au verrouillage de votre téléphone avant qu'un agent IA obtienne un accès. Activez d'abord une empreinte, le déverrouillage par le visage ou un verrouillage d'écran dans les Paramètres. | Keyring vérifie que c'est vous grâce au verrouillage de votre téléphone avant qu'un agent IA obtienne un accès. Activez d'abord Face ID, Touch ID ou un code dans Réglages. |
| pt-br | O Keyring confirma que é você com o bloqueio do seu telefone antes que um agente de IA tenha acesso. Ative primeiro uma impressão digital, o desbloqueio facial ou um bloqueio de tela nas Configurações.                      | O Keyring confirma que é você com o bloqueio do seu telefone antes que um agente de IA tenha acesso. Ative primeiro o Face ID, o Touch ID ou um código nos Ajustes.         |

**3. The plan says "the phone's lock" where it says "face or fingerprint".** The phone also takes its passcode. Every
"face or fingerprint" in the plan becomes "the phone's lock (face, fingerprint or passcode)" or, inside a sentence,
"the phone's lock":

- in §6: lines 1047 (Allow), 1053 (Share), 1060 (Join), 1065 (twice: the Approve button's bracket, and "The screen
  calls the phone's face or fingerprint check and only then approves") and 1068 (Keep connected);
- outside §6: lines 19 (the Overview's summary), 29 (the flowchart's "Approve, with face or fingerprint"), 45 and 69
  (the mockup captions under 05 and 20).

Plan text only, no key.

**4. The owner-code sentence** (`CreateAgent.OwnerBody`, on My VTA's "Your owner code"). It REPLACES the accepted
sentence "The key behind it never leaves this phone.", which was found untrue: the key is a software key in the
person's Keyring wallet, and a wallet export (Menu, Wallet Backup) copies it. What holds is that the code is a public
identifier and that its key is kept in the wallet:

|       | Text                                                                                                                                                        |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| en    | This code tells your agent that this phone owns it. The code isn't secret; the key that goes with it stays in your Keyring wallet.                          |
| fr    | Ce code indique à votre agent que ce téléphone en est le propriétaire. Ce code n'est pas secret ; la clé qui va avec reste dans votre portefeuille Keyring. |
| pt-br | Este código diz ao seu agente que este telefone é o dono dele. Este código não é secreto; a chave que o acompanha fica na sua carteira Keyring.             |

The `{{method}}` placeholder goes from this sentence, and `ownerLockWords.test.ts` (which asserts that `OwnerBody`
holds `{{method}}`) changes with it. `CreateAgent.Lock.*` stays: `ApproverOfferModal.tsx` also reads it.

## 2. What a sent chat message shows

**1. A line under the newest message the person sent, and under that message only.** The word is drawn from the
send's delivery state; each state is defined by the event that sets it:

| State     | Set when                                                                                                                                                                                                   | en                   | fr                     | pt-br                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------------- | ---------------------------- |
| `sending` | the message is stored and handed to the carrier, with no answer yet                                                                                                                                        | Sending…             | Envoi…                 | Enviando…                    |
| `sent`    | our mediator did not refuse it (it took the forward, or no refusal came within the bound); not that the agent has it                                                                                       | Sent                 | Envoyé                 | Enviado                      |
| `paced`   | the mediator answered queue-full for this peer; it is resent on its own after the wait                                                                                                                     | Waiting to send      | En attente d'envoi     | Aguardando envio             |
| `notSent` | the carrier could not reach the agent (no mediator, sign-in failed, the agent has no account there yet, transport failed, the session stopped first), or the send failed before the carrier; offered again | Not sent · Try again | Non envoyé · Réessayer | Não enviado · Tentar de novo |
| `refused` | the mediator is closed to this phone or refused the message; never offered again                                                                                                                           | Not sent             | Non envoyé             | Não enviado                  |

"Sent" is never "Delivered" or "Read". "Try again" (a link, in the error colour, like "Not sent") is offered on
`notSent` only, as the code's retry is. **New proposal, beyond what was accepted:** the line may carry the message's
time after it ("Sent · 7:43 pm"), since the bubble already shows the time; draw it only if that is agreed.

**2. The strip above the chat** replaces today's "Not connected right now" in the chat only (the list row's
`StatusUnreachable` is unchanged; plan §6 line 1092 changes with it). It shows when the code's `notConnected` holds:
no heartbeat and no reply within 20 minutes, or neither ever (`control.ts`, `connectionState`). Which sentence:

| Input                                             | en                                                           | fr                                                                       | pt-br                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| the chat holds no message received from the agent | "{{name}}" hasn't answered yet. Messages wait for it.        | « {{name}} » n'a pas encore répondu. Les messages l'attendent.           | "{{name}}" ainda não respondeu. As mensagens esperam por ele.         |
| the chat holds a message received from the agent  | "{{name}}" hasn't answered in a while. Messages wait for it. | « {{name}} » n'a pas répondu depuis un moment. Les messages l'attendent. | "{{name}}" não responde há algum tempo. As mensagens esperam por ele. |

The choice reads the chat's received messages, not `lastReplyAt`, which also counts the pairing's acceptance and so would hide "yet".
Edge cases: an agent that has never written but whose heartbeat is fresh is not `notConnected`, so no strip shows; an
agent that last answered long ago, with nothing asked since, shows "hasn't answered in a while" once 20 minutes pass
without a heartbeat, which stays true. Never "isn't running": Keyring cannot tell a closed session from a busy one.

## 3. The findings of the 2026-12-01 walk

**1. The phone's confirmation title (CONDITIONAL on fb's measurement).** Only if the measurement shows the quotes cause
the empty title. On Android the prompt has a title and a description line; on iPhone only the title shows
(`react-native-keychain` 10 takes `description` and `subtitle` on Android only). The agent's name must be in what the
person reads at that moment, so it goes in the title, without quotes, on both platforms; the description adds the rest
on Android. **New proposal, not yet decided:** this changes the accepted wording, which put the name only in the description and so
would not show it on an iPhone. No title here holds a quote mark or an apostrophe; if the measurement implicates any
quote-like character, the French description "Jusqu'à…" needs rewording too.

| Act               | Title (both)                                                                                                      | Description (Android only)                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Approve           | en: Connect {{name}} · fr: Connecter {{name}} · pt-br: Conectar {{name}}                                          | en: For 4 hours · fr: Pendant 4 heures · pt-br: Por 4 horas                                |
| Extend            | en: Extend {{name}} · fr: Prolonger {{name}} · pt-br: Prolongar {{name}}                                          | en: For 4 more hours · fr: Pendant 4 heures de plus · pt-br: Por mais 4 horas              |
| Keep it connected | en: Keep {{name}} connected · fr: Garder {{name}} connecté · pt-br: Manter {{name}} conectado                     | en: Until you revoke it · fr: Jusqu'à ce que vous le révoquiez · pt-br: Até você revogá-lo |
| Change memories   | en: Change memories for {{name}} · fr: Modifier les mémoires de {{name}} · pt-br: Alterar as memórias de {{name}} | en: {{memory}} · fr: {{memory}} · pt-br: {{memory}}                                        |

French "Pendant 4 heures" follows the app's existing `ApproveUntil`.

**2. Extend gets a sheet of its own** instead of the whole connect approval, with no "Only continue if you ran the
command in your own terminal just now.". The sheet's title is a screen's, not the prompt's: the phone's prompt for
Extend takes point 1's title, never this one.

|       | Title                    | Body                                                                          | Buttons                                                      |
| ----- | ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| en    | Extend "{{name}}"?       | It stays connected for 4 more hours, until {{time}}. Nothing else changes.    | Extend (`ConnectedAgents.Extend`), Not now (`Global.NotNow`) |
| fr    | Prolonger « {{name}} » ? | Il reste connecté 4 heures de plus, jusqu'à {{time}}. Rien d'autre ne change. | the same keys                                                |
| pt-br | Prolongar "{{name}}"?    | Ele continua conectado por mais 4 horas, até {{time}}. Nada mais muda.        | the same keys                                                |

Plan §6 gains the sheet beside "Keep it connected" (line 1068); line 1022's table already names Extend.

**3. The memory list shows the change.** After Allow or Stop using, the tick changes as soon as the VTA confirms. If
the change fails, the tick goes back and the screen shows one line:

|       | Text                                                      |
| ----- | --------------------------------------------------------- |
| en    | Couldn't change its memories. Try again.                  |
| fr    | Impossible de modifier ses mémoires. Réessayez.           |
| pt-br | Não foi possível alterar as memórias dele. Tente de novo. |

**4. The app lock keeps a connect in progress.** After the 5-minute lock and the unlock, the connect returns to the
step it was on, with the name and choices kept; if the terminal's code has expired by then, the existing expired
screen shows. No new words.

**5. "Show the code" clears the fixed button.** On My VTA's owner-code step, "Show the code" moves up beside "Copy" and
"Share", and the page gets bottom space the height of the fixed "It's online — connect" button, so nothing sits or
scrolls under it. No new words.

**6. Fields stay above the keyboard.** The agent chat's composer (seen covered on Android on 2026-12-01), and the
connect flow's paste and number fields once checked, stay above the keyboard while it is open, on Android and iPhone.
No new words.

## Who does what

| Part                                                                                            | Whose                                                                    |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| The keys and locale strings above, plan §6's and the plan's other lines, the screens' behaviour | fb's lane, in one PR or several                                          |
| Part 3 point 1                                                                                  | fb, after the measurement; if it calls for the quotes to go, these words |
| The kit mockups that follow                                                                     | the UI/UX lane                                                           |
