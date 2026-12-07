/**
 * The strings of "What my agent saw" (C4; backlog brief, section B part 3, "Copy"), in the shape of `../copy.ts`.
 * Here, not in the localization files: the view model returns these keys and parameters, never text.
 *
 * `source` is where the English comes from. Every French and Portuguese string is PROPOSED: each needs a native
 * reader's approval before it moves into the localization files. Plan §6's copy rules hold for all of them.
 *
 * One exception: `WhatItSawNotTold` is in the localization files too, as `ConnectedAgents.WhatItSawNotTold`, its
 * English and its French and Portuguese all still PROPOSED pending that approval.
 *
 * @module connected-agents/hcp/whatItSaw/copy
 */
import type { HcpCopyLanguage, HcpCopySource } from '../copy'

/** Where an English string comes from; the row strings take the word from the companion and the time is PROPOSED. */
export type WhatItSawCopySource =
  | HcpCopySource
  | 'companion finding 6, the time PROPOSED'
  | 'canvas frame 52'
  | 'approved English (2026-12-05)'

export type WhatItSawCopyKey =
  | 'WhatItSawTitle'
  | 'WhatItSawAction'
  | 'WhatItSawSummary'
  | 'WhatItSawSummaryOne'
  | 'WhatItSawSummaryNoUntil'
  | 'WhatItSawSummaryOneNoUntil'
  | 'WhatItSawRead'
  | 'WhatItSawReadOther'
  | 'WhatItSawConnected'
  | 'WhatItSawRevoked'
  | 'WhatItSawTold'
  | 'WhatItSawNotTold'
  | 'WhatItSawEmpty'
  | 'WhatItSawUnknown'
  | 'WhatItSawUnreachable'
  | 'WhatItSawRefused'
  | 'WhatItSawMore'
  | 'WhatItSawNoteChanged'
  | 'WhatItSawNoteDeleted'
  | 'WhatItSawNoteFailed'
  | 'WhatItSawShowAll'
  | 'WhatItSawReadNth'
  | 'WhatItSawNotesOne'
  | 'WhatItSawNotesMany'

/** The refusal: the same read fails the same way every time, so it never offers another attempt. */
export const WHAT_IT_SAW_REFUSAL_KEYS = ['WhatItSawRefused'] as const satisfies readonly WhatItSawCopyKey[]

export const WHAT_IT_SAW_COPY: Record<
  WhatItSawCopyKey,
  { en: string; fr: string; ptBr: string; source: WhatItSawCopySource }
