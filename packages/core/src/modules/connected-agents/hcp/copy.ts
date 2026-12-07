/**
 * The HCP demo's strings (step 7.27 track C, "Copy"). Here, not in the localization files, which are not this
 * work's: view models return these keys and parameters, never text. `hcpText` is for tests and for whoever moves
 * these into the localization files later.
 *
 * `source` is where the English comes from. Every French and Portuguese string is PROPOSED: each needs a native
 * reader's approval before it moves into the localization files. Plan §6's copy rules hold for all of them.
 *
 * @module connected-agents/hcp/copy
 */

export type HcpCopyLanguage = 'en' | 'fr' | 'ptBr'

export type HcpCopySource = 'companion finding 6' | 'plan §6' | 'PROPOSED'

export type HcpCopyKey =
  | 'ApproveTitle'
  | 'ApproveOwnTerminal'
  | 'ApproveNotSignIn'
  | 'Approve'
  | 'CodeExpired'
  | 'AlreadyApproved'
  | 'ConnectionUnchecked'
  | 'ConnectionListed'
  | 'UnnamedAgent'
  | 'WrongNumber'
  | 'Locked'
  | 'StatusConnectedUntil'
  | 'StatusExpired'
  | 'StatusRevoked'
  | 'RevokeTelling'
  | 'RevokeTellingLater'
  | 'RevokeWaitingForAgent'
  | 'RevokeTold'
  | 'RevokeNotTold'
  | 'RevokeNothingDisclosed'
  | 'RevokeNotToldPast'
  | 'RevokeAlreadyEnded'
  | 'RevokeAlreadyDisconnected'
  | 'RevokeTitle'
  | 'RevokeBody'
  | 'Revoke'
  | 'Remove'
  | 'Removing'
  | 'RemoveNoticeTitle'
  | 'RemoveNoticeBody'
  | 'RemoveAnyway'
  | 'Keep'
  | 'RevokeUnreachable'
  | 'RevokeRefused'
  | 'RevokeNotYetIssued'
  | 'RevokeGrantAmbiguous'
  | 'NewMemoryTitle'
  | 'NewMemoryField'
  | 'NewMemoryHelper'
  | 'NewMemorySave'
  | 'MemorySaved'
  | 'MemoryNotSaved'
  | 'MemoryNoAnswer'
  | 'MemoryRefused'
  | 'MemoryNoVta'
  | 'ApproveNotApproved'
  | 'ApproveNotRecorded'
  | 'ApproveDeclined'
  | 'ApproveAnsweredElsewhere'
  | 'ApproveCancelled'
  | 'ApproveAllowsPurposes'
  | 'ApproveNotTemporary'
  | 'ApproveBadTerm'
  | 'ApproveClientName'
  | 'ApproveShowFullId'
  | 'ApproveHideFullId'
  | 'ApproveRunBy'
  | 'ApproveCanRead'
  | 'ApprovePurpose'
  | 'ApproveKeepHour'
  | 'ApproveKeepHours'
  | 'ApproveKeepMinute'
  | 'ApproveKeepMinutes'
  | 'ApproveKeepSecond'
  | 'ApproveKeepSeconds'
  | 'ApproveTermEnds'
  | 'ApproveFollowsDirectives'
  | 'ApproveNoDirectives'
  | 'WaitingTooLong'
  | 'ApproveSiteTitle'
  | 'ApproveReads'
  | 'ApproveSiteWants'
  | 'ApproveForHour'
  | 'ApproveForHours'
  | 'ApproveForMinute'
  | 'ApproveForMinutes'
  | 'ReadsForHour'
  | 'ReadsForHours'
  | 'ReadsForMinute'
  | 'ReadsForMinutes'
  | 'ApproveWithFaceId'
  | 'ApproveWithTouchId'
  | 'ApproveWithOpticId'
  | 'ApproveWithFingerprint'
  | 'ApproveWithFace'
  | 'ApproveWithIris'
  | 'ApproveWithScreenLock'
  | 'ApproveStartedYourself'
  | 'NumberWhereStarted'
  | 'NumberBodyWhereStarted'
  | 'NumberFieldWhereStarted'
  | 'WrongNumberWhereStarted'
  | 'CodeExpiredStartAgain'
  | 'ApproveNotApprovedStartAgain'

/**
 * The keys for a refusal (added after the brief, at review): unlike `RevokeUnreachable` and `MemoryNotSaved`, the
 * same request fails the same way every time, so none of these strings may offer another attempt.
 */
export const HCP_REFUSAL_KEYS = ['RevokeRefused', 'MemoryRefused'] as const satisfies readonly HcpCopyKey[]

