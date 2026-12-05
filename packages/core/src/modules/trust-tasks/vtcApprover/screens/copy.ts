/**
 * The approval screens' words, in English, French and Brazilian Portuguese. Here, not in the localization files,
 * as the HCP screens keep theirs (connected-agents/hcp/copy.ts). Words the app already has ("Approve", "Decline",
 * "Done", "Try again", "Answer by") come from the localization files instead.
 *
 * The English is from the drawings Alberto approved. Every French and Portuguese string is PROPOSED: each needs a
 * native reader's approval before it moves into the localization files.
 *
 * @module trust-tasks/vtcApprover/screens/copy
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import type { ActionSentenceKey } from './actionWords'
import type { RefusalKey } from './resultOf'

export type ApprovalCopyLanguage = 'en' | 'fr' | 'ptBr'

export type ApprovalCopyKey =
  | 'approveTitle'
  | 'community'
  | 'forIdentity'
  | 'whatItDoes'
  | 'cantDescribe'
  | 'approveOnlyIfKnown'
  | 'everyPart'
  | 'marksNote'
  | 'communitySays'
  | 'theirWords'
  | 'faceIdNote'
  | 'markTurnsAround'
  | 'markHidden'
  | ActionSentenceKey
  | 'resultApproved'
  | 'resultDeclined'
  | 'resultMayHaveGone'
  | 'resultDontApproveAgain'
  | 'resultNotApproved'
  | 'resultNothingSent'
  | 'resultUnknownCommunity'
  | 'resultLinksUnread'
  | 'startAgain'
  | 'setUpAgain'
  | RefusalKey

type Words = Record<ApprovalCopyLanguage, string>

const COPY: Record<ApprovalCopyKey, Words> = {
  approveTitle: { en: 'Approve a request', fr: 'Approuver une demande', ptBr: 'Aprovar uma solicitação' },
  community: { en: 'Community', fr: 'Communauté', ptBr: 'Comunidade' },
  forIdentity: { en: 'For your identity', fr: 'Pour votre identité', ptBr: 'Para sua identidade' },
  whatItDoes: { en: 'What it will do', fr: 'Ce que cela fera', ptBr: 'O que isso fará' },
  cantDescribe: {
    en: "Keyring can't describe this. Here is all of it, exactly as sent.",
    fr: "Keyring ne peut pas décrire ceci. Le voici en entier, tel qu'il a été envoyé.",
    ptBr: 'O Keyring não consegue descrever isto. Aqui está tudo, exatamente como foi enviado.',
  },
  approveOnlyIfKnown: {
    en: 'Approve only if you know why it was asked.',
    fr: 'Approuvez seulement si vous savez pourquoi on vous le demande.',
    ptBr: 'Aprove somente se você souber por que foi pedido.',
  },
  everyPart: { en: 'Every part of the action', fr: "Chaque partie de l'action", ptBr: 'Cada parte da ação' },
  marksNote: {
    en: 'Orange marks show hidden characters, and ones that turn text around.',
    fr: 'Les marques orange signalent les caractères cachés et ceux qui inversent le texte.',
    ptBr: 'As marcas laranja mostram caracteres ocultos e os que invertem o texto.',
  },
  communitySays: { en: '{community} says:', fr: '{community} dit :', ptBr: '{community} diz:' },
  theirWords: {
    en: "These are their words, not Keyring's.",
    fr: 'Ce sont leurs mots, pas ceux de Keyring.',
    ptBr: 'Estas são as palavras deles, não do Keyring.',
  },
  faceIdNote: {
    en: 'Approve asks for Face ID.',
    fr: 'Approuver demande Face ID.',
    ptBr: 'Aprovar pede o Face ID.',
  },
  markTurnsAround: { en: 'turns text around', fr: 'inverse le texte', ptBr: 'inverte o texto' },
  markHidden: { en: 'hidden character', fr: 'caractère caché', ptBr: 'caractere oculto' },

  actionMakeRole: {
    en: 'Make {subject} a {role}.',
    fr: 'Donner à {subject} le rôle {role}.',
    ptBr: 'Dar a {subject} o papel {role}.',
  },
  actionMoveRole: {
    en: 'Move {subject} from {fromRole} to {toRole}.',
    fr: 'Faire passer {subject} de {fromRole} à {toRole}.',
    ptBr: 'Mudar {subject} de {fromRole} para {toRole}.',
  },
  actionRevoke: {
    en: "Remove {subject}'s access.",
    fr: "Retirer l'accès de {subject}.",
    ptBr: 'Remover o acesso de {subject}.',
  },
  actionRemoveAdmin: {
    en: 'Remove {subject} as an administrator of the community.',
    fr: 'Retirer {subject} des administrateurs de la communauté.',
    ptBr: 'Remover {subject} como administrador da comunidade.',
  },

  resultApproved: {
    en: '{community} got your yes.',
    fr: '{community} a reçu votre oui.',
    ptBr: '{community} recebeu seu sim.',
  },
  resultDeclined: {
    en: 'You said no. {community} was told.',
    fr: 'Vous avez dit non. {community} en a été informée.',
    ptBr: 'Você disse não. {community} foi avisada.',
  },
  resultMayHaveGone: {
    en: 'This may have gone through. Check the website.',
    fr: 'Cela a peut-être abouti. Vérifiez sur le site.',
    ptBr: 'Isso pode ter dado certo. Confira no site.',
  },
  resultDontApproveAgain: {
    en: "Don't approve it again from here.",
    fr: "Ne l'approuvez pas à nouveau d'ici.",
    ptBr: 'Não aprove de novo por aqui.',
  },
  resultNotApproved: { en: 'Not approved', fr: 'Non approuvé', ptBr: 'Não aprovado' },
  resultNothingSent: { en: 'Nothing was sent.', fr: "Rien n'a été envoyé.", ptBr: 'Nada foi enviado.' },
  resultUnknownCommunity: {
    en: "Keyring doesn't know this community.",
    fr: 'Keyring ne connaît pas cette communauté.',
    ptBr: 'O Keyring não conhece esta comunidade.',
  },
  resultLinksUnread: {
    en: "Keyring couldn't read your saved links.",
    fr: "Keyring n'a pas pu lire vos liens enregistrés.",
    ptBr: 'O Keyring não conseguiu ler seus vínculos salvos.',
  },
  startAgain: { en: 'Start again', fr: 'Recommencer', ptBr: 'Começar de novo' },
  setUpAgain: {
    en: 'Set up approvals again',
    fr: 'Configurer à nouveau les approbations',
    ptBr: 'Configurar as aprovações de novo',
  },

  refusalExpired: {
    en: 'This request has expired.',
    fr: 'Cette demande a expiré.',
    ptBr: 'Esta solicitação expirou.',
  },
  refusalOtherIdentity: {
    en: "This request isn't for your identity.",
    fr: "Cette demande n'est pas pour votre identité.",
    ptBr: 'Esta solicitação não é para sua identidade.',
  },
  refusalMismatch: {
    en: "This request doesn't match what was shown.",
    fr: 'Cette demande ne correspond pas à ce qui a été affiché.',
    ptBr: 'Esta solicitação não corresponde ao que foi mostrado.',
  },
  refusalClock: {
    en: "Your phone's clock is off. Set it to automatic and try again.",
    fr: "L'horloge de votre téléphone est décalée. Réglez-la sur automatique et réessayez.",
    ptBr: 'O relógio do seu telefone está errado. Deixe no automático e tente de novo.',
  },
  refusalIphoneOnly: {
    en: 'Approvals only work on an iPhone.',
    fr: 'Les approbations ne fonctionnent que sur un iPhone.',
    ptBr: 'As aprovações só funcionam em um iPhone.',
  },
  refusalKeyLost: {
    en: "Face ID changed, so this phone's approval key stopped working. Set up approvals again.",
    fr: "Face ID a changé : la clé d'approbation de ce téléphone ne fonctionne plus. Configurez à nouveau les approbations.",
    ptBr: 'O Face ID mudou, então a chave de aprovação deste telefone parou de funcionar. Configure as aprovações de novo.',
  },
  refusalLocked: {
    en: 'The wallet was locked. Start again.',
    fr: 'Le portefeuille a été verrouillé. Recommencez.',
    ptBr: 'A carteira foi bloqueada. Comece de novo.',
  },
  refusalAgentRefused: {
    en: "Your agent didn't let this phone in.",
    fr: "Votre agent n'a pas laissé entrer ce téléphone.",
    ptBr: 'Seu agente não deixou este telefone entrar.',
  },
  refusalAgentUnreachable: {
    en: "Your agent couldn't be reached.",
    fr: "Votre agent n'a pas pu être joint.",
    ptBr: 'Não foi possível falar com seu agente.',
  },
  refusalAgentLeaving: {
    en: 'Your agent is being unlinked.',
    fr: 'Votre agent est en cours de dissociation.',
    ptBr: 'Seu agente está sendo desvinculado.',
  },
  refusalAgentNeedsUpdate: {
    en: 'Your agent needs an update.',
    fr: 'Votre agent doit être mis à jour.',
    ptBr: 'Seu agente precisa de uma atualização.',
  },
  refusalCommunityUnread: {
    en: "Keyring couldn't read the community's details.",
    fr: "Keyring n'a pas pu lire les informations de la communauté.",
    ptBr: 'O Keyring não conseguiu ler os dados da comunidade.',
  },
  refusalNotAccepted: {
    en: "{community} didn't accept it.",
    fr: "{community} ne l'a pas accepté.",
    ptBr: '{community} não aceitou.',
  },
  refusalOther: {
    en: "Keyring couldn't finish this. Nothing was approved.",
    fr: "Keyring n'a pas pu terminer. Rien n'a été approuvé.",
    ptBr: 'O Keyring não conseguiu terminar. Nada foi aprovado.',
  },
}

const PLACEHOLDER = /\{(\w+)\}/g

/** One string, with its `{name}` parts filled from `params`. A part with no value stays as written. */
export function approvalText(
  key: ApprovalCopyKey,
  lang: ApprovalCopyLanguage,
  params: Record<string, string> = {}
): string {
  return COPY[key][lang].replace(PLACEHOLDER, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : whole
  )
}

/** The copy language for an i18next language tag: `fr*` → `fr`, `pt*` → `ptBr`, anything else → `en`. */
export function approvalLanguageOf(language: string): ApprovalCopyLanguage {
  const tag = (language ?? '').toLowerCase()
  if (tag.startsWith('fr')) return 'fr'
  if (tag.startsWith('pt')) return 'ptBr'
  return 'en'
}

/** `approvalText` in the language the app is showing. */
export function useApprovalCopy(): (key: ApprovalCopyKey, params?: Record<string, string>) => string {
  const { i18n } = useTranslation()
  const lang = approvalLanguageOf(i18n?.language ?? 'en')
  return useCallback((key: ApprovalCopyKey, params?: Record<string, string>) => approvalText(key, lang, params), [lang])
}
