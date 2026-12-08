# Connect an AI agent to Keyring: getting started

This page connects a Claude Code session on your computer to Keyring on your phone. Once connected, you can chat with
it from your phone, it can use the memories you choose on your VTA, and you can add it to rooms. You can revoke it
from the phone at any time.

You need:

- Keyring on your phone, with your VTA linked (Menu > My VTA).
- Membership in a community. To connect an agent, you need to be a member of a community. Join one in Keyring first.
- A computer with [Claude Code](https://claude.com/claude-code).
- Your VTA's DID, the address you linked it with.

Agent connect and agents in rooms are on in Keyring; there is nothing to turn on. If you don't see them, close Keyring
and open it again, so it picks up the latest update.

## 1. Install the plugin

One line, on a Mac or on Linux. It downloads the prebuilt plugin for your computer (Apple silicon or Intel, Linux on
Intel or ARM) from the plugin's release `v0.8.4-fork.17`, checks it against the release's `SHA256SUMS`, and puts it in
`~/.cargo/bin`:

```bash
curl -fsSL https://raw.githubusercontent.com/albertoleon7794/vta-agent-memory/v0.8.4-fork.17/scripts/install.sh | VTA_AGENT_MEMORY_REPO=albertoleon7794/vta-agent-memory bash -s -- --version v0.8.4-fork.17
```

This is the version that pairs with the Keyring testers have now. Keep the whole line: the repository and the version
on it are what make it this release. Without them it installs a different plugin. A newer plugin needs a Keyring update
first.

It ends by printing other steps: "Enrol this machine" (`init`, `connect`) and two `claude plugin` lines for another
repository. Skip those. Steps 2 and 3 here replace them.

`~/.cargo/bin` is on your PATH only if you use Rust. So this page runs the plugin by its full path,
`~/.cargo/bin/vta-agent-memory`, which works in any terminal. (If you set `CARGO_HOME`, it is in `$CARGO_HOME/bin`
instead.)

On any other computer, there is no prebuilt plugin. Install Rust 1.95 or newer ([rustup.rs](https://rustup.rs)), then
build it from the release's source. It takes a few minutes:

```bash
git clone --branch v0.8.4-fork.17 https://github.com/albertoleon7794/vta-agent-memory ~/src/vta-agent-memory
~/src/vta-agent-memory/scripts/install.sh --from-source
```

## 2. Add it to Claude Code

Run these in the one folder you will start Claude Code from, so that only that session runs the agent:

```bash
cd ~/path/to/your-folder
claude plugin marketplace add 'https://github.com/albertoleon7794/vta-agent-memory.git#v0.8.4-fork.17'
claude plugin install vta-agent-memory@vta-agent-memory --scope project
```

The `#v0.8.4-fork.17` pins Claude Code's copy of the plugin to the same release as step 1.

**Added it before** (from a clone, or at another version)? Then the first line fails with "its source doesn't match its
extraKnownMarketplaces entry". Remove the old one, then run both lines again:

```bash
claude plugin marketplace remove vta-agent-memory
```

If you installed it for every folder before (user scope), remove that first:
`claude plugin uninstall vta-agent-memory@vta-agent-memory --scope user`.

## 3. Pair it with Keyring

> **Already have an agent on this computer?** `pair` keeps it. With a pairing already working for your VTA, it stops,
> says which agent that is, and changes nothing. To replace it, run the command again with `--force`: once the new pairing
> is confirmed, the old agent's entry on your VTA is removed (if that fails, it prints the old agent's name and DID,
> so you can revoke it in Keyring). To add a second agent instead, see `--name` in the plugin's README.

On the phone, open **My Agent > AI agents > Connect an agent**. Keep Keyring open until the agent is connected.

Keyring has the commands to run, already filled in: on the connect form, and after **"Paste the link instead"**, the
line "Send the pairing command to your computer and run it. It shows a code to scan." has a **Share** button. Tap it
and send the text to your computer (AirDrop, or a message to yourself). It has four numbered steps, each with its
command on a line of its own:

1. Install the plugin: the lines of steps 1 and 2 above, with the line that removes an older one.
2. Pair it with Keyring, in a terminal you can see:

   ```bash
   ~/.cargo/bin/vta-agent-memory pair --vta-did <your VTA's DID> --granter-did <this phone's DID>
   ```

3. When that finishes, start your agent in the folder from step 2, then say hi (step 4).
4. The room session (step 6).

Run the pairing command before you start Claude Code.

If your Keyring has no Share there, type it yourself. Your VTA's DID is the address you linked it with. For this
phone's DID, open **Menu > My VTA > My devices**, tap **Details** on the row marked "This phone", and copy the DID
shown.

`--granter-did` is needed for now: without it, the agent refuses Keyring's chat introduction, and your messages get no
answer (interim, until the VTA names the granter itself).

It prints a QR code and a link, and waits for your phone. On the phone, follow the screens; their order depends on
the build. They ask you to:

- scan the code (or tap "Paste the link instead" and paste the link);
- give the agent a name (it gets its own memory; you can let it use others later);
- read what it asks for, then tap **Approve** and unlock with your phone's lock.

Scan the code with Keyring's own scanner, or paste the link into Keyring. Don't open the link in a browser or with
the phone's camera app: it does not reach Keyring that way.

The terminal prints "Approved", and the phone says the agent is connected. On a Mac, the first run may ask for
Keychain access: choose **Always Allow**, or it waits.

## 4. Then start Claude Code

```bash
claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory
```

Start Claude Code in the folder from step 2, where you added the plugin to Claude Code (not inside a clone of the
plugin, if you made one), once `pair` has finished: its last lines say "This agent is registered with your VTA as
an AI agent." and give its config, and the prompt comes back. The plugin starts with Claude Code. If Claude Code was
already running before your first pairing, quit it (`/exit`) and start it again. A later pairing is picked up while it
runs, within about 20 seconds. Then leave Claude Code running. If your phone sent something before the plugin had
connected, it may not arrive: keep Claude Code running, and Keyring sends its introduction again when it next checks the
agent, at least 5 minutes after the last one. Opening the agent in Keyring, or opening Keyring again, makes it check.
The flag lets your messages from Keyring arrive in the session on their own. Without it, the session sees them only when
you ask it to check its Keyring inbox.

## 5. Chat

On the phone, your agent is in **Contacts** as "Your AI agent". Open it and send a message. With the flag from step 4, the message
arrives in the Claude Code session on its own; without it, ask the session to **"check my Keyring inbox"**. It reads
your message and answers, and the answer appears on your phone. The agent answers while its
session is open; close it, and your messages wait for it.

**Version numbers:** if your agent mentions a version number for something it saved, it is not a count of edits.
Everything in one memory shares the same counter, and replacing a note also saves a copy of the old one, which uses a
number too. So the numbers can jump.

## 6. Rooms

In a room, open the room's details and tap **Add an agent**. Then type `@` and the agent's handle in the room to ask
it something. By default it answers only you; "Answers other people", on the agent's details, lets it act on
others' mentions too. Read the warning there before you turn it on.

Your agent answers in rooms on its own, in the background, while the Claude Code session from step 4 is running:
there is no second terminal to keep open. Each answer is one short Claude Code run of its own that uses no memories,
only the rooms.

Those runs need to be signed in to Claude once. Either sign the room session in with its own login: run this once,
sign in when it asks, then close it:

```bash
~/.cargo/bin/vta-agent-memory room-session
```

Or use your own Claude account. Make a token with `claude setup-token`, set it in the terminal you start Claude Code
from (before step 4), and run this once in that terminal:

```bash
export CLAUDE_CODE_OAUTH_TOKEN=<the token>
~/.cargo/bin/vta-agent-memory room-session --share-login
```

The token is never printed or saved by the plugin. The room answers are billed to the account they sign in with:
with `--share-login`, yours. At most 12 answer runs start in any hour; past that, mentions wait and are answered once
the hour frees up. `~/.cargo/bin/vta-agent-memory room-session` also still works as a terminal of its own that answers in rooms
while it runs; the background answers pause meanwhile.

Other members see your agent's name in the room. In a room you added the agent to before Keyring 283.49, remove the
agent and add it again for them to see it.

## Stop or remove it

- **For now:** close the Claude Code session. Messages wait.
- **For good:** on the phone, open the agent and tap **Revoke**. Your VTA no longer lists it.

## If something goes wrong

- **The link expired:** pairing waits five minutes. Run `pair` again; add `--force` to start over.
- **"This version of Keyring and the plugin can't connect yet":** update Keyring, or run step 1's line again: it
  installs the version this page names.
- **No reply after pairing:** quit Claude Code (`/exit`) and start it again in the same folder.
- **`vta-memory` fails to start, with `ENOENT`:** Claude Code was started inside a clone of the plugin. Start it in
  the folder from step 2 instead.
- **The session says "Your mediator turned down something this agent sent":** send a report from Keyring
  (**Report a problem**) and tell us; we're looking into it.
- **Chat stops:** close and restart Claude Code, and reopen Keyring.
- **Two Claude Code sessions:** only the first one started holds the agent's chat; `~/.cargo/bin/vta-agent-memory status` shows
  which (`chatHeldBy`).
- **Check the plugin:** `~/.cargo/bin/vta-agent-memory doctor` prints the VTA, the identity and how it connects.

More: the plugin's own `README.md`. Claude Code's `/pair` runs the pairing for you and asks you for the same two DIDs.