export const HCP_COPY: Record<HcpCopyKey, { en: string; fr: string; ptBr: string; source: HcpCopySource }> = {
  ApproveTitle: {
    en: 'Connect "{{name}}"?',
    fr: 'Connecter « {{name}} » ?',
    ptBr: 'Conectar "{{name}}"?',
    source: 'plan §6',
  },
  ApproveOwnTerminal: {
    en: 'Only continue if you ran the command in your own terminal just now.',
    fr: 'Continuez seulement si vous venez de lancer la commande dans votre propre terminal.',
    ptBr: 'Só continue se você acabou de executar o comando no seu próprio terminal.',
    source: 'plan §6',
  },
  // Keyring's own line on every HCP consent, never an effect: the base path's `ConnectedAgents.ApproveNotSignIn`.
  ApproveNotSignIn: {
    en: 'Approving gives access. It is not signing in.',
    fr: "Approuver donne un accès. Ce n'est pas une connexion à votre compte.",
    ptBr: 'Aprovar dá acesso. Não é um login.',
    source: 'plan §6',
  },
  Approve: {
    en: 'Approve',
    fr: 'Approuver',
    ptBr: 'Aprovar',
    source: 'plan §6',
  },
  CodeExpired: {
    en: 'This code has expired. Run the command again.',
    fr: 'Ce code a expiré. Relancez la commande.',
    ptBr: 'Este código expirou. Execute o comando novamente.',
    source: 'plan §6',
  },
  AlreadyApproved: {
    en: 'This link was already approved.',
    fr: 'Ce lien a déjà été approuvé.',
    ptBr: 'Este link já foi aprovado.',
    source: 'PROPOSED',
  },
  // On the card of a grant approved from Requests or a notification, where no scan and no number were involved.
  ConnectionUnchecked: {
    en: 'Approved from Requests, so no number was checked. "{{name}}" is the name the agent gave itself.',
    fr: "Approuvé depuis les demandes, donc aucun numéro n'a été vérifié. « {{name}} » est le nom que l'agent s'est donné.",
    ptBr: 'Aprovado pelos pedidos, então nenhum número foi conferido. "{{name}}" é o nome que o próprio agente se deu.',
    source: 'PROPOSED',
  },
  // On the card of a grant read from the VTA's own grant list (`./listedGrants.ts`): it was not approved on this phone.
  ConnectionListed: {
    en: 'Found on your VTA, not approved on this phone, so no number was checked. "{{name}}" is the name the agent gave itself.',
    fr: "Trouvé sur votre VTA, pas approuvé sur ce téléphone, donc aucun numéro n'a été vérifié. « {{name}} » est le nom que l'agent s'est donné.",
    ptBr: 'Encontrado no seu VTA, não aprovado neste telefone, então nenhum número foi conferido. "{{name}}" é o nome que o próprio agente se deu.',
    source: 'PROPOSED',
  },
  // The name kept for a grant the VTA lists with no client name, so its card can still be drawn and revoked.
  UnnamedAgent: {
    en: 'Unnamed agent',
    fr: 'Agent sans nom',
    ptBr: 'Agente sem nome',
    source: 'PROPOSED',
  },
  WrongNumber: {
    en: "That isn't the number in your terminal. Nothing was connected.",
    fr: "Ce n'est pas le numéro affiché dans votre terminal. Rien n'a été connecté.",
    ptBr: 'Esse não é o número do seu terminal. Nada foi conectado.',
    source: 'plan §6',
  },
  Locked: {
    en: 'Too many wrong numbers. Try again in {{n}} minutes.',
    fr: 'Trop de numéros erronés. Réessayez dans {{n}} minutes.',
    ptBr: 'Números errados demais. Tente de novo em {{n}} minutos.',
    source: 'plan §6',
  },
  StatusConnectedUntil: {
    en: 'Connected until {{time}}',
    fr: "Connecté jusqu'à {{time}}",
    ptBr: 'Conectado até {{time}}',
    source: 'companion finding 6',
  },
  StatusExpired: {
    en: 'Expired',
    fr: 'Expiré',
    ptBr: 'Expirado',
    source: 'companion finding 6',
  },
  StatusRevoked: {
    en: 'Revoked',
    fr: 'Révoqué',
    ptBr: 'Revogado',
    source: 'companion finding 6',
  },
  RevokeTelling: {
    en: 'Revoked. Telling "{{name}}"…',
    fr: 'Révoqué. Nous prévenons « {{name}} »…',
    ptBr: 'Revogado. Avisando "{{name}}"…',
    source: 'companion finding 6',
  },
  // "Telling…" with no confirmation 10 s after it first showed (`HCP_TELLING_LATER_MS`): the access has already ended,
  // only the notice waits. A confirmation that comes later still shows `RevokeTold`.
  RevokeTellingLater: {
    en: 'Revoked. "{{name}}" will be told when it\'s next online.',
    fr: 'Révoqué. « {{name}} » sera prévenu à sa prochaine connexion.',
    ptBr: 'Revogado. "{{name}}" será avisado quando estiver on-line de novo.',
    source: 'PROPOSED',
  },
  // The VTA's grant list shows the grant revoked while the notice is still being sent. No longer drawn (12-05): a notice
  // still waiting reads "Telling…", then `RevokeTellingLater`, in either state (`HcpNoticeLine`). Kept for its record.
  RevokeWaitingForAgent: {
    en: 'Revoked. Waiting for the agent to confirm.',
    fr: "Révoqué. En attente de la confirmation de l'agent.",
    ptBr: 'Revogado. Aguardando a confirmação do agente.',
    source: 'PROPOSED',
  },
  RevokeTold: {
    en: 'Revoked. "{{name}}" was told at {{time}}.',
    fr: 'Révoqué. « {{name}} » a été prévenu à {{time}}.',
    ptBr: 'Revogado. "{{name}}" foi avisado às {{time}}.',
    source: 'companion finding 6',
  },
  RevokeNotTold: {
    en: 'Revoked. We couldn\'t tell "{{name}}". Anything it read stops being usable at {{time}}.',
    fr: "Révoqué. Nous n'avons pas pu prévenir « {{name}} ». Ce qu'il a lu cesse d'être utilisable à {{time}}.",
    ptBr: 'Revogado. Não conseguimos avisar "{{name}}". O que ele leu deixa de poder ser usado às {{time}}.',
    source: 'companion finding 6',
  },
  // Added for the notice read by grant (backlog 2, track 5): nothing was disclosed to the client under the grant, so
  // there is no one to tell. The English is the "Revoked." the three lines above open with; no new words.
  RevokeNothingDisclosed: {
    en: 'Revoked.',
    fr: 'Révoqué.',
    ptBr: 'Revogado.',
    source: 'PROPOSED',
  },
  // Added for the "Telling…" rule (the notice read from the audit log by grant): not told, and the time anything
  // it read stays usable has already passed (V0 copies last at most 1 h).
  RevokeNotToldPast: {
    en: 'Revoked. We couldn\'t tell "{{name}}". Anything it read stopped being usable at {{time}}.',
    fr: "Révoqué. Nous n'avons pas pu prévenir « {{name}} ». Ce qu'il a lu a cessé d'être utilisable à {{time}}.",
    ptBr: 'Revogado. Não conseguimos avisar "{{name}}". O que ele leu deixou de poder ser usado às {{time}}.',
    source: 'PROPOSED',
  },
  // The grant had expired before the revoke reached the VTA: no notice is sent for an expired grant. Names the access,
  // not the agent, as having ended (reworded at review).
  RevokeAlreadyEnded: {
    en: 'Access for "{{name}}" had already ended, so there was nothing to tell.',
    fr: "L'accès de « {{name}} » avait déjà pris fin, il n'y avait donc rien à lui dire.",
    ptBr: 'O acesso de "{{name}}" já tinha terminado, então não havia nada a avisar.',
    source: 'PROPOSED',
  },
  // The client had relinquished the grant itself: no notice follows a relinquishment.
  RevokeAlreadyDisconnected: {
    en: '"{{name}}" had already disconnected, so there was nothing to tell.',
    fr: "« {{name}} » s'était déjà déconnecté, il n'y avait donc rien à lui dire.",
    ptBr: '"{{name}}" já tinha se desconectado, então não havia nada a avisar.',
    source: 'PROPOSED',
  },
  // Added for the VTI hcp.md §5.1 contract, reworded at review: a request that names no purpose. No picker is
  // offered (no choice would reach the VTA), so the line states the real scope; the purposes follow as rows.
  ApproveAllowsPurposes: {
    en: '"{{name}}" didn\'t say what it needs this for. If you approve, it may use it for any of these:',
    fr: "« {{name}} » n'a pas dit à quoi cela lui sert. Si vous approuvez, il pourra l'utiliser pour chacun de ces usages :",
    ptBr: '"{{name}}" não disse para que precisa disso. Se você aprovar, ele poderá usar para qualquer um destes fins:',
    source: 'PROPOSED',
  },
  // Added with the readable approve rows. The name is the agent's own claim (it can say anything), so the line says so
  // and the shortened key always stands beside it; the full key is one tap away.
  ApproveClientName: {
    en: 'It calls itself "{{name}}" ({{key}}).',
    fr: 'Il se présente comme « {{name}} » ({{key}}).',
    ptBr: 'Ele se apresenta como "{{name}}" ({{key}}).',
    source: 'PROPOSED',
  },
  ApproveShowFullId: {
    en: 'Show full ID',
    fr: "Afficher l'identifiant complet",
    ptBr: 'Mostrar o ID completo',
    source: 'PROPOSED',
  },
  ApproveHideFullId: {
    en: 'Hide full ID',
    fr: "Masquer l'identifiant complet",
    ptBr: 'Ocultar o ID completo',
    source: 'PROPOSED',
  },
  // The approve rows in Keyring's words, made from each effect's detail (`screens/approveRows.ts`, `rowWords`).
  // The operator line is left out when the VTA has no operator configured.
  ApproveRunBy: {
    en: 'Run by {{operator}}.',
    fr: 'Géré par {{operator}}.',
    ptBr: 'Operado por {{operator}}.',
    source: 'PROPOSED',
  },
  ApproveCanRead: {
    en: 'It can read: {{what}}.',
    fr: 'Il peut lire : {{what}}.',
    ptBr: 'Ele pode ler: {{what}}.',
    source: 'PROPOSED',
  },
  ApprovePurpose: {
    en: 'What for: {{why}}.',
    fr: 'Dans quel but : {{why}}.',
    ptBr: 'Para quê: {{why}}.',
    source: 'PROPOSED',
  },
  // One key per unit and number, so each language says "1 hour" and "2 hours" its own way.
  ApproveKeepHour: {
    en: 'It can keep what it reads for up to 1 hour after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à 1 heure après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até 1 hora depois de ler.',
    source: 'PROPOSED',
  },
  ApproveKeepHours: {
    en: 'It can keep what it reads for up to {{n}} hours after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à {{n}} heures après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até {{n}} horas depois de ler.',
    source: 'PROPOSED',
  },
  ApproveKeepMinute: {
    en: 'It can keep what it reads for up to 1 minute after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à 1 minute après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até 1 minuto depois de ler.',
    source: 'PROPOSED',
  },
  ApproveKeepMinutes: {
    en: 'It can keep what it reads for up to {{n}} minutes after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à {{n}} minutes après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até {{n}} minutos depois de ler.',
    source: 'PROPOSED',
  },
  ApproveKeepSecond: {
    en: 'It can keep what it reads for up to 1 second after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à 1 seconde après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até 1 segundo depois de ler.',
    source: 'PROPOSED',
  },
  ApproveKeepSeconds: {
    en: 'It can keep what it reads for up to {{n}} seconds after reading it.',
    fr: "Il peut garder ce qu'il lit jusqu'à {{n}} secondes après l'avoir lu.",
    ptBr: 'Ele pode guardar o que lê por até {{n}} segundos depois de ler.',
    source: 'PROPOSED',
  },
  ApproveTermEnds: {
    en: 'Temporary: it ends by {{time}} at the latest.',
    fr: "Temporaire : jusqu'à {{time}} au plus tard.",
    ptBr: 'Temporário: vale até {{time}}, no máximo.',
    source: 'PROPOSED',
  },
  ApproveFollowsDirectives: {
    en: 'It says it follows the instructions you give it about answering.',
    fr: 'Il dit suivre les consignes que vous lui donnez pour répondre.',
    ptBr: 'Ele diz que segue as instruções que você der para responder.',
    source: 'PROPOSED',
  },
  ApproveNoDirectives: {
    en: "It doesn't say it follows the instructions you give it about answering.",
    fr: 'Il ne dit pas suivre les consignes que vous lui donnez pour répondre.',
    ptBr: 'Ele não diz que segue as instruções que você der para responder.',
    source: 'PROPOSED',
  },
  // Added at review: V0 approves a temporary grant only, so a request to stay connected is declined.
  ApproveNotTemporary: {
    en: '"{{name}}" asks to stay connected. Keyring can\'t approve that yet, so it was declined.',
    fr: "« {{name}} » demande à rester connecté. Keyring ne peut pas encore l'approuver, la demande a donc été refusée.",
    ptBr: '"{{name}}" pede para ficar conectado. O Keyring ainda não pode aprovar isso, então o pedido foi recusado.',
    source: 'PROPOSED',
  },
  // Added at review: the grant would end in the past, or more than 24 hours ahead (HCP 6.1.3), so it was declined.
  ApproveBadTerm: {
    en: '"{{name}}" asked for access ending at a time Keyring can\'t approve, so it was declined.',
    fr: '« {{name}} » a demandé un accès qui se termine à une heure que Keyring ne peut pas approuver, la demande a donc été refusée.',
    ptBr: '"{{name}}" pediu um acesso que termina num horário que o Keyring não pode aprovar, então o pedido foi recusado.',
    source: 'PROPOSED',
  },
  RevokeTitle: {
    en: 'Revoke "{{name}}"?',
    fr: 'Révoquer « {{name}} » ?',
    ptBr: 'Revogar "{{name}}"?',
    source: 'companion finding 6',
  },
  RevokeBody: {
    en: "It can't read anything new from now on. We'll tell it to stop using what it already read, and show you when it has heard.",
    fr: "Il ne peut plus rien lire de nouveau à partir de maintenant. Nous lui disons d'arrêter d'utiliser ce qu'il a déjà lu, et nous vous montrons quand il l'a appris.",
    ptBr: 'Ele não pode ler nada novo a partir de agora. Vamos dizer a ele para parar de usar o que já leu e mostrar quando ele receber o aviso.',
    source: 'companion finding 6',
  },
  Revoke: {
    en: 'Revoke',
    fr: 'Révoquer',
    ptBr: 'Revogar',
    source: 'companion finding 6',
  },
  // On an ended row (revoked or expired): takes the connection off this phone. Only an ended one is offered.
  Remove: {
    en: 'Remove',
    fr: 'Retirer',
    ptBr: 'Remover',
    source: 'PROPOSED',
  },
  // On the row while its removal runs.
  Removing: {
    en: 'Removing…',
    fr: 'Retrait…',
    ptBr: 'Removendo…',
    source: 'PROPOSED',
  },
  // Asked before removing a revoked connection whose notice to the agent is still being sent.
  RemoveNoticeTitle: {
    en: 'Remove "{{name}}"?',
    fr: 'Retirer « {{name}} » ?',
    ptBr: 'Remover "{{name}}"?',
    source: 'PROPOSED',
  },
  RemoveNoticeBody: {
    en: "Keyring is still telling the agent that its access ended. If you remove it now, you won't see whether the agent was told.",
    fr: "Keyring est encore en train de dire à l'agent que son accès a pris fin. Si vous le retirez maintenant, vous ne verrez pas si l'agent a été prévenu.",
    ptBr: 'O Keyring ainda está avisando o agente de que o acesso dele terminou. Se você remover agora, não vai ver se o agente foi avisado.',
    source: 'PROPOSED',
  },
  RemoveAnyway: {
    en: 'Remove anyway',
    fr: 'Retirer quand même',
    ptBr: 'Remover mesmo assim',
    source: 'PROPOSED',
  },
  Keep: {
    en: 'Keep',
    fr: 'Garder',
    ptBr: 'Manter',
    source: 'companion finding 6',
  },
  RevokeUnreachable: {
    en: 'We couldn\'t reach your VTA, so "{{name}}" is still connected.',
    fr: "Nous n'avons pas pu joindre votre VTA, donc « {{name}} » est toujours connecté.",
    ptBr: 'Não conseguimos falar com seu VTA, então "{{name}}" continua conectado.',
    source: 'plan §6',
  },
  // Plan §6 has no words for a refused revoke; this follows its "Your VTA refused this connection. Nothing was
  // connected." A refusal (for example `notFound`, a grant the VTA no longer holds) repeats, so no "try again".
  RevokeRefused: {
    en: 'Your VTA refused to revoke "{{name}}", so nothing changed here.',
    fr: "Votre VTA a refusé de révoquer « {{name}} », donc rien n'a changé ici.",
    ptBr: 'Seu VTA recusou revogar "{{name}}", então nada mudou aqui.',
    source: 'PROPOSED',
  },
  // Added at review of the §5.1 alignment: nothing was sent, because the grant is not in the audit log yet (the
  // client has not picked up its access). It can be tried again shortly.
  RevokeNotYetIssued: {
    en: '"{{name}}" hasn\'t picked up its access yet. Try again in a minute.',
    fr: "« {{name}} » n'a pas encore récupéré son accès. Réessayez dans une minute.",
    ptBr: '"{{name}}" ainda não pegou seu acesso. Tente de novo em um minuto.',
    source: 'PROPOSED',
  },
  // Added at review of the §5.1 alignment: nothing was sent, because Keyring cannot tell which of the client's grants
  // is this connection's (two approvals at once). Revoking the wrong one would end the wrong access.
  RevokeGrantAmbiguous: {
    en: 'Keyring can\'t tell yet which access of "{{name}}" to end, so nothing changed. Try again later.',
    fr: "Keyring ne sait pas encore quel accès de « {{name}} » arrêter, donc rien n'a changé. Réessayez plus tard.",
    ptBr: 'O Keyring ainda não sabe qual acesso de "{{name}}" encerrar, então nada mudou. Tente de novo mais tarde.',
    source: 'PROPOSED',
  },
  NewMemoryTitle: {
    en: 'Add a note about you',
    fr: 'Ajouter une note sur vous',
    ptBr: 'Adicionar uma nota sobre você',
    source: 'PROPOSED',
  },
  NewMemoryField: {
    en: 'What should your tools know about you?',
    fr: 'Que doivent savoir vos outils sur vous ?',
    ptBr: 'O que suas ferramentas devem saber sobre você?',
    source: 'PROPOSED',
  },
  NewMemoryHelper: {
    en: 'Any tool you let see your general preferences can read it.',
    fr: 'Tout outil que vous autorisez à voir vos préférences générales peut la lire.',
    ptBr: 'Qualquer ferramenta que você deixar ver suas preferências gerais pode lê-la.',
    source: 'PROPOSED',
  },
  NewMemorySave: {
    en: 'Save',
    fr: 'Enregistrer',
    ptBr: 'Salvar',
    source: 'companion finding 6',
  },
  MemorySaved: {
    en: 'Note saved.',
    fr: 'Note enregistrée.',
    ptBr: 'Nota salva.',
    source: 'PROPOSED',
  },
  MemoryNotSaved: {
    en: "We couldn't reach your VTA, so this note wasn't saved.",
    fr: "Nous n'avons pas pu joindre votre VTA, donc cette note n'a pas été enregistrée.",
    ptBr: 'Não conseguimos falar com seu VTA, então esta nota não foi salva.',
    source: 'PROPOSED',
  },
  // The VTA took the task but gave no answer: the note may be saved, and saving again may make a second copy.
  MemoryNoAnswer: {
    en: "Your VTA didn't answer, so we don't know if this note was saved. If you save it again, you may have it twice.",
    fr: "Votre VTA n'a pas répondu, donc nous ne savons pas si cette note a été enregistrée. Si vous l'enregistrez à nouveau, vous pourriez l'avoir en double.",
    ptBr: 'Seu VTA não respondeu, então não sabemos se esta nota foi salva. Se você salvar de novo, ela pode ficar duplicada.',
    source: 'PROPOSED',
  },
  // Plan §6 has no words for a refused memory; as `RevokeRefused`, it follows "Your VTA refused this connection." and
  // offers no retry, since the same memory would be refused again.
  MemoryRefused: {
    en: "Your VTA refused this note, so it wasn't saved.",
    fr: "Votre VTA a refusé cette note, donc elle n'a pas été enregistrée.",
    ptBr: 'Seu VTA recusou esta nota, então ela não foi salva.',
    source: 'PROPOSED',
  },
  // Added at review: a phone with no manager DID is not signed in to a VTA, which is not an unreachable one, and
  // nothing was sent. Plan §6 has no sign-in words to reuse.
  MemoryNoVta: {
    en: "This phone isn't signed in to your VTA, so this note wasn't saved.",
    fr: "Ce téléphone n'est pas identifié auprès de votre VTA, donc cette note n'a pas été enregistrée.",
    ptBr: 'Este telefone não está conectado ao seu VTA, então esta nota não foi salva.',
    source: 'PROPOSED',
  },
  // Added at review, the approve flow's `failed` and `cancelled`, one key per case, never the error text. Plan §6 has
  // words for none of them.
  // Nothing was approved (the record before `decide` failed, or no name was given): another attempt is safe.
  ApproveNotApproved: {
    en: 'Nothing was approved, so nothing was connected. Run the command again.',
    fr: "Rien n'a été approuvé, donc rien n'a été connecté. Relancez la commande.",
    ptBr: 'Nada foi aprovado, então nada foi conectado. Execute o comando novamente.',
    source: 'PROPOSED',
  },
  // The VTA approved and the grant exists; only Keyring's record failed, and the reconcile completes it. No other
  // attempt may be offered: a second approval would create a second grant.
  ApproveNotRecorded: {
    en: 'Your VTA approved "{{name}}". It will show as connected the next time Keyring starts.',
    fr: 'Votre VTA a approuvé « {{name}} ». Il apparaîtra comme connecté au prochain démarrage de Keyring.',
    ptBr: 'Seu VTA aprovou "{{name}}". Ele vai aparecer como conectado na próxima vez que o Keyring abrir.',
    source: 'PROPOSED',
  },
  // The VTA did not approve (the request settled otherwise, carried its own error, or `decide` failed). It says
  // nothing about whether something was connected: after a failed `decide` the reconcile may still complete it.
  ApproveDeclined: {
    en: "Your VTA didn't approve this connection.",
    fr: "Votre VTA n'a pas approuvé cette connexion.",
    ptBr: 'Seu VTA não aprovou esta conexão.',
    source: 'PROPOSED',
  },
  // The request was approved elsewhere in Keyring (the ordinary requests list) while this flow waited: not declined.
  ApproveAnsweredElsewhere: {
    en: 'This request was already answered elsewhere in Keyring.',
    fr: 'Cette demande a déjà reçu une réponse ailleurs dans Keyring.',
    ptBr: 'Este pedido já foi respondido em outro lugar do Keyring.',
    source: 'PROPOSED',
  },
  ApproveCancelled: {
    en: 'Cancelled. Nothing was connected.',
    fr: "Annulé. Rien n'a été connecté.",
    ptBr: 'Cancelado. Nada foi conectado.',
    source: 'PROPOSED',
  },
  // The connect's wait for the agent's request, past its time on screen (`HCP_WAIT_SHOWN_MS`), with "Try again". It
  // says only what is known: nothing has arrived yet. It is no failure, since the flow keeps waiting.
  WaitingTooLong: {
    en: "Keyring hasn't heard from the agent yet. Check that this phone is online, then try again.",
    fr: "Keyring n'a encore rien reçu de l'agent. Vérifiez que ce téléphone est en ligne, puis réessayez.",
    ptBr: 'O Keyring ainda não recebeu nada do agente. Verifique se este telefone está online e tente de novo.',
    source: 'PROPOSED',
  },
  // The simpler approve screen (12-05: "too dense on the eyes, make it simpler"). The title names the site or agent by
  // the name the person confirmed on the name step, never the request's own.
  ApproveSiteTitle: {
    en: 'Let “{{site}}” read your profile?',
    fr: 'Autoriser « {{site}} » à lire votre profil ?',
    ptBr: 'Permitir que “{{site}}” leia seu perfil?',
    source: 'PROPOSED',
  },
  // The three rows on the main screen, made from the effects' details (`screens/approveRows.ts`, `approveLayout`). The
  // first is the purpose description the request gives, as sent: the site's own claim, so it is said as the site's
  // words, never as something Keyring checked.
  ApproveSiteWants: {
    en: '“{{site}}” says it wants: {{description}}',
    fr: '« {{site}} » dit vouloir : {{description}}',
    ptBr: '“{{site}}” diz que quer: {{description}}',
    source: 'PROPOSED',
  },
  ApproveReads: {
    en: 'Reads: {{what}}',
    fr: 'Lit : {{what}}',
    ptBr: 'Lê: {{what}}',
    source: 'PROPOSED',
  },
  // How long the grant is asked for, before it is approved: the length only, never a clock time (the grant's own end
  // is known only once the VTA issues it). One key per unit and number, as the copy rule's keys.
  ApproveForHour: {
    en: 'For: 1 hour',
    fr: 'Pendant : 1 heure',
    ptBr: 'Por: 1 hora',
    source: 'PROPOSED',
  },
  ApproveForHours: {
    en: 'For: {{n}} hours',
    fr: 'Pendant : {{n}} heures',
    ptBr: 'Por: {{n}} horas',
    source: 'PROPOSED',
  },
  ApproveForMinute: {
    en: 'For: 1 minute',
    fr: 'Pendant : 1 minute',
    ptBr: 'Por: 1 minuto',
    source: 'PROPOSED',
  },
  ApproveForMinutes: {
    en: 'For: {{n}} minutes',
    fr: 'Pendant : {{n}} minutes',
    ptBr: 'Por: {{n}} minutos',
    source: 'PROPOSED',
  },
  // Done's line while the grant's own end is not known yet: who can read, and for how long, as the "For" line above says
  // it. Once the end is known, Done says "Connected until <time>." instead. Named, so fr and pt-br need no "they".
  ReadsForHour: {
    en: '{{name}} can read your profile for 1 hour',
    fr: '{{name}} peut lire votre profil pendant 1 heure',
    ptBr: '{{name}} pode ler o seu perfil por 1 hora',
    source: 'PROPOSED',
  },
  ReadsForHours: {
    en: '{{name}} can read your profile for {{n}} hours',
    fr: '{{name}} peut lire votre profil pendant {{n}} heures',
    ptBr: '{{name}} pode ler o seu perfil por {{n}} horas',
    source: 'PROPOSED',
  },
  ReadsForMinute: {
    en: '{{name}} can read your profile for 1 minute',
    fr: '{{name}} peut lire votre profil pendant 1 minute',
    ptBr: '{{name}} pode ler o seu perfil por 1 minuto',
    source: 'PROPOSED',
  },
  ReadsForMinutes: {
    en: '{{name}} can read your profile for {{n}} minutes',
    fr: '{{name}} peut lire votre profil pendant {{n}} minutes',
    ptBr: '{{name}} pode ler o seu perfil por {{n}} minutos',
    source: 'PROPOSED',
  },
  // Approve names the phone's own lock (`ownerLockKind`, as the confirm sheets do); a lock it cannot name is "Approve".
  ApproveWithFaceId: {
    en: 'Approve with Face ID',
    fr: 'Approuver avec Face ID',
    ptBr: 'Aprovar com Face ID',
    source: 'PROPOSED',
  },
  ApproveWithTouchId: {
    en: 'Approve with Touch ID',
    fr: 'Approuver avec Touch ID',
    ptBr: 'Aprovar com Touch ID',
    source: 'PROPOSED',
  },
  ApproveWithOpticId: {
    en: 'Approve with Optic ID',
    fr: 'Approuver avec Optic ID',
    ptBr: 'Aprovar com Optic ID',
    source: 'PROPOSED',
  },
  ApproveWithFingerprint: {
    en: 'Approve with fingerprint',
    fr: "Approuver avec l'empreinte digitale",
    ptBr: 'Aprovar com a impressão digital',
    source: 'PROPOSED',
  },
  ApproveWithFace: {
    en: 'Approve with face unlock',
    fr: 'Approuver avec le déverrouillage facial',
    ptBr: 'Aprovar com o desbloqueio facial',
    source: 'PROPOSED',
  },
  ApproveWithIris: {
    en: 'Approve with iris scan',
    fr: "Approuver avec la lecture de l'iris",
    ptBr: 'Aprovar com a leitura da íris',
    source: 'PROPOSED',
  },
  ApproveWithScreenLock: {
    en: 'Approve with screen lock',
    fr: "Approuver avec le verrouillage de l'écran",
    ptBr: 'Aprovar com o bloqueio de tela',
    source: 'PROPOSED',
  },
  // Neutral for every scanned memory-access connect, a site's or a terminal's: the warning, and the number step's title.
  ApproveStartedYourself: {
    en: 'Only continue if you started this yourself, just now.',
    fr: "Continuez seulement si c'est vous qui venez de lancer ceci.",
    ptBr: 'Só continue se você mesmo começou isto, agora há pouco.',
    source: 'PROPOSED',
  },
  NumberWhereStarted: {
    en: 'Enter the number shown where you started this.',
    fr: 'Saisissez le numéro affiché là où vous avez commencé.',
    ptBr: 'Digite o número mostrado onde você começou.',
    source: 'PROPOSED',
  },
  // The rest of the number step, and its two ends, in the same neutral words (12-05): the base pairing keeps its
  // terminal words (`ConnectedAgents.NumberBodyFourDigits`, `NumberFieldLabel`); `WrongNumber` and `CodeExpired` above are
  // no longer drawn.
  NumberBodyWhereStarted: {
    en: 'Type the four digits shown where you started this. You get one try.',
    fr: "Saisissez les quatre chiffres affichés là où vous avez commencé. Vous n'avez qu'un essai.",
    ptBr: 'Digite os quatro dígitos mostrados onde você começou. Você tem uma tentativa.',
    source: 'PROPOSED',
  },
  NumberFieldWhereStarted: {
    en: 'Number shown where you started this',
    fr: 'Numéro affiché là où vous avez commencé',
    ptBr: 'Número mostrado onde você começou',
    source: 'PROPOSED',
  },
  WrongNumberWhereStarted: {
    en: "That isn't the number shown where you started this. Nothing was connected.",
    fr: "Ce n'est pas le numéro affiché là où vous avez commencé. Rien n'a été connecté.",
    ptBr: 'Esse não é o número mostrado onde você começou. Nada foi conectado.',
    source: 'PROPOSED',
  },
  CodeExpiredStartAgain: {
    en: 'This code has expired. Start again where you began.',
    fr: 'Ce code a expiré. Recommencez là où vous avez commencé.',
    ptBr: 'Este código expirou. Comece de novo onde você começou.',
    source: 'PROPOSED',
  },
  // `ApproveNotApproved` in the same neutral words: nothing was approved, and another attempt is safe, so it offers one.
  ApproveNotApprovedStartAgain: {
    en: 'Nothing was approved, so nothing was connected. Start again where you began.',
    fr: "Rien n'a été approuvé, donc rien n'a été connecté. Relancez la démarche là où vous l'avez commencée.",
    ptBr: 'Nada foi aprovado, então nada foi conectado. Comece de novo onde você começou.',
    source: 'PROPOSED',
  },
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g

/** The `{{name}}`-style placeholder names a string uses, each once, sorted. */
export function hcpPlaceholders(text: string): string[] {
  const names = new Set<string>()
  for (const m of text.matchAll(PLACEHOLDER)) names.add(m[1])
  return [...names].sort()
}

/**
 * The string for `key` in `lang`, with each `{{name}}` filled from `params`. A placeholder with no value is left as
 * it is, so a missing parameter shows rather than reading as an empty name.
 */
export function hcpText(key: HcpCopyKey, lang: HcpCopyLanguage, params: Record<string, string> = {}): string {
  return HCP_COPY[key][lang].replace(PLACEHOLDER, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : whole
  )
}
