// The mockups for agent-connect-plan.md, drawn with scripts/plans/mockup-kit. Every visible string is copied from the
// plan's section 6 copy (or is the app's own string); `<…>` stand-ins mark what the plan does not define and carry the
// "assumed" marker. Names, owners, rooms, memories and dates ("Notes helper", "Ada", "Campus notes", "Education",
// "23 December 2026") are sample data. The notes are annotations. Regenerate after any change here, to section 6's
// copy, or to the theme tokens:
//   node --experimental-strip-types docs/plans/agent-connect-plan/mockups/mockups.ts
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONTENT_W, HEADER_BOTTOM, TAB_TOP, type Mockup, writeMockups } from '../../../../scripts/plans/mockup-kit/kit.ts'
import { tok } from '../../../../scripts/plans/mockup-kit/tokens.ts'

const PLAN = 'agent-connect-plan'
const TOP = HEADER_BOTTOM + 24
const BOTTOM = TAB_TOP - 64 // where the last control starts: above the tab bar
const ROOM_TITLE = '<title>'
const NO_ROOM_TITLE = 'the header title; the plan defines none for the room screens (§6).'
const APP_TITLE = 'the screen’s own title is the app’s string, not plan copy, and the kit has no token for it yet.'
const ROOMS_FROM_MESSAGES = 'Rooms open from Messages in its own stack (D26), so the Message tab is active.'
const AGENT_EDGE = tok('color.primary') as string

