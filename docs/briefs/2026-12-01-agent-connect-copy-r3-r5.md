# Agent connect: the copy and behaviour Alberto accepted from canvas boards R3, R4 and R5 (2026-12-01)

For the implementer (fb's lane), from the UI/UX lane. Alberto accepted every point of boards R3, R4 and R5 as proposed
on 2026-12-01 ("yes to all your recommendations on the list", relayed by the coordinator). This brief gives the exact
English for each new or changed string, where it goes, and the French and Brazilian Portuguese.

**The English is decided. The French and Portuguese below are PROPOSED:** no native reader has read them. Mark them
proposed in the PR too, as in `2026-12-01-agent-connect-translations.md`.

**One condition.** R5 point 1 (the phone's confirmation title) applies only if fb's measurement of the empty-title
cause calls for dropping the quotes. Everything else applies as written.

**§6 moves with the keys.** The copy test (`components.test.tsx`) reads plan §6's quotes against the English keys, so a
key and its §6 line change in the same PR. The §6 lines named below are on `feat/agent-connect` at `7e72de0d1`.

The canvas boards are at https://claude.ai/artifact/BPNC2tCwHcH9YnoDGYY8rd (R3 "Confirm wording after #1290", R4
"Agent chat: what a sent message shows", R5 "Walk findings of 12-01"); ask Alberto to share it if it does not open.

## R3: the confirmation step after #1290

**1. A failed phone check shows a line inside the screen, not a system alert.** On Approve, Keep it connected and
Change memories, when the phone's check fails, the sentence appears as a line under the button, and the screen or
sheet stays open for another try. A cancel still says nothing. The words are today's `CreateAgent.NotConfirmed`, so
no new translation:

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

**3. The plan says "your phone's lock" where it says "face or fingerprint".** The phone also takes its passcode. In
plan §6, each "(asks for the phone's face or fingerprint check)" and "(face or fingerprint check)" becomes "(asks for
the phone's lock: face, fingerprint or passcode)": lines 1047 (Allow), 1053 (Share), 1060 (Join), 1065 (Approve) and
1068 (Keep connected). Plan text only, no key.

**4. The owner-code sentence** (`CreateAgent.OwnerBody`, on My VTA's "Your owner code"). The code is the phone's public
identifier and "Show the code" asks nothing, so the sentence no longer says the code is protected. The `{{method}}`
placeholder goes from this sentence; `CreateAgent.Lock.*` stays, as `ApproverOfferModal.tsx` also uses it.

|       | Text                                                                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- |
| en    | This code tells your agent that this phone owns it. The key behind it never leaves this phone.                                |
| fr    | Ce code indique à votre agent que ce téléphone en est le propriétaire. La clé derrière ce code ne quitte jamais ce téléphone. |
| pt-br | Este código diz ao seu agente que este telefone é o dono dele. A chave por trás dele nunca sai deste telefone.                |

## R4: what a sent chat message shows

**1. A line under the newest message the person sent, and under that message only.** It is drawn from the send's
state (`sending`, `sent`, `paced`, `notSent`, `refused`), with the time after it, for example "Sent · 7:43 pm".

| State     | en                   | fr                     | pt-br                        |
| --------- | -------------------- | ---------------------- | ---------------------------- |
| `sending` | Sending…             | Envoi…                 | Enviando…                    |
| `sent`    | Sent                 | Envoyé                 | Enviado                      |
| `paced`   | Waiting to send      | En attente d'envoi     | Aguardando envio             |
| `notSent` | Not sent · Try again | Non envoyé · Réessayer | Não enviado · Tentar de novo |
| `refused` | Not sent             | Non envoyé             | Não enviado                  |

"Sent" means the agent's mailbox took it; never "Delivered" or "Read". "Try again" (a link, in the error colour,
like "Not sent") is offered on `notSent` only: a refusal uses up the message.

**2. The strip above the chat** says what the data supports. It replaces today's "Not connected right now" in the
chat only; the list row's status `StatusUnreachable` is unchanged. Plan §6 line 1092 changes with it.

| When                                              | en                                                           | fr                                                                       | pt-br                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| before the agent's first message                  | "{{name}}" hasn't answered yet. Messages wait for it.        | « {{name}} » n'a pas encore répondu. Les messages l'attendent.           | "{{name}}" ainda não respondeu. As mensagens esperam por ele.         |
| after it has answered, then 20 minutes of silence | "{{name}}" hasn't answered in a while. Messages wait for it. | « {{name}} » n'a pas répondu depuis un moment. Les messages l'attendent. | "{{name}}" não responde há algum tempo. As mensagens esperam por ele. |

Never "isn't running": Keyring cannot tell a closed session from a busy one.

## R5: the walk findings of 2026-12-01

**1. The phone's confirmation title (CONDITIONAL on fb's measurement).** Only if the measurement shows the quotes
cause the empty title: fixed words in the prompt's title, the name in the prompt's description line, which the
library already takes.

| Act               | Title (en)          | Description (en)              | fr                                                              | pt-br                                             |
| ----------------- | ------------------- | ----------------------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| Approve           | Connect an AI agent | {{name}}, for 4 hours         | Connecter un agent IA / {{name}}, pour 4 heures                 | Conectar um agente de IA / {{name}}, por 4 horas  |
| Extend            | Extend for 4 hours  | {{name}}                      | Prolonger de 4 heures / {{name}}                                | Prolongar por 4 horas / {{name}}                  |
| Keep it connected | Keep it connected   | {{name}}, until you revoke it | Le garder connecté / {{name}}, jusqu'à ce que vous le révoquiez | Mantê-lo conectado / {{name}}, até você revogá-lo |
| Change memories   | Change memories     | {{name}}: {{memory}}          | Modifier les mémoires / {{name}} : {{memory}}                   | Alterar memórias / {{name}}: {{memory}}           |

**2. Extend gets a sheet of its own** instead of the whole connect approval, with no "Only continue if you ran the
command in your own terminal just now.". The sheet's title is a screen's, not the prompt's: whatever point 1 settles,
the phone's prompt for Extend takes point 1's title, never this one.

|       | Title                    | Body                                                                          | Button                                           |
| ----- | ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------ |
| en    | Extend "{{name}}"?       | It stays connected for 4 more hours, until {{time}}. Nothing else changes.    | Extend (`ConnectedAgents.Extend`), and "Not now" |
| fr    | Prolonger « {{name}} » ? | Il reste connecté 4 heures de plus, jusqu'à {{time}}. Rien d'autre ne change. | Prolonger, « Pas maintenant »                    |
| pt-br | Prolongar "{{name}}"?    | Ele continua conectado por mais 4 horas, até {{time}}. Nada mais muda.        | Prolongar, "Agora não"                           |

"Not now" is the app's existing string in each language; the two words above are only a reading aid. Plan §6 gains the
sheet beside the agent details' Extend (line 1022's table names Extend; the copy goes in §6's list near "Keep it
connected", line 1068).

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

| Part                                                                                             | Whose                                                                    |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| The keys and locale strings above, plan §6's lines, the screens' behaviour (R3 1, R4, R5 2 to 6) | fb's lane, in one PR or several                                          |
| R5 1                                                                                             | fb, after the measurement; if it calls for the quotes to go, these words |
| The kit mockups and the canvas boards that follow                                                | the UI/UX lane                                                           |
