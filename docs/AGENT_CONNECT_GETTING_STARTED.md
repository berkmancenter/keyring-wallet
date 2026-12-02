# Connect an AI agent to Keyring: getting started

This page connects a Claude Code session on your computer to Keyring on your phone. Once connected, you can chat with
it from your phone, it can use the memories you choose on your VTA, and you can add it to rooms. You can revoke it
from the phone at any time.

You need:

- Keyring on your phone, with your VTA linked (Menu > My VTA) and an identity on it.
- A computer with [Claude Code](https://claude.com/claude-code) and Rust 1.95 or newer.
- Your VTA's DID, the address you linked it with.

While agent connect is being tested, it is off by default. To turn it on: Menu > Settings, tap the version line at the
bottom 10 times, and in Developer options turn on **"AI agents: connect an agent (developer)"** (and **"Agents in
rooms (P1)"** for step 6). Then close Keyring and open it again.

## 1. Install the plugin, in one folder

```bash
git clone https://github.com/albertoleon7794/vta-agent-memory ~/src/vta-agent-memory
cd ~/src/vta-agent-memory
git checkout integration/agent-connect
scripts/install.sh
```

`install.sh` builds the plugin and puts it in `~/.cargo/bin`. It takes a few minutes. Everything else stays in this
one folder.

## 2. Add it to Claude Code

```bash
claude plugin marketplace add ~/src/vta-agent-memory
claude plugin install vta-agent-memory@vta-agent-memory
```

## 3. Start Claude Code first

```bash
claude
```

Start Claude Code in any folder, before you pair. The plugin starts with it. For now, start it **without** the
development-channels flag: messages it would push into the session are dropped until a plugin fix lands (interim).

## 4. Pair it with Keyring

On the phone, open **My Agent > AI agents > Connect an agent**. Keep Keyring open until the agent is connected.

Keyring has the command to run, already filled in: on the connect form, and after **"Paste the link instead"**, the
line "Send the pairing command to your computer and run it. It shows a code to scan." has a **Share** button. Tap it
and send the command to your computer (AirDrop, or a message to yourself), then paste it into a terminal you can see
there. It looks like this:

```bash
vta-agent-memory pair --vta-did <your VTA's DID> --granter-did <this phone's DID>
```

If your Keyring has no Share there, type it yourself. Your VTA's DID is the address you linked it with. For this
phone's DID, open **Menu > My VTA > My devices**, tap **Details** on the row marked "This phone", and copy the DID
shown.

`--granter-did` is needed for now: without it, the agent refuses Keyring's chat introduction, and your messages get no
answer (interim, until the VTA names the granter itself; a plugin change will also pass it from `/pair`).

It prints a QR code and a link, and waits for your phone. On the phone, follow the screens; their order depends on
the build. They ask you to:

- scan the code (or tap "Paste the link instead" and paste the link);
- give the agent a name, and choose the memories it may use;
- read what it asks for, then tap **Approve** and unlock with your phone's lock.

The terminal prints "Approved", and the phone says the agent is connected. On a Mac, the first run may ask for
Keychain access: choose **Always Allow**, or it waits.

## 5. Chat

On the phone, your agent is in **Contacts** as "Your AI agent". Open it and send a message. Then, in the Claude Code
session, ask it to **"check my Keyring inbox"**: it reads your message and answers, and the answer appears on your
phone (interim: once the plugin fix lands, messages arrive in the session on their own). The agent answers while its
session is open; close it, and your messages wait for it.

## 6. Rooms

In a room, open the room's details and tap **Add an agent**. Then type `@` and the agent's handle in the room to ask
it something. By default it answers only you; "Answers other people", on the agent's details, lets it act on
others' mentions too. Read the warning there before you turn it on.

To answer in rooms, the agent runs a second, room-only session:

```bash
vta-agent-memory room-session
```

Its first run asks you to sign in to Claude Code again. It uses no memories, only the rooms.

## Stop or remove it

- **For now:** close the Claude Code session. Messages wait.
- **For good:** on the phone, open the agent and tap **Revoke**. Your VTA no longer lists it.

## If something goes wrong

- **The link expired:** pairing waits five minutes. Run `pair` again; add `--force` to start over.
- **"This version of Keyring and the plugin can't connect yet":** update Keyring, or pull and re-run `install.sh`.
- **Chat stops:** close and restart Claude Code, and reopen Keyring.
- **Check the plugin:** `vta-agent-memory doctor` prints the VTA, the identity and how it connects.

More: the plugin's own `README.md`. Claude Code's `/pair` runs the pairing for you, but it does not pass
`--granter-did` yet, so use the command in step 4 for now.
