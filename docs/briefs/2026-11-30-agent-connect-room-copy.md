# Agent connect: room copy after D55 and D56, and "Your memories" (2026-11-30)

For Brendan's side's worker. Alberto approved all four items below on 2026-11-30, in the UI/UX canvas round (canvas version 49, then the answers he gave the coordinator the same day).

They follow from two decisions:

- **D55:** a reply to a mention in a room never uses the owner's memories; they are used only in the agent chat with the owner.
- **D56:** room replies run in a room-only session with no memory tools.

So any room text that says or suggests the agent uses memories in a room is now wrong.

The canvas is the design. It now lives at https://claude.ai/artifact/BPNC2tCwHcH9YnoDGYY8rd; ask Alberto to share it if it doesn't open. The approved boards are listed with each item.

## Who changes what

| Part                                                                                                                   | Whose                                 | Why                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Plan §6 lines and the `ConnectedAgents` keys in `packages/core/src/localization/{en,fr,pt-br}/*.json` for items 1 to 4 | **Yours**, in one PR with the screens | The copy test (`components.test.tsx`) reads §6's quotes against the English keys, so a key and its §6 line change together. |
| The P1 room screens (items 1, 3, 4) and #1214's row (item 2)                                                           | **Yours**                             | These are your area (P1, #1214).                                                                                            |
| The kit mockups (`docs/plans/agent-connect-plan/mockups/mockups.ts`, the SVGs, `sheet.png`)                            | **The UI/UX lane's**                  | Follows your PR, so the mockups quote the §6 that has landed.                                                               |
| The canvas boards                                                                                                      | **The UI/UX lane's**                  | Redrawn on the new canvas.                                                                                                  |

**The French and Portuguese below are PROPOSED.** No native reader has read them, and nothing in this repository records a
native read of the translations they are drawn from; only the English is Alberto's. They await native French and
Portuguese readers, whom Alberto arranges, before they settle, the same convention as `2026-11-30-al-4.md` §7. Use them as
given, and mark them proposed in your PR too.

## 1. Memory wording in rooms (D55)

**a) Agent details, the access line.** Key `CanUseInEveryRoom`; plan §6 line 1054; mockup 11 (`mockups.ts:197`); canvas board "Agent details".

|       |                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------ |
| Was   | Can use memory {{names}} in every room it is in.                                                       |
| en    | Can use memory {{names}} when you chat with it, never when it answers in a room.                       |
| fr    | Peut utiliser la mémoire {{names}} quand vous discutez avec lui, jamais quand il répond dans un salon. |
| pt-br | Pode usar a memória {{names}} quando você conversa com ele, nunca quando responde em uma sala.         |

**b) "What <name> remembers", the body.** Key `WhatItRemembersBody`; plan §6 line 1021; mockup 14 (`mockups.ts:247`); canvas board "What Notes helper remembers".

|       |                                                                                                                                                                             |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Was   | {{name}} can use only these memories, in every room it is in: {{names}}. Your VTA keeps it to them.                                                                         |
| en    | {{name}} can use only these memories: {{names}}. It uses them when you chat with it, never when it answers in a room. Your VTA keeps it to them.                            |
| fr    | {{name}} ne peut utiliser que ces mémoires : {{names}}. Il les utilise quand vous discutez avec lui, jamais quand il répond dans un salon. Votre VTA le limite à celles-ci. |
| pt-br | {{name}} só pode usar estas memórias: {{names}}. Ele as usa quando você conversa com ele, nunca quando responde em uma sala. Seu VTA o limita a elas.                       |

**c) The add-to-room sheet, its second paragraph.** Key `AddRoomMemoryNotice`; plan §6 line 1060; mockup 13 (`mockups.ts:231`); canvas board "Add the agent to this room". Alberto chose to keep the last sentence: the VTA's permission still technically allows the read, even though the plugin's room session has no memories (D56).