export const MOCKUPS: Mockup[] = [
  {
    file: '01-connect-name.svg',
    title: `Connect an agent: name step (${PLAN} §3.15, §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.body('Name this agent', TOP)
      y = s.placeholder(y + 4, [CONTENT_W * 0.55]) + 14
      y = s.body('Memory it can use', y)
      y = s.layerRow('Education', y + 2)
      y = s.layerRow('Healthcare', y)
      y = s.layerRow('New memory', y)
      y = s.label('Your VTA keeps this agent to these memories.', y + 2) + 6
      y = s.body('What it can use them for', y)
      y = s.layerRow('Personalise its answers for you', y + 2)
      y = s.layerRow('Do the tasks you ask of it', y)
      y = s.layerRow('For 4 hours', y, { muted: 'After 4 hours it has to ask again.' }) + 6
      s.label("You'll run a command in a terminal on the computer where Claude Code runs. It shows a code to scan.", y)
      s.primaryButton('Continue', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['The grey bar stands for the name field.', '"Memory it can use" is the memory picker (§3.15): checkbox rows (boxes not drawn), any number or none, and "New memory". Sample memories.', 'The line under the rows is the binding (§3.15): the VTA keeps the agent to the picked set; a different set in a room is another agent.', 'Purposes by their descriptions (D44), one row each. No expiry choice: 4 hours, temporary (D42); the helper is drawn as the row\'s second line.'],
  },
  {
    file: '02-connect-scan.svg',
    title: `Connect an agent: scan step (${PLAN} §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.heading('Scan the code in your terminal', TOP + 40)
      s.tertiaryButton('Paste the link instead', BOTTOM)
      s.tabBar('myAgent')
    },
    omits: { primary: 'the action is scanning the terminal’s code; the plan defines no button for this step (§6).' },
    notes: ['The camera view is not drawn. "Paste the link instead" is the non-camera path; a tertiary button is a mockup choice.', 'The code is valid for 5 minutes and one claim (§3.2).'],
  },
  {
    file: '03-connect-number.svg',
    title: `Connect an agent: enter the number (${PLAN} §3.2, §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.heading('Enter the number from your terminal', TOP) + 8
      y = s.body('Type the four digits your terminal shows. You get one try.', y) + 24
      s.display('_ _ _ _', y)
      const b = s.primaryButton('Continue', BOTTOM - 56)
      s.secondaryButton('Cancel', b + 12)
      s.tabBar('myAgent')
    },
    notes: ['The number field, empty. Keyring never shows the number: only the terminal does, so there is nothing to compare.', 'Four digit cells, numeric keypad, labelled "Number from your terminal"; each digit is announced as it is typed.', 'One attempt per pairing. 120 seconds from the scan to the approval (§3.2).'],
  },
  {
    file: '04-connect-wrong-number.svg',
    title: `Connect an agent: wrong number (${PLAN} §3.2, §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      const y = s.errorNotice("That isn't the number in your terminal. Nothing was connected.", TOP)
      s.display('4 1 7 2', y + 32)
      s.primaryButton('Close', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['The four digits the person typed (a sample) stay in their cells under the notice; there is no second try. The pairing is over: the code is spent and nothing was granted. A new code means running the command again.', 'Three wrong numbers within 60 minutes lock "Connect an agent" for 15 minutes ("Too many wrong numbers. Try again in <n> minutes."), drawn as this layout with its line.', 'An InfoBox error with the string as its title: a mockup choice.'],
  },
  {
    file: '05-approve.svg',
    title: `Connect an agent: approve (${PLAN} §3.2, §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.heading('Connect "Notes helper"?', TOP) + 10
      y = s.body('Run by you, from your own terminal.', y)
      y = s.body('It will be able to chat with you.', y)
      y = s.body('It will be able to read and change the memories Education, Healthcare, and no others.', y)
      y = s.body('It can use them for:', y)
      y = s.layerRow('Personalise its answers for you', y + 2)
      y = s.layerRow('Do the tasks you ask of it', y)
      y = s.body('For 4 hours, until 15:30.', y + 4)
      y = s.body('It can read a room only after you add it to one.', y)
      y = s.body('Approving gives access. It is not signing in.', y) + 6
      s.body('Only continue if you ran the command in your own terminal just now.', y)
      s.primaryButton('Approve', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['Shown after the right number was typed. "Approve" asks for the phone’s lock: face, fingerprint or passcode (§3.2 step 6).', 'HCP\'s checklist as it applies here (D42). With no memory picked the memories line reads "It will have no memory." and the purposes are omitted. The time and the memories are samples. Nothing here elects persistence.', 'The line "It can read a room only after you add it to one." is the P1 form; P0, with no rooms, omits it.'],
  },
  {
    file: '06-agent-list.svg',
    title: `AI agents: the list, the My Agent tab’s first screen (${PLAN} §3.5, §6, D26)`,
    draw: (s) => {
      s.header('AI agents')
      let y = s.layerRow('Notes helper', TOP, { muted: 'Connected' })
      y = s.label('Answers other people: Off', y - 6) + 10
      y = s.layerRow('Travel agent', y, { muted: 'Expired' })
      y = s.label('Answers other people: Off', y - 6) + 10
      y = s.layerRow('Inbox triage', y, { muted: 'Not connected right now' })
      s.label('Answers other people: On', y - 6)
      s.primaryButton('Connect an agent', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['The My Agent tab opens here (D26); the VTA’s screens are under Settings as "My VTA" (19).', 'P1 line: the "Answers other people" lines appear from step 7.14; P0 draws the rows without them.', 'Sample names. Status is one of Connected, Connected until <time>, Not connected right now, Expired, Not finished, Revoke not confirmed, Revoked, plus "<name> changed its key" (not drawn).', 'A row opens the agent details (11); "Extend" and "Revoke" not drawn. The primary button is a mockup choice.'],
  },
  {
    file: '07-agent-sheet.svg',
    title: `Agent bottom sheet (P1): owner and "Answers other people" (${PLAN} §3.6, §3.13, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Notes helper', y)
        yy = sheet.body('AI agent', yy + 4)
        yy = sheet.body('Belongs to Ada', yy)
        yy = sheet.body('Mention it as @notes-helper-7f3k.', yy) + 8
        yy = sheet.layerRow('Answers other people', yy, { muted: 'Off' })
        yy = sheet.label("Anyone but you who mentions Notes helper gets a fixed reply that it can't respond to others.", yy + 4) + 8
        yy = sheet.label("What others see: I'm an AI agent and I can't respond to anyone but the person I work for.", yy)
        return yy
      })
    },
    omits: { primary: 'the sheet’s actions are rows and a switch (§6); the plan defines no button for it.' },
    notes: ['RoomIdentitySheet, extended; from a member-list row or a record’s author. The agent list opens the details (11).', 'Switch not drawn; "Off" here. Sample names.'],
  },
  {
    file: '08-answers-others-confirm.svg',
    title: `(P1) Turning "Answers other people" on (${PLAN} §3.13, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Let "Notes helper" answer other people?', y) + 10
        yy = sheet.body('Anyone in a room can then ask it to do things by mentioning it. It could be tricked into posting for you, and your phone cannot prevent that. It could also repeat what you asked it in another room.', yy) + 14
        yy = sheet.primaryButton('Turn on', yy) + 12
        return sheet.secondaryButton('Keep it off', yy)
      })
    },
    notes: ['Over the agent sheet (07) or the details (11), each time the setting is turned on; off needs no confirmation.', '"Turn on" as the primary button is a mockup choice.'],
  },
  {
    file: '09-contacts-agent-row.svg',
    title: `Contacts: the agent as a contact (${PLAN} §3.14, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
      let y = s.cardRow('Ines Costa', TOP, { trailing: 'chevron' }) + 10
      y = s.cardRow('Jordan Sample', y, { trailing: 'chevron' }) + 10
      y = s.cardRow('Notes helper', y, { badge: 'AI', trailing: 'chevron', outline: AGENT_EDGE })
      y = s.label('AI agent · Your AI agent', y + 4) + 10
      s.cardRow('Noor Haddad', y, { trailing: 'chevron' })
      s.tabBar('contacts')
    },
    omits: { primary: 'the Contacts list has no main action; tapping a row opens the contact’s details, for an agent its chat.' },
    notes: ['The agent row comes from Keyring’s own agent records, sorted among the people. Its own card: the mark "AI agent", "Your AI agent" in place of badges, no photo, a dashed edge (drawn solid here) (§3.14).', 'Sample names; "AI" marks the card.'],
  },
  {
    file: '10-messages-agent-row.svg',
    title: `Messages: the agent chat in the list (${PLAN} §3.14, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
      let y = s.cardRow('Campus notes', TOP, { badge: '#', trailing: 'chevron' }) + 10
      y = s.cardRow('Notes helper', y, { badge: 'AI', trailing: 'chevron', outline: AGENT_EDGE })
      y = s.label('AI agent', y + 4) + 10
      y = s.cardRow('Noor Haddad', y, { trailing: 'chevron' }) + 10
      s.placeholder(y + 6, [CONTENT_W * 0.6, CONTENT_W * 0.45])
      s.tabBar('messages')
    },
    omits: { primary: 'the Messages list has no main action; tapping a row opens its chat.' },
    notes: ['A third kind of row beside people and rooms, ordered by its last message, with its contact card’s mark and edge (§3.14). Its chat header reads "Notes helper · AI agent · Belongs to Ada" (not drawn).', '"#" stands for a room; grey bars for more rows. Sample names.'],
  },
  {
    file: '11-agent-details.svg',
    title: `Agent details: the agent’s contact page (${PLAN} §3.14, §3.15, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the agent details screen; the plan defines none (§6).' })
      let y = s.heading('Notes helper', TOP)
      y = s.body('AI agent', y + 2)
      y = s.body('Belongs to Ada', y)
      y = s.body('Mention it as @notes-helper-7f3k.', y) + 8
      y = s.primaryButton('Message', y) + 12
      y = s.layerRow('Answers other people', y, { muted: 'Off' }) + 4
      y = s.body('Memories: Education, Healthcare.', y)
      y = s.label('Can use memory Education, Healthcare when you chat with it, never when it answers in a room.', y + 2)
      y = s.label('Your VTA keeps it to these memories.', y)
      y = s.layerRow('Change memories', y + 4) + 6
      y = s.layerRow('Your memories', y + 4)
      y = s.label('All the memories on your VTA, for every agent.', y + 2) + 6
      const e = s.tertiaryButton('Extend', y)
      s.tertiaryButton('Revoke', e)
      s.tabBar('myAgent')
    },
    notes: ['P1: "Answers other people", "Mention it as", the D55 clause and "Your memories" (step 7.16, a group of its own); P0 omits them.', 'From 09 and 06. "Message" opens the chat (§3.14); "Change memories" opens 20. One memory line for every room: the VTA binds the set to the agent (§3.15). Samples.', '"Extend" and "Revoke" are a mockup choice; Revoke opens 17.'],
  },
  {
    file: '12-composer-add-sheet.svg',
    title: `Room composer: the "+" sheet (${PLAN} §3.15, §6, D28)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.placeholder(TOP, [CONTENT_W * 0.7, CONTENT_W * 0.5, CONTENT_W * 0.65])
      s.bottomSheet((sheet, y) => {
        let yy = sheet.layerRow('Add a file', y)
        yy = sheet.layerRow('Add my agent', yy)
        return yy
      })
    },
    omits: { primary: 'the sheet’s rows are the actions; the plan defines no button for it (§6).' },
    notes: ['Opened by the "+" next to the message field once the person has an agent; with none the "+" picks a file at once, as today (§3.15).', '"Add my agent" runs the add (13, ending at the read-only sheet 14); where the community says no, or nothing, the row is disabled with that line (§3.8).', ROOMS_FROM_MESSAGES],
  },
  {
    file: '13-room-add-agent.svg',
    title: `Add an agent to a room (${PLAN} §3.6, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Add "Notes helper" to this room?', y) + 10
        yy = sheet.body('Adding an agent lets it use every open room you\'re in as Ada, not only this one. It is asked to act only when you mention it, but nothing in a room enforces that.', yy) + 10
        yy = sheet.body('It won\'t use your memory "Personal" to answer here: it uses it only when you chat with it. Your VTA still lets it read and change that memory, as it does any other agent you add to a room.', yy) + 10
        yy = sheet.body('Members of this room will see that this agent belongs to you.', yy) + 14
        yy = sheet.primaryButton('Add to room', yy) + 12
        return sheet.secondaryButton('Not now', yy)
      })
    },
    notes: ['From "Agents in this room" (15) or the "+" sheet (12). Both notices are read before "Add to room" is focusable; it confirms both, then the read-only sheet 14 follows (there is no memory to pick). "Ada" and "Personal" are samples.', 'A community room that says no, or nothing, never reaches this sheet (§3.8).', ROOMS_FROM_MESSAGES],
  },
  {
    file: '14-what-it-remembers.svg',
    title: `What the agent remembers: read-only (${PLAN} §3.15, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('What Notes helper remembers', y) + 8
        yy = sheet.body('Notes helper can use only these memories: Education, Healthcare. It uses them when you chat with it, never when it answers in a room. Your VTA keeps it to them.', yy) + 8
        yy = sheet.body('It can use every open room you\'re in as Ada.', yy) + 8
        yy = sheet.body('Memory is stored as text on your VTA. It is not a place for secrets.', yy) + 10
        yy = sheet.primaryButton('Done', yy) + 12
        return sheet.secondaryButton('Connect another agent', yy)
      })
    },
    notes: ['Follows 13; opens again from the agent’s row in 15 or its details (11). Read-only: the owner picks nothing here, because the VTA binds the memories to the agent and not to a room (§3.15, D31).', '"Connect another agent" starts the connect flow (01) for a different set; "Change memories" is on the details (11, 20). With no memory the body reads "Notes helper has no memory."', ROOMS_FROM_MESSAGES],
  },
  {
    file: '15-room-agents-section.svg',
    title: `Room info: "Agents in this room" (${PLAN} §3.6, §3.15, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      let y = s.heading('Agents in this room', TOP)
      y = s.layerRow('Notes helper', y + 4, { muted: 'AI agent. Belongs to Ada' })
      y = s.layerRow('Study buddy', y, { muted: 'AI agent. Belongs to Ada' })
      y = s.layerRow('Add an agent', y)
      y = s.label('Agents added here can use every open room you\'re in as Ada, and read everything in them, not only messages that mention them.', y + 4) + 20
      s.placeholder(y, [CONTENT_W * 0.5, CONTENT_W * 0.7])
    },
    omits: { primary: 'the section’s rows are the actions: an agent’s row opens "What it remembers here" (14, read-only) and "Add an agent" starts the add (13).' },
    notes: ['A section of the room’s info screen. Each row shows "AI agent" and "Belongs to <owner>" and no memory line: the agent never uses its memories in a room (D55); its details still list them. "Ada" is a sample persona. Grey bars: the rest of the screen.', ROOMS_FROM_MESSAGES],
  },
  {
    file: '16-room-members-agents.svg',
    title: `Room member list: the Agents section (${PLAN} §3.6, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      let y = s.heading('Agents', TOP)
      y = s.layerRow('Notes helper', y + 4, { muted: 'AI agent. Belongs to Ada. @notes-helper-7f3k' })
      y = s.label("Agents Keyring connected for you. Other people's agents are not listed here.", y + 4) + 20
      s.placeholder(y, [CONTENT_W * 0.5, CONTENT_W * 0.7, CONTENT_W * 0.6])
    },
    omits: { primary: 'the member list has no main action; tapping a row opens the agent sheet.' },
    notes: ['The Members tab with a new section above the community’s list (the grey bars, or its "unavailable" notice); the section shows either way, from Keyring’s own records.', 'Tapping the row opens the agent sheet (07). Sample names.', ROOMS_FROM_MESSAGES],
  },
  {
    file: '17-revoke.svg',
    title: `Revoke an agent (${PLAN} §3.9, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the agent details screen; the plan defines none (§6).' })
      s.tabBar('myAgent')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Revoke "Notes helper"?', y) + 10
        yy = sheet.body('"Notes helper" will stop chatting with you and lose access to your memory and rooms. A room permission it already holds can work for up to 4 hours. Past messages stay. You can connect it again later.', yy) + 8
        yy = sheet.layerRow('Also delete what it remembered', yy) + 8
        yy = sheet.primaryButton('Revoke', yy) + 12
        return sheet.secondaryButton('Keep', yy)
      })
    },
    notes: ['From the details (11). Never says "instant". If the VTA cannot be reached the agent stays connected and Keyring says so.', '"Also delete what it remembered" is the P2 row (7.18); never "no trace". P0 has no rooms: the body reads ""<name>" will stop chatting with you and lose access to your memory. Past messages stay. You can connect it again later."'],
  },
  {
    file: '18-pairing-expired.svg',
    title: `Connect an agent: code expired (${PLAN} §3.2, §6)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.errorNotice('This code has expired. Run the command again.', TOP)
      s.primaryButton('Close', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['An unclaimed code expires after 5 minutes; after the scan the person has 120 seconds to type the number and approve. Nothing was granted.'],
  },
  {
    file: '19-settings-my-vta.svg',
    title: `Settings: the "My VTA" row (${PLAN} §6, D26)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
      let y = s.placeholder(TOP, [CONTENT_W * 0.45, CONTENT_W * 0.55, CONTENT_W * 0.4]) + 16
      y = s.layerRow('My VTA', y, { outline: AGENT_EDGE }) + 16
      s.placeholder(y, [CONTENT_W * 0.5, CONTENT_W * 0.35])
      s.tabBar('settings')
    },
    omits: { primary: 'Settings is a list of rows; the plan defines no button for it.' },
    notes: ['The app titles this screen "Settings" (its own string; "Menu" until IN-1247); the row sits in its "App Settings" group. "My VTA" opens the whole stack that was the My Agent tab, unchanged, with "My VTA" as its header (D26, step 5a). The outline only points at the row.'],
  },
  {
    file: '20-change-memories.svg',
    title: `Change memories: widening asks first (${PLAN} §3.15, §6, D34)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the agent details screen; the plan defines none (§6).' })
      s.tabBar('myAgent')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Let "Notes helper" use "Work"?', y) + 10
        yy = sheet.body('This also applies in Campus notes, Clinic team. It will be able to read and change it.', yy) + 14
        yy = sheet.primaryButton('Allow', yy) + 12
        return sheet.secondaryButton('Not now', yy)
      })
    },
    notes: ['From "Change memories" on the details (11), after the owner ticks a memory the agent lacks. It names every room, because widening applies at once in all of them (§3.15). "Allow" asks for the phone’s lock.', 'Narrowing is this sheet with its own copy ("Stop "Notes helper" using "Healthcare"?", "Stop using", "Keep"): one confirmation, no phone check.', 'Widening is decided (D34). The rooms sentence is the P1 form; P0 omits it.'],
  },
  {
    file: '21-delete-memory.svg',
    title: `Delete a memory: explicit confirm, P1 (${PLAN} §3.15, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of a memory screen; the plan defines none and no memory-management screen is in P0 (§3.15).' })
      s.tabBar('myAgent')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Delete "Education"?', y) + 10
        yy = sheet.body('This destroys the 214 items it remembers and removes the memory from Notes helper. This can\u2019t be undone.', yy) + 14
        yy = sheet.primaryButton('Delete', yy) + 12
        return sheet.secondaryButton('Keep', yy)
      })
    },
    notes: ['P1, with the memory-management screen. The count (214 is a sample) is Keyring’s own: the VTA’s delete warning does not count memory items, so a memory holding only items would delete without asking (§3.15).', 'The agents bound to it are named. Keyring sends the delete with `force` only after this sheet. The copy says "destroys", never "no trace".'],
  },
  {
    file: '22-memory-drift.svg',
    title: `Agent details: its memory access changed (${PLAN} §3.15, §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the agent details screen; the plan defines none (§6).' })
      let y = s.heading('Notes helper', TOP)
      y = s.body('AI agent', y + 2) + 8
      y = s.errorNotice('Its memory access changed.', y, 'Something other than you changed what it can use.') + 8
      y = s.primaryButton('Restore', y) + 12
      y = s.tertiaryButton('Revoke', y) + 8
      y = s.label('Lost access to Healthcare.', y + 4)
      s.tabBar('myAgent')
    },
    notes: ['Shown at app start and on opening the list or details when the entry holds a context beyond the agent’s memories and its rooms’ (§3.15 step 5). "Restore" narrows the entry back after one confirmation; "Revoke" opens 17.', '"Lost access to <memory>" is the opposite case, a memory the agent should have and no longer does; drawn here as its line. The body line under the title is a mockup choice (the plan defines the title only).'],
  },
  {
    file: '23-not-an-administrator.svg',
    title: `Connect an agent: the guard for a phone that is not an unrestricted administrator (${PLAN} §1.5, §3.15, D32)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.errorNotice("This phone can't connect an agent. Connecting needs full administrator access to your VTA.", TOP)
      s.primaryButton('Close', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['Shown when `auth/whoami` at connect time says the session is not an unrestricted administrator. Keyring assumes it always is (§1.5); this is that assumption being enforced, not a degraded mode: nothing is created and no other role is tried.', 'Step 0.1(p) confirms the assumption live; a scoped phone reopens D32.'],
  },
  {
    file: '24-give-credential.svg',
    title: `Give a credential to an agent: pick what to share, P1 (${PLAN} §3.15, §6, D36)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the give-credential screen; the plan defines none (§6).' })
      let y = s.heading('Give "Degree" to "Notes helper"', TOP)
      y = s.body('It will be kept in the memory "Education". Pick what to share.', y + 4) + 8
      y = s.layerRow('Degree title', y)
      y = s.layerRow('Issuer', y)
      y = s.layerRow('Graduation year', y)
      s.primaryButton('Continue', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['P1 (step 7.23). From "Give to an agent" on a credential or "Add a credential" on the agent’s details. Checkbox rows, boxes not drawn: selective disclosure. Sample fields.', 'The memory is one of the agent’s bound memories; nothing here changes what the agent can reach (D31).'],
  },
  {
    file: '25-approve-credential.svg',
    title: `Approve sharing a credential with an agent, P1 (${PLAN} §3.15, §6, D36)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of the give-credential screen; the plan defines none (§6).' })
      s.tabBar('myAgent')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Share these with "Notes helper"?', y) + 8
        yy = sheet.body('Degree title and graduation year, kept in the memory "Education" until 12 June 2027 or until the credential is revoked.', yy) + 8
        yy = sheet.body('Notes helper sees only these fields, as a copy.', yy) + 10
        yy = sheet.primaryButton('Share', yy) + 12
        return sheet.secondaryButton('Not now', yy)
      })
    },
    notes: ['P1. "Share" asks for the phone’s lock; the approval names the agent, the memory, the fields and the purpose (§3.15).', 'The date is a sample. The copy never says the copy is encrypted: memory is text on the VTA.'],
  },
  {
    file: '26-credential-in-memory.svg',
    title: `A memory with credentials: valid and revoked, P1 (${PLAN} §3.15, §6, D36)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: 'the header title of a memory screen; the plan defines none (§6).' })
      let y = s.heading('Education', TOP)
      y = s.layerRow('Degree', y + 4, { muted: 'Credential. Valid until 12 June 2027' })
      y = s.layerRow('Diploma', y, { muted: 'Credential. Revoked: removed from memory' })
      y = s.label('Memory is stored as text on your VTA. It is not a place for secrets.', y + 4)
      s.tabBar('myAgent')
    },
    omits: { primary: 'the list has no main action; a row opens the credential’s details.' },
    notes: ['P1. Keyring reconciles at app start and when the details open: a revoked or expired credential’s item is deleted or marked and the agent is told in chat. Not atomic.', 'Samples. Listed by name, never by the memory’s id.'],
  },
  {
    file: '27-room-join-code.svg',
    title: `Invite someone to a room by code, P2 placeholder (${PLAN} §3.17, §6, D37)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      let y = s.heading('Invite to "Campus notes"', TOP)
      y = s.body('Ask them to scan this code in Keyring. It works once, for 5 minutes.', y + 4) + 10
      s.placeholder(y, [CONTENT_W * 0.8, CONTENT_W * 0.8, CONTENT_W * 0.8, CONTENT_W * 0.8])
      s.primaryButton('Cancel', BOTTOM)
      s.tabBar('messages')
    },
    notes: ['P2 placeholder (step 7.26). The grey bars stand for the QR code. It carries only the owner’s contact, a room reference, a single-use handle and an expiry: never a key, a VIC or a DID.', ROOMS_FROM_MESSAGES],
  },
  {
    file: '28-room-join-approve.svg',
    title: `Join a room by scanning: the joiner approves, P2 placeholder (${PLAN} §3.17, §6, D37)`,
    draw: (s) => {
      s.header(undefined, { placeholder: ROOM_TITLE, assumed: NO_ROOM_TITLE })
      s.tabBar('messages')
      s.bottomSheet((sheet, y) => {
        let yy = sheet.heading('Join "Campus notes" as "Ada"?', y) + 8
        yy = sheet.body('The room owner will be asked to approve. Nothing is shared until they do.', yy) + 10
        yy = sheet.primaryButton('Join', yy) + 12
        return sheet.secondaryButton('Not now', yy)
      })
    },
    notes: ['P2 placeholder. "Join" asks for the phone’s lock. An agent never scans a join code (D31).', ROOMS_FROM_MESSAGES],
  },
  {
    file: '29-d63-connect-form.svg',
    title: `Connect an agent, D63: the form (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.body('Name this agent', TOP)
      y = s.placeholder(y + 4, [CONTENT_W * 0.55]) + 14
      y = s.body('Memory it can use', y)
      y = s.layerRow('Education', y + 2)
      y = s.layerRow('New memory', y)
      y = s.label('Your VTA keeps this agent to these memories.', y + 2) + 6
      y = s.layerRow('For 4 hours', y, { muted: 'After 4 hours it has to ask again.' }) + 6
      y = s.label("You'll run a command in a terminal on the computer where Claude Code runs. It shows a code to scan.", y)
      s.tertiaryButton('How to set it up', y + 2)
      s.primaryButton('Continue', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['D1. With D63 on, the form has no Share and no command: the terminal line and "How to set it up" (the getting-started page) stay. With D63 off, today\'s Share row stays the default.', 'The purposes rows are left out here for room; they are as in 01.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '30-d63-waiting.svg',
    title: `Connect an agent, D63: waiting for the terminal (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.heading('Waiting for your terminal.', TOP + 120)
      s.tabBar('myAgent')
    },
    omits: { primary: 'nothing to press while the phone waits for the terminal\'s answer (at most 20 s, D63).' },
    notes: ['D3. After the scan, until the terminal answers; and again after the number is sent, until the verdict. The robot and the spinner of the connecting step are not drawn (the kit has none). A resend at 10 s is not shown; no answer at 20 s is 33.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '31-d63-number.svg',
    title: `Connect an agent, D63: six digits (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.heading('Enter the number from your terminal', TOP) + 8
      y = s.body('Type the six digits your terminal shows. You get one try.', y) + 24
      s.display('_ _ _ _ _ _', y)
      const b = s.primaryButton('Continue', BOTTOM - 56)
      s.secondaryButton('Cancel', b + 12)
      s.tabBar('myAgent')
    },
    notes: ['D4. Six cells. Spaces and hyphens typed or pasted are removed ("004 217" fills them); other characters are not taken; leading zeros are kept; Continue is enabled at exactly six. One send, no retype. The phone never shows the number.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '32-d63-approve.svg',
    title: `Connect an agent, D63: approve, with the names to check (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      let y = s.heading('Connect "Notes helper"?', TOP) + 10
      y = s.body('Run by you, from your own terminal.', y)
      y = s.body('It will be able to chat with you.', y)
      y = s.body('It will be able to read and change the memories Education, and no others.', y)
      y = s.body('For 4 hours, until 15:30.', y + 4)
      y = s.body('Approving gives access. It is not signing in.', y) + 6
      y = s.body('Check that your terminal shows the same: VTA vta.example.org, approved by k3f9a-2pq7d.', y) + 6
      s.body('Only continue if you ran the command in your own terminal just now.', y)
      s.primaryButton('Approve', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['D5. Today\'s Approve with the names line: the VTA by its host name, the granter by fingerprint (two groups of five), as the terminal prints them. No countdown is shown; under 10 s left, 33\'s "too late" line shows instead. The purposes lines are left out here for room; they are as in 05.', '"vta.example.org" and "k3f9a-2pq7d" are samples.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '33-d63-no-terminal.svg',
    title: `Connect an agent, D63: no answer from the terminal (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.errorNotice("Couldn't reach your terminal. Run the command again.", TOP)
      s.primaryButton('Close', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['D9. No valid answer 20 s after a send. Too late to approve (D10) is this layout with "It took too long, so nothing was connected. Run the command again."; a wrong number, a used or expired code, a lockout and an unreadable answer are 04\'s and 18\'s layout with their existing lines. No Try again: only a new pair.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '34-d63-pin-mismatch.svg',
    title: `Connect an agent, D63: already connected elsewhere (${PLAN} D63)`,
    draw: (s) => {
      s.header('Connect an agent')
      s.errorNotice('This agent is already connected to another VTA or administrator. Check your terminal.', TOP)
      s.primaryButton('Close', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['D11. The number matched, and the agent is pinned to another VTA or granter. The phone names nothing; the terminal says which.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
  {
    file: '35-d63-waiting-for-agent.svg',
    title: `AI agents, D63: a grant the agent has not taken up yet (${PLAN} D63, §3.10)`,
    draw: (s) => {
      s.header('AI agents')
      let y = s.layerRow('Notes helper', TOP, { muted: 'Waiting for the agent' })
      y = s.tertiaryButton('Remove', y - 2) + 14
      y = s.layerRow('Travel agent', y, { muted: 'Not finished' })
      y = s.label("It didn't finish connecting.", y - 6)
      s.tertiaryButton('Remove', y + 2)
      s.primaryButton('Connect an agent', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: ['D13. Notes helper: approved, its entry is on the VTA, and the agent has not taken it up; inside the ten minutes after the grant. Travel agent: the ten minutes are up; today\'s row (06), unchanged. Remove ends the pairing and its entry, both halves (Q11). Samples.', 'D63 (sign-in style pairing, behind its switch): the words are the accepted D63 brief\'s of 2 December 2026 (docs/briefs); §6 gains them with their keys.'],
  },
]

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const f of writeMockups(path.dirname(fileURLToPath(import.meta.url)), MOCKUPS)) console.log(f)
}
