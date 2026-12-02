# Agent connect: the D63 pairing screens and words, for the implementer (2026-12-02)

For the implementer (fb's lane, PR-2 of D63), from the UI/UX lane. Alberto approved the proposal as written on
2026-12-02 ("Approve all"): frames D1 to D12, six new strings, and the strings reused below. The protocol is Brendan's
side's, in the plan's D63 row, [`2026-12-01-bam-4.md`](../plans/agent-connect-plan/2026-12-01-bam-4.md) (finding 2, the
flow; finding 6, the messages; finding 8, naming the VTA and the granter) and
[`2026-12-02-bam-5.md`](../plans/agent-connect-plan/2026-12-02-bam-5.md) (R1 to R12). Where this brief and those two
disagree on the protocol, they win; on words and layout, this brief does.

**The English is decided.** The French and Portuguese are PROPOSED: no native reader has read them. Mark them proposed
in the PR too.

**Plan §6 moves with the keys.** The copy test (`components.test.tsx`) reads plan §6's quotes against the English keys,
so a key and its §6 line change in the same PR; until then a key is listed in `proposedCopy.ts`.

## 1. The number is typed on the phone

The terminal prints the six-digit number; the person types it on the phone; the agent checks it once (bam-4 finding 2
step 4, R8). The phone never shows the number and never asks the person to compare. That direction is the check: if
the agent sent the number to the phone, whoever photographed the code would receive it too.

## 2. Behind the switch: what stays the default

D63 is behind a switch, off by default, until it works on a real VTA (it waits on the `vta-sdk` release that names the
granter).

| The switch | The connect form                                                                                    | The scan view's paste step          | The number step              |
| ---------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------- |
| Off        | today's: the Share row and "How to set it up" (#1395)                                               | today's: the Share row and its link | today's (two or four digits) |
| On         | D1: the terminal helper and "How to set it up"; no Share, no command, no DID anywhere on the screen | no Share row                        | D4: six digits               |

When D63 becomes the default, `pairCommand.ts`, `PairCommandRow` and `PairCommandShareLine` are removed (their
`TODO(D63)` markers), and the getting-started page gets a D63 step 4 (run `pair` or `/pair`, scan, type the number), on
`main` and `feat/agent-connect` together.

## 3. The frames

| Frame | Screen                               | What it shows                                                                                                                                                                                                                                                                                                                                            |
| ----- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1    | Connect form, switch on              | Today's form; the row under the memories is the terminal icon with `TerminalHelper` and, under it, `PairCommandHowTo` ("How to set it up"), with no Share.                                                                                                                                                                                               |
| D2    | Scan                                 | Today's scan step in the standard scanner frame (#1353).                                                                                                                                                                                                                                                                                                 |
| D3    | Waiting                              | The robot at the connecting step's size (#1367), a spinner, `PairWaitingTerminal`. Shown after the claim is sent, until `waiting` arrives, and again after the number is sent, until the verdict arrives. The resend at 10 s is not shown.                                                                                                               |
| D4    | Number                               | `NumberTitle`, `NumberBodySixDigits`, six boxes labelled `NumberFieldLabel`, each announced with `NumberDigitFilled`, and "Continue". Spaces and hyphens typed or pasted are removed ("004 217" and "004-217" fill the boxes); any other character is not taken; Continue is enabled at exactly six digits; leading zeros are kept. One send, no retype. |
| D5    | Approve                              | Today's Approve, with `ApproveCheckNames` added: the VTA by its host name (a `did:web` or `did:webvh`, up to 40 characters) or fingerprint, and the granter by fingerprint (bam-4 finding 8, the shared function and vector). No countdown is shown.                                                                                                     |
| D6    | Connected                            | Today's connected step (#1367).                                                                                                                                                                                                                                                                                                                          |
| D7    | A wrong number                       | `FailWrongNumber`. Counts toward the lockout.                                                                                                                                                                                                                                                                                                            |
| D8    | Code already used                    | `FailSpent`.                                                                                                                                                                                                                                                                                                                                             |
| D9    | No answer                            | `FailNoTerminal`.                                                                                                                                                                                                                                                                                                                                        |
| D10   | Too late                             | `FailTooLate`.                                                                                                                                                                                                                                                                                                                                           |
| D11   | Already connected elsewhere          | `FailPinMismatch`. Names nothing (R12); the terminal says which.                                                                                                                                                                                                                                                                                         |
| D12   | Expired, locked, or unreadable       | `FailExpired`; `FailLocked_one`/`_other`; `FailGeneric`.                                                                                                                                                                                                                                                                                                 |
| D13   | AI agents list, a grant not taken up | The row of an agent whose grant landed and that has not taken it up: `StatusWaitingForAgent` and "Remove" inside the ten minutes after the grant; then today's "Not finished" row. Section 6.                                                                                                                                                            |

D7 to D12 are the existing failure screen (`ConnectFailureView`) with its line and "Close" (`Global.Close`). None offers "Try again": a new
`pair` in the terminal is the only way on.

## 4. Which answer shows which screen

| What the phone gets (bam-5)                                                        | Screen                    |
| ---------------------------------------------------------------------------------- | ------------------------- |
| `waiting` after the claim                                                          | D4                        |
| `proceed` after the number                                                         | D5                        |
| `refused` `numberMismatch`                                                         | D7 (one lockout count)    |
| `refused` `claimed`                                                                | D8                        |
| `refused` `expired`                                                                | D12, `FailExpired`        |
| `refused` `pinMismatch`                                                            | D11                       |
| no valid answer 20 s after a send (one identical resend at 10 s)                   | D9                        |
| `proceed` with under 10 s left, or the grace over before the VTA answers the grant | D10 (nothing is sent)     |
| a verdict that fails the schema or carries an unknown result or code               | D12, `FailGeneric`        |
| three `numberMismatch` in 60 minutes (Keyring's own lockout)                       | D12, `FailLocked`         |
| a verdict from another key, for another request, or to another key (R9)            | nothing: the wait goes on |

The countdown follows R3: on the first `proceed`, `remaining = graceEndsAt − issuedAt`, ended at the local receipt time
plus `remaining`, never compared with the phone's clock. The 20 s, 10 s and 120 s figures are bam-5's assumptions, not
yet measured on a phone.

A grant the VTA records under another administrator (bam-4 finding 2 step 9, `createdBy`) is refused on the terminal
only. The phone has no line for it for now.

## 5. The words

New keys:

| Key                     | en                                                                                    | fr                                                                                         | pt-br                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `PairWaitingTerminal`   | Waiting for your terminal.                                                            | En attente de votre terminal.                                                              | Aguardando seu terminal.                                                          |
| `NumberBodySixDigits`   | Type the six digits your terminal shows. You get one try.                             | Tapez les six chiffres affichés par votre terminal. Vous avez un seul essai.               | Digite os seis dígitos que seu terminal mostra. Você tem uma tentativa.           |
| `ApproveCheckNames`     | Check that your terminal shows the same: VTA {{vta}}, approved by {{granter}}.        | Vérifiez que votre terminal affiche la même chose : VTA {{vta}}, approuvé par {{granter}}. | Confira se seu terminal mostra o mesmo: VTA {{vta}}, aprovado por {{granter}}.    |
| `FailNoTerminal`        | Couldn't reach your terminal. Run the command again.                                  | Impossible de joindre votre terminal. Relancez la commande.                                | Não foi possível alcançar seu terminal. Execute o comando de novo.                |
| `FailTooLate`           | It took too long, so nothing was connected. Run the command again.                    | Cela a pris trop de temps, donc rien n'a été connecté. Relancez la commande.               | Demorou demais, então nada foi conectado. Execute o comando de novo.              |
| `FailPinMismatch`       | This agent is already connected to another VTA or administrator. Check your terminal. | Cet agent est déjà connecté à un autre VTA ou administrateur. Vérifiez votre terminal.     | Este agente já está conectado a outro VTA ou administrador. Confira seu terminal. |
| `StatusWaitingForAgent` | Waiting for the agent                                                                 | En attente de l'agent                                                                      | Aguardando o agente                                                               |

Reused unchanged: `TerminalHelper`, `PairCommandHowTo`, `NumberTitle`, `NumberFieldLabel`, `NumberDigitFilled`, every
Approve line, the connected step's lines, `FailWrongNumber`, `FailSpent`, `FailExpired`, `FailLocked_one`/`_other` and
`FailGeneric`. "Run the command again" follows `FailExpired` and `FailSpent`; bam-5's "Run `pair` again" is the
terminal's.

## 6. A grant the agent never takes up

Added the same day: Alberto picked this on 2026-12-02 from three options.

Pairing can stop after Approve with the grant landed: the VTA wrote the entry, and the agent never took it up (it
stopped waiting at `graceEndsAt`, or its terminal closed). The app already records such a pairing at once as a
"Not finished" row with "Remove", and removes its entry on its own ten minutes after the grant (plan §3.2 step 10,
§3.10). D13 changes only what that row says while Keyring is still waiting:

- Inside the ten minutes after the grant, by this phone's clock, the status reads `StatusWaitingForAgent`, "Waiting
  for the agent", with "Remove".
- After that, today's row, unchanged: `StatusNotFinished`, `NotFinishedLine` ("It didn't finish connecting.") and
  "Remove".
- The action is "Remove", not "Unlink": in Keyring "Unlink" is the phone's link to its VTA. "Remove" ends the pairing
  and its entry, both halves (plan §11 Q11).
- The Connect screen does not change ("Connecting…" until confirmed): an agent that saw the entry in time still
  finishes after `graceEndsAt`, so the countdown alone cannot tell that it gave up.

## Who does what

| Part                                                        | Whose               |
| ----------------------------------------------------------- | ------------------- |
| The keys, the screens behind the switch, plan §6's lines    | fb's lane, D63 PR-2 |
| The kit mockups and the canvas frames                       | the UI/UX lane      |
| The protocol, the plugin, and the shared fingerprint vector | Brendan's side      |