> = {
  WhatItSawTitle: {
    en: 'What "{{name}}" read',
    fr: 'Ce que « {{name}} » a lu',
    ptBr: 'O que "{{name}}" leu',
    source: 'companion finding 6',
  },
  // The action that opens the screen, on the agent's list row and its details: the design's shorter label (canvas
  // frame 52, "What it saw"). Its screen reader label stays the title, which names the agent.
  WhatItSawAction: {
    en: 'What it read',
    fr: "Ce qu'il a lu",
    ptBr: 'O que ele leu',
    source: 'canvas frame 52',
  },
  WhatItSawSummary: {
    en: '{{n}} reads of {{categories}}, last at {{last}}. It can use what it read until {{until}}.',
    fr: "{{n}} lectures ({{categories}}), la dernière à {{last}}. Il peut utiliser ce qu'il a lu jusqu'à {{until}}.",
    ptBr: '{{n}} leituras ({{categories}}), a última às {{last}}. Ele pode usar o que leu até {{until}}.',
    source: 'companion finding 6',
  },
  // Beyond the brief's table: the singular, so one read never shows as "1 reads".
  WhatItSawSummaryOne: {
    en: '1 read of {{categories}}, at {{last}}. It can use what it read until {{until}}.',
    fr: "1 lecture ({{categories}}), à {{last}}. Il peut utiliser ce qu'il a lu jusqu'à {{until}}.",
    ptBr: '1 leitura ({{categories}}), às {{last}}. Ele pode usar o que leu até {{until}}.',
    source: 'PROPOSED',
  },
  // Beyond the brief's table: the summary with no `usableUntil`, or one already past, which "can use … until" would
  // misstate.
  WhatItSawSummaryNoUntil: {
    en: '{{n}} reads of {{categories}}, last at {{last}}.',
    fr: '{{n}} lectures ({{categories}}), la dernière à {{last}}.',
    ptBr: '{{n}} leituras ({{categories}}), a última às {{last}}.',
    source: 'PROPOSED',
  },
  WhatItSawSummaryOneNoUntil: {
    en: '1 read of {{categories}}, at {{last}}.',
    fr: '1 lecture ({{categories}}), à {{last}}.',
    ptBr: '1 leitura ({{categories}}), às {{last}}.',
    source: 'PROPOSED',
  },
  WhatItSawRead: {
    en: 'Read your {{category}} to {{purpose}}, {{time}}',
    fr: 'A lu « {{category}} » pour {{purpose}}, {{time}}',
    ptBr: 'Leu "{{category}}" para {{purpose}}, {{time}}',
    source: 'plan §6',
  },
  // Beyond the brief's table: a purpose with no label. The brief's "for another purpose" does not fit after "to".
  WhatItSawReadOther: {
    en: 'Read your {{category}} for another purpose, {{time}}',
    fr: 'A lu « {{category}} » pour un autre usage, {{time}}',
    ptBr: 'Leu "{{category}}" para outra finalidade, {{time}}',
    source: 'PROPOSED',
  },
  WhatItSawConnected: {
    en: 'Connected, {{time}}',
    fr: 'Connecté, {{time}}',
    ptBr: 'Conectado, {{time}}',
    source: 'companion finding 6, the time PROPOSED',
  },
  WhatItSawRevoked: {
    en: 'Revoked, {{time}}',
    fr: 'Révoqué, {{time}}',
    ptBr: 'Revogado, {{time}}',
    source: 'companion finding 6, the time PROPOSED',
  },
  WhatItSawTold: {
    en: 'Told it was revoked, {{time}}',
    fr: 'Informé de la révocation, {{time}}',
    ptBr: 'Avisado da revogação, {{time}}',
    source: 'companion finding 6, the time PROPOSED',
  },
  // Beyond the brief's table: a `revocation.notified` whose outcome is not `delivered` (HCP 6.2.3, 8.2). The VTA
  // logs one on abandonment too, and "Told it was revoked" would then be untrue. Also in the localization files as
  // `ConnectedAgents.WhatItSawNotTold`.
  WhatItSawNotTold: {
    en: 'Stopped trying to tell it it was revoked, {{time}}',
    fr: "Nous avons cessé d'essayer de l'informer de la révocation, {{time}}",
    ptBr: 'Paramos de tentar avisá-lo da revogação, {{time}}',
    source: 'PROPOSED',
  },
  WhatItSawEmpty: {
    en: "It hasn't read anything yet.",
    fr: "Il n'a encore rien lu.",
    ptBr: 'Ainda não leu nada.',
    source: 'companion finding 6',
  },
  // Beyond the brief's table: the agent's grant is not known yet, so neither a list nor "hasn't read anything" is true.
  // The French and Portuguese are PROPOSED, like the other additions here, and need a native reader's approval.
  WhatItSawUnknown: {
    en: "We can't tell yet what it has read.",
    fr: "Nous ne pouvons pas encore dire ce qu'il a lu.",
    ptBr: 'Ainda não é possível saber o que ele leu.',
    source: 'PROPOSED',
  },
  WhatItSawUnreachable: {
    en: "We couldn't reach your VTA, so this list may be out of date.",
    fr: "Nous n'avons pas pu joindre votre VTA, cette liste n'est donc peut-être pas à jour.",
    ptBr: 'Não conseguimos acessar seu VTA, então esta lista pode estar desatualizada.',
    source: 'companion finding 6',
  },
  WhatItSawRefused: {
    en: "Your VTA didn't share this list.",
    fr: "Votre VTA n'a pas partagé cette liste.",
    ptBr: 'Seu VTA não compartilhou esta lista.',
    source: 'PROPOSED',
  },
  // The brief's "Showing the latest 500." would be untrue: `hcp/audit/read` pages oldest first, so the 500 read are
  // the earliest.
  WhatItSawMore: {
    en: 'Showing the earliest 500.',
    fr: 'Affichage des 500 premiers.',
    ptBr: 'Mostrando os 500 primeiros.',
    source: 'PROPOSED',
  },
  // The notes an opened read disclosed. The two lines about a note are approved English; their French and Portuguese,
  // and the two smaller lines, are PROPOSED.
  // Under a note whose version now is not the one read: its text is the one read where the VTA gave that version.
  WhatItSawNoteChanged: {
    en: 'Changed since it was read',
    fr: "Modifiée depuis qu'elle a été lue",
    ptBr: 'Alterada desde que foi lida',
    source: 'approved English (2026-12-05)',
  },
  // In place of a note the person withdrew: their own VTA answers it as `deleted`.
  WhatItSawNoteDeleted: {
    en: "A note you've since deleted",
    fr: 'Une note que vous avez supprimée depuis',
    ptBr: 'Uma nota que você excluiu desde então',
    source: 'approved English (2026-12-05)',
  },
  // In place of a note that could not be fetched (no answer, or one that could not be read); "Try again" beside it.
  WhatItSawNoteFailed: {
    en: "Couldn't load this note",
    fr: 'Impossible de charger cette note',
    ptBr: 'Não foi possível carregar esta nota',
    source: 'PROPOSED',
  },
  // Under the first notes of an opened read that disclosed more: fetches and shows the rest.
  WhatItSawShowAll: {
    en: 'Show all',
    fr: 'Tout afficher',
    ptBr: 'Mostrar tudo',
    source: 'PROPOSED',
  },
  // On a read row that shares its title and minute with another read (a site that asked twice in one visit): which one
  // of them this is, and how many notes it read. The question itself never reaches the VTA, so it is not said.
  WhatItSawReadNth: {
    en: 'Same minute: read {{n}} of {{of}}',
    fr: 'Même minute : lecture {{n}} sur {{of}}',
    ptBr: 'Mesmo minuto: leitura {{n}} de {{of}}',
    source: 'PROPOSED',
  },
  WhatItSawNotesOne: {
    en: '1 note read',
    fr: '1 note lue',
    ptBr: '1 nota lida',
    source: 'PROPOSED',
  },
  WhatItSawNotesMany: {
    en: '{{count}} notes read',
    fr: '{{count}} notes lues',
    ptBr: '{{count}} notas lidas',
    source: 'PROPOSED',
  },
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g

/**
 * The string for `key` in `lang`, with each `{{name}}` filled from `params`. A placeholder with no value is left as
 * it is, so a missing parameter shows rather than reading as empty.
 */
export function whatItSawText(
  key: WhatItSawCopyKey,
  lang: HcpCopyLanguage,
  params: Record<string, string> = {}
): string {
  return WHAT_IT_SAW_COPY[key][lang].replace(PLACEHOLDER, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : whole
  )
}