|       |                                                                                                                                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Was   | It can also read and change your memory "{{context}}", as can any other agent you add to a room.                                                                                                                                                 |
| en    | It won't use your memory "{{context}}" to answer here: it uses it only when you chat with it. Your VTA still lets it read and change that memory, as it does any other agent you add to a room.                                                  |
| fr    | Il n'utilisera pas votre mémoire « {{context}} » pour répondre ici : il ne l'utilise que quand vous discutez avec lui. Votre VTA lui permet toujours de lire et de modifier cette mémoire, comme à tout autre agent que vous ajoutez à un salon. |
| pt-br | Ele não usará sua memória "{{context}}" para responder aqui: ele só a usa quando você conversa com ele. Seu VTA ainda permite que ele leia e altere essa memória, assim como qualquer outro agente que você adicionar a uma sala.                |

## 2. "Your memories" on the agent details (#1214)

The row moves **out** of this agent's memories group, into a group of its own right after it, with a helper line under its label. As built in #1214 it sits inside the group, right after "Change memories", with no helper, so it reads as this agent's list. The label (`MemoriesTitle`, "Your memories"), the icon and the chevron stay. The row on Menu → My VTA stays as built. Canvas board: "Your memories from the agent details".

New key, under the label (suggested name `MemoriesEntryHelper`):

|       |                                                         |
| ----- | ------------------------------------------------------- |
| en    | All the memories on your VTA, for every agent.          |
| fr    | Toutes les mémoires de votre VTA, pour tous les agents. |
| pt-br | Todas as memórias no seu VTA, para todos os agentes.    |

`MemoriesTitle` is still listed in `PROPOSED_COPY` ("no words in the plan"). Alberto has now approved it with this placement, so quote it in §6 (step 7.16's list and its two entrances) and take it out of `PROPOSED_COPY` in the same PR.

## 3. "Agents in this room": no memory line

Each agent's row in the room's info screen shows the agent and its owner only. The line "Memory: <names>" / "No memory" goes: under D55 the agent never uses those memories in the room, so listing them there suggests it does. The agent's own details still list them.

- Code: `packages/core/src/modules/rooms/components/AgentRoomSection.tsx` (the `sub` line, about line 172). Draw the owner in its place with the existing approved key `BelongsTo`: "Belongs to {{owner}}" / fr "Appartient à {{owner}}" / pt-br "Pertence a {{owner}}".
- Plan §6 line 1075. Was: each agent's row shows its name, "AI agent" and "Memory: <names>" or "No memory". Now: its name, "AI agent" and "Belongs to <owner>". Tapping the row still opens "What it remembers here".
- Keys `AgentMemory` and `AgentNoMemory`: remove them if nothing else uses them. Grep first.
- Mockup 15 (`mockups.ts:262` and its note at `:269`) and canvas board "Agents in this room" are the UI/UX lane's.

## 4. "Let <name> answer other people?", the warning

Two changes, both approved:

- the new sentence (from c5's RM5 work): it could repeat what you asked it in another room;
- "tricked into using your memory" goes, since with D56 the room session has no memories.

Key `AnswersOnBody`; plan §6 line 1076; mockup 08 (`mockups.ts:148`); canvas board "Turning Answers other people on". The new sentence must match #1270's companion word for word.

|       |                                                                                                                                                                                                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Was   | Anyone in a room can then ask it to do things by mentioning it. It could be tricked into using your memory or posting for you, and your phone cannot prevent that.                                                                                                        |
| en    | Anyone in a room can then ask it to do things by mentioning it. It could be tricked into posting for you, and your phone cannot prevent that. It could also repeat what you asked it in another room.                                                                     |
| fr    | N'importe qui dans un salon pourra alors lui demander de faire des choses en le mentionnant. Il pourrait être manipulé pour publier à votre place, et votre téléphone ne peut pas l'empêcher. Il pourrait aussi répéter ce que vous lui avez demandé dans un autre salon. |
| pt-br | Qualquer pessoa em uma sala poderá então pedir que ele faça coisas, mencionando-o. Ele pode ser enganado para publicar por você, e seu celular não pode impedir isso. Ele também pode repetir o que você pediu a ele em outra sala.                                       |

## Checks for your PR

- Keep the copy rules: no "instant", "encrypt", "private" or "no trace"; and no promise or retry wording in action lines (`actionLines.test`).
- Grep every suite that names a changed key or `AgentRoomSection`, and run them all, including the screen-state fixtures' users (`screenCatalogue`, the rooms suites).
- Tell the UI/UX lane when it lands. The kit's mockups 08, 11, 13, 14 and 15 then follow, with the sheet regenerated.
