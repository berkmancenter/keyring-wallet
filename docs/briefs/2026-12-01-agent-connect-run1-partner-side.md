# Agent connect: the first phone runs' items in Brendan's half (2026-12-01)

> **Before you start.**
> - **This brief holds only the items of the first phone run that sit in Brendan's half** of the work split (plan
>   §7.0). The full run, with every finding and its owner, is in
>   [`agent-connect-plan/2026-12-01-al-22.md`](../plans/agent-connect-plan/2026-12-01-al-22.md).
> - **Each fact is labelled:** *measured* (a run measured it), *read* (read in source at a named commit, not run) or
>   *reported* (another party said it).

## The run

Alberto ran agent connect on his iPhone on 2026-12-01, 21:33 to 21:38 UTC, on store build 283, against a test VTA at
0.89. Pairing, connect, Revoke and Delete memory worked; the chat got no reply (*reported*, the lab lane's list of the
run).

A second run followed at about 21:50 to 22:00 UTC: Alberto's own VTA, the plugin at `integration/agent-connect` installed
locally in one folder, and paired with `--granter-did`. Keyring's grant, the introduction, the VDC grant and a chat
message all reached the agent's inbox. No reply came back (*reported*).

Alberto's word on who handles what, as relayed, whole: "tell coorindator to update the plan and take care of these on
our end but only our split half everything else getc ommunicated to Brendan for his handling of the rest that
corresponds to his split if any".

## What Alberto's side fixes, so you need not

M2 (the request storm), the Unlink row for M5, F1 to F13, F15 and F16: the screens, the copy and the app's own
requests.

## Agreed on 2026-12-01

On a call on 2026-12-01 the two maintainers agreed that your side makes these fixes, on fork #52 and the pull requests
after it (agreed on a call between the maintainers, relayed by the lab lane):

1. `meta.seq` as a string in the host's channel notification (item 5 below).
2. Inbox events marked shown only after a push succeeds, so a rejected push loses nothing (item 5).
3. The host's channel flag documented, or the channel allowlisted (item 5).
4. A one-folder install recommended, or a second `serve` for the same agent refused (item 2).
5. A mediator 403 `e.p.delivery.refused` explained, in place of "doesn't know why" (M7's message on the plugin's
   side; the refusal itself is fixed on Alberto's side, below).
6. Pairing without a typed `--granter-did`, per D63 (item 1).

Item 3 (F14, restart or reconnect) and item 4 (M5's persistence) are not in that list and stay open with your side.

## Your items

1. **M1: no chat reply without `--granter-did`.** The agent was paired with no granter declared, so it has no
   `connect-granter.json` and refuses Keyring's introduction (*reported*; *read*: the plugin at `0dea8ca0b`,
   `src/connect/owner.rs:5-11`). D63 removes the cause: pairing becomes sign-in style with a number check. Its protocol
   questions are in [`2026-12-01-agent-connect-sign-in-style-pairing.md`](./2026-12-01-agent-connect-sign-in-style-pairing.md)
   (wallet #1355). Nothing more is asked here.
2. **M3: the plugin installed at user scope.** Every Claude Code session on that computer ran `serve` as the agent;
   two `serve` processes were seen (*reported*). A closer reading (*reported*, the lane that keeps the notes, and
   partly *read* at `0dea8ca0b`, `src/connect/seen.rs:17-19`): a second `serve` keeps the memory tools, but its chat
   side stops on the seen-id lock with only a warning, and which session answers depends on which started first.
   **The question:** an install guide that says "install it in one folder", or a `serve` that refuses to start, in
   its own words, when another holds the agent? Alberto's re-test installs it locally in one folder (*reported*).
3. **F14: no restart or reconnect for the plugin from the host.** The person had no command to restart the agent's
   session or reconnect it to the mediator. What should the host offer?
4. **M5's persistence: a dead VTA is never confirmed gone across restarts.** For a VTA the phone knows but is not
   using, "not found" is kept only in memory (*read*, `feat/agent-connect` at `c83d80002`,
   `packages/core/src/modules/trust-tasks/module/vtaAgent.ts`, `otherRequests`, lines 287-294 and 1446-1475). The
   verdict needs "not found" again an hour or more later, so an app restarted in between starts again from nothing,
   and the dead VTA answers 404 at every start (*reported*: "at every app start"). The current VTA's "not found"
   is saved with its link (lines 3770-3825). Alberto's side adds a way to unlink a VTA. Making "gone" persist for the
   others is in `vtaAgent.ts`, Keyring's protocol code, which is your side's since the boundary of plan §7.0. **Update (2026-12-02):** done in #1397, shipped in OTA 283.5; nothing more is asked here.

5. **M6: the host rejects the plugin's channel push.** In the second run the host refused the push because `meta.seq`
   was a number where it wants a string, and then dropped the plugin's stdio (*reported*). The plugin puts the inbox
   view's `seq`, a number, into `meta` (*read*: `src/channel.rs:84`, at `0dea8ca0b` and at the fork's head). Channels
   also need the host's development-channels flag, which the README does not mention (*reported*; *read*: the README
   at `0dea8ca0b` has no mention of channels). This blocks every reply in a Claude Code session.
6. **The order: `pair` before `serve`** (*reported*, from the second run). Setup worked when pairing was finished
   before `serve` started. Say so wherever setup is described (the README, `/pair`), or make `serve` handle the
   other order.

**Not yours:** in the second run the mediator also refused the agent's sends to Keyring, so the VDC acceptance never
arrived and Keyring sent the grant again three times (M7). Alberto's side fixed it in #1362 (the chat key asks the
mediator to take forwarded messages too), shipped in OTA 283.2, pending the live re-test.

## A heads-up from the rooms tier, not a task

**Plan §11 Q15** (open, owner to be decided) asks whether the mention handle becomes customisable: the person picks it,
perhaps without the key-derived suffix, with "@" completion in rooms. Nothing is decided. If it changes, the plugin's
whole-handle match and its name record's `title` (`title_from_handle`, fork #41) change with it, and so does the shared
vector `handle.json`.

## What to send back

For each item, a fork PR (with the wallet pin moving as usual), a Keyring PR for M5's persistence, or a line saying it
is not to be done. A decision for M3 and F14 can be a line in your reply.
