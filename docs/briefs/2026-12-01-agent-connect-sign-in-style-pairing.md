# Agent connect: sign-in style pairing, a brief for Brendan's side (2026-12-01)

> **Before you start.**
> - **This brief stands alone.** It hands Brendan's side the protocol half of a pairing decision Alberto made on
>   2026-12-01 (plan D63). It asks questions; it does not answer them. The answers are Brendan's side's to give,
>   in a spec PR into `feat/agent-connect`.
> - **Each fact is labelled:** *measured* (our lab ran it), *read* (read in source at a named commit, not run) or
>   *reported* (another party said it).

## The decision

Alberto's words, as relayed by the coordinating session, verbatim and whole:

> "go with sign-in style plus the number check and tell coorindator to ahve brendan do this since I feel like this might be something on the integratio side of the plugin which I beleive he owns and we just implement the ui/ux part"

The plan records it as D63, with the finding behind it at §11 Q14 and in
[`agent-connect-plan/2026-12-01-al-21.md`](../plans/agent-connect-plan/2026-12-01-al-21.md).

**The lab lane's reading** (*reported*, its words, not Alberto's): the agent's QR carries only its temporary key and a
reply address, with no VTA DID or phone DID typed. The phone grants it on the phone's own VTA and tells the agent which
VTA and granter. A short number shown on the phone, typed or matched in the terminal, stops a photographed QR from
attaching the agent to someone else's VTA. This replaces the typed `--vta-did` and `--granter-did`, and the VTA pin as
it works today.

**The goal:** connecting an agent is as simple as signing in with Keyring. The person scans, checks a number, approves,
and the agent is ready. Nobody types a DID.

**What must not be lost:** the pin exists so that someone who photographs the agent's code cannot attach the agent to
their own VTA and become its owner for the gate (plan D24). Under D63 the number check is what stops that.

## Who does what

- **Brendan's side: the plugin and the integration.** The pairing protocol, how the agent learns and checks its VTA and
  granter, the number check in the plugin, any VTI ask, and the plan's §3.2 rewritten to the protocol.
- **Alberto's side: Keyring's screens,** built to the spec once it is set (below).

## The protocol questions

1. **What the code carries.** Only the temporary key and a reply address, as the lab lane reads it, or more (a
   requested scope, an expiry, a display name)? Is it an `auth/oob` link, a Keyring flow link, or new? Today's P0
   fallback already shows a QR of `K_t` with its requested scope (plan §3.2, "The P0 fallback").
2. **The reply channel.** How does the phone reach the agent before the agent knows any VTA? Today the agent listens as
   its `did:key` on its pinned VTA's own mediator, and a `did:key` names no mediator (*read*, plugin at `9cf334713`;
   the hand-over note of 2026-12-01). Which mediator does an unpaired agent listen on, and is it in the code?
3. **The number.** Which side shows it and which side types or matches it? How long is it (the plan asks VTI for four
   digits, D8, §11 Q8)? What is it bound to, so a number from one attempt cannot pass another? What happens after a
   wrong number (lockout, plan §3.2)? Note: today the terminal shows the number and the person types it on the phone
   (plan §3.2 step 5). The lab lane's reading reverses that.
4. **How the agent learns its VTA and granter, and how it checks them.** The phone tells the agent, but the agent should
   not take the phone's word alone. For example, it can authenticate to the named VTA with its own key, which succeeds
   only if an entry for it exists there, and read the entry's `createdBy` from its own `acl/swap-key` answer (plan D51).
   Is that the check, and what does the number add to it?
5. **Which VTI asks still matter.**
   - **AC-36** (`auth/oob` `deviceEnrol`): its model is starter-first. The agent asks its VTA for the code, so the VTA
     comes first. Does it still fit a phone-first flow, or is the reverse direction another purpose, or no `auth/oob`
     at all?
   - **AC-39 / VTI-Q49** (the granter served to the entry; plan §10 item 27): `createdBy` is in the agent's own swap
     answer (*read*, VTI `vta-service-v0.84.0` and `v0.87.2`). `delegatedBy`, for an entry written on someone's behalf,
     is not served. Does D63's flow need `delegatedBy`?
6. **D51's `createdBy` path with `vta-sdk` 0.98.** D51 reads `createdBy` from the agent's own swap answer, which
   `vta-sdk` 0.94.0's rotation does not hand back (*read*). Keyring's fork moved to `vta-sdk` 0.98 (fork #48), after the
   commit the wallet pins (`0dea8ca0b`, wallet #1306). Does 0.98's rotation hand the entry back? If it does, the
   `--granter-did` stopgap can go for entries Keyring writes, even before D63's flow.
7. **An agent already configured.** What happens to a machine whose configuration already records a VTA (`init
   --vta-did`, `setup`), and to a re-pair with a different phone or VTA?
8. **Hosts with no terminal.** How do `/pair`, `serve --no-channel` and the headless `daemon` (`pair --notice-file`)
   show or take the number?

## What Keyring builds once the spec is set

- **The scan.** The existing scanner (`packages/core/src/modules/connected-agents/screens/ConnectScanView.tsx`) reads
  the new code.
- **The number.** Showing it on the phone, or taking it, as the spec says.
- **Approve.** The existing Approve screen (`screens/ApproveView.tsx`) with the phone's lock. The grant is made on the
  phone's own VTA.
- **The failures the spec names.** For example: a code already used, a number that does not match, an agent that
  cannot be reached.
- **The setup text in the app** (held in wallet #1347): it will say how to start pairing in the new way.

## The interim, until D63 lands

Pairing stays as built. On a machine with no configuration the agent needs `pair --vta-did <VTA DID>`, typed again to
confirm. It also needs `--granter-did <the phone's administrator DID>`, or Keyring's introduction is refused and the
chat never starts. On a real lab that DID is a `did:peer` of about a thousand characters, so it is copied, not typed
(*measured*, our lab, 2026-11-30). The plugin's `/pair` command never passes `--granter-did`, so a pairing started from
`/pair` reaches no chat (*read*: `commands/pair.md`, `src/connect/owner.rs:5-11`, at `0dea8ca0b`). Whether `/pair`
should ask for it meanwhile is Brendan's side's call.

## What to send back

- A spec PR into `feat/agent-connect` that answers the questions above and rewrites plan §3.2. It also rewords the
  lines D63 marks: D24, the pinned-VTA P0 row in the Overview, and §3.2's "The pinned VTA.".
- The plugin PRs on the fork, with the wallet pin moving as usual.
- Keyring's screen PR follows the spec.
