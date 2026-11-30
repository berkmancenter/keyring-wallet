/**
 * Who an agent in a room is (§3.16, §6; step 7.14; canvas frames 14, 39 and 40; backlog 3 Section B, part T4): the
 * body RoomIdentitySheet draws in place of a person's when `useAgentIdentity(roomId, did)` finds an agent. A view:
 * every name arrives as the words to draw, and nothing here resolves a DID or reads a record. The sheet's wiring (the
 * hook call, inside the sheet, only when `isAgentRoomsEnabled()`) is a follow-up once fb's logic part merges.
 *
 * - **own** (frame 14): the owner's own agent, from Keyring's local records: the mark, "Belongs to <owner>" from the
 *   VDC, "Mention it as", then "Answers other people".
 * - **verified** (frame 39): another member's agent with a verified delegation (§3.16 layer 2): the mark, the owner,
 *   the ✓ line, "Not a member of this community…", then its identity and its verified name, or "No verified name".
 * - **unverified** (frame 40): no evidence. The heading is the shortened DID, never the name it gave itself, and there
 *   is no mark and no robot (PLAN:861).
 *
 * @module connected-agents/screens/AgentIdentityBody
 */
import Clipboard from '@react-native-clipboard/clipboard'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { shortDid } from '../../trust-tasks/screens/communityName'
import { AgentAvatar, AgentTag } from '../components/AgentMark'
import AnswersOthersRow, { AnswersOthersRowProps } from '../components/AnswersOthersRow'
import { AGENT_COLORS } from '../components/agentStyle'

/** What `useAgentIdentity(roomId, did)` returns (backlog 3 Section B, "The result types, exactly"). */
export type AgentIdentity =
  | { kind: 'none' }
  | { kind: 'own'; agentId: string; name: string; handle: string; owner: string; revoked?: true }
  | { kind: 'verified'; name?: string; owner: string; handle?: string; did: string; verifiedName?: string }
  | { kind: 'unverified'; did: string; calledName?: string }

/**
 * A verified agent name as the sheet draws it: `domain/@name` (§2.1, §6 "Verified name: <domain/@name>"). The port
 * keeps the whole `alsoKnownAs` claim (`https://domain/@name`) wherever it is matched, compared or copied; only the
 * drawn line drops a leading `https://`. Any other scheme is drawn as it is, without guessing.
 */
export const verifiedNameForDisplay = (name: string): string =>
  /^https:\/\//i.test(name) ? name.slice('https://'.length) : name

/** The variants this body draws: `'none'` is a person (or either switch off), and the sheet draws today's body. */
export type AgentIdentityShown = Exclude<AgentIdentity, { kind: 'none' }>

/** Whether the sheet draws this body in place of the person's: anything but `'none'`. */
export const isAgentIdentity = (identity: AgentIdentity): identity is AgentIdentityShown => identity.kind !== 'none'

export interface AgentIdentityBodyProps {
  identity: AgentIdentityShown
  /** "Answers other people" for an own agent: `useAnswersOthers(agentId)`'s state with the caller's handlers. */
  answersOthers?: AnswersOthersRowProps
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' })
// Names and DIDs are drawn as text, not HTML: the app's i18next escapes values by default, which would show "Noor's"
// as "Noor&#39;s" (the rooms screens pass the same option for member names).
const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  body: { gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  didHeading: { fontFamily: mono, fontWeight: '700', fontSize: 20, lineHeight: 28, color: AGENT_COLORS.text },
  owner: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 24, color: AGENT_COLORS.text },
  ownerVerified: { fontFamily: 'SourceSans3-Bold' },
  small: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  verifiedText: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.okText },
  revoked: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: AGENT_COLORS.quietBg,
  },
  revokedText: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 18, color: AGENT_COLORS.quietText },
  unknownAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AGENT_COLORS.quietBg,
  },
  unknownMark: { fontFamily: 'SourceSans3-Bold', fontSize: 26, color: AGENT_COLORS.quietText },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: AGENT_COLORS.primary,
    backgroundColor: AGENT_COLORS.avatar,
  },
  warn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E8B64A',
    backgroundColor: AGENT_COLORS.warnBg,
  },
  noticeText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  warnText: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.warnText },
  facts: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 8 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  factText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  copy: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
})

/** "Mention it as @<handle>." as a line among the facts (frames 39 and 40). */
const MentionFact: React.FC<{ handle: string; first?: boolean }> = ({ handle, first }) => {
  const { t } = useTranslation()
  return (
    <View style={[styles.fact, first ? undefined : styles.rule]} accessible>
      <Icon name="at" size={22} color={AGENT_COLORS.muted} accessibilityElementsHidden />
      <ThemedText style={styles.factText}>{t('ConnectedAgents.MentionAs', { handle, ...RAW })}</ThemedText>
    </View>
  )
}

/** "Its identity: <short DID>" with the copy action, which copies the whole DID (§3.16 layer 3). */
const IdentityFact: React.FC<{ did: string; first?: boolean }> = ({ did, first }) => {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <View style={[styles.fact, first ? undefined : styles.rule]}>
      <Icon name="key-outline" size={22} color={AGENT_COLORS.muted} accessibilityElementsHidden />
      <ThemedText style={styles.factText} testID={testIdWithKey('AgentIdentityDid')}>
        {t('ConnectedAgents.ItsIdentity', { did: shortDid(did), ...RAW })}
      </ThemedText>
      <Pressable
        style={styles.copy}
        onPress={() => {
          Clipboard.setString(did)
          setCopied(true)
        }}
        accessibilityRole="button"
        accessibilityLabel={(copied ? t('Rooms.IdCopied') : t('Rooms.CopyId')) as string}
        testID={testIdWithKey('AgentIdentityCopy')}
      >
        <Icon name={copied ? 'check' : 'content-copy'} size={22} color={AGENT_COLORS.primary} />
      </Pressable>
    </View>
  )
}

const OwnBody: React.FC<{
  identity: Extract<AgentIdentityShown, { kind: 'own' }>
  answersOthers?: AnswersOthersRowProps
}> = ({ identity, answersOthers }) => {
  const { t } = useTranslation()
  // A repair (backlog 3 Section B, part T4): an own agent the owner has revoked, still found because fb's
  // `markOwnAgents` keeps marking its past posts as the owner's. It is still the owner's agent, so it is drawn as one,
  // with "Revoked" under the owner line, and without "Mention it as" or "Answers other people": a mention would reach
  // nothing, and the setting no longer applies. "Keyring can't tell who this belongs to." would be false here.
  const revoked = identity.revoked === true
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <AgentAvatar size={56} />
        <View style={styles.headText}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {identity.name}
            </ThemedText>
            <AgentTag />
          </View>
          <ThemedText style={styles.owner} testID={testIdWithKey('AgentIdentityOwner')}>
            {t('ConnectedAgents.BelongsTo', { owner: identity.owner, ...RAW })}
          </ThemedText>
          {revoked ? (
            <View style={styles.revoked} testID={testIdWithKey('AgentIdentityRevoked')}>
              <ThemedText style={styles.revokedText}>{t('ConnectedAgents.StatusRevoked')}</ThemedText>
            </View>
          ) : (
            <ThemedText style={styles.small}>
              {t('ConnectedAgents.MentionAs', { handle: identity.handle, ...RAW })}
            </ThemedText>
          )}
        </View>
      </View>
      {!revoked && answersOthers ? <AnswersOthersRow {...answersOthers} /> : null}
    </View>
  )
}

const VerifiedBody: React.FC<{ identity: Extract<AgentIdentityShown, { kind: 'verified' }> }> = ({ identity }) => {
  const { t } = useTranslation()
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <AgentAvatar size={56} />
        <View style={styles.headText}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {identity.name ?? shortDid(identity.did)}
            </ThemedText>
            <AgentTag />
          </View>
          <ThemedText style={[styles.owner, styles.ownerVerified]} testID={testIdWithKey('AgentIdentityOwner')}>
            {t('ConnectedAgents.BelongsTo', { owner: identity.owner, ...RAW })}
          </ThemedText>
          <View style={styles.verified} accessible testID={testIdWithKey('AgentIdentityVerified')}>
            <Icon name="check" size={18} color={AGENT_COLORS.okText} accessibilityElementsHidden />
            <ThemedText style={styles.verifiedText}>{t('ConnectedAgents.VerifiedFromDelegation')}</ThemedText>
          </View>
        </View>
      </View>
      <View style={styles.notice} accessible>
        <Icon name="information-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
        <ThemedText style={styles.noticeText}>
          {t('ConnectedAgents.NotMemberPostsWith', { owner: identity.owner, ...RAW })}
        </ThemedText>
      </View>
      <View style={styles.facts}>
        {identity.handle ? <MentionFact handle={identity.handle} first /> : null}
        <IdentityFact did={identity.did} first={!identity.handle} />
        <View style={[styles.fact, styles.rule]} accessible testID={testIdWithKey('AgentIdentityVerifiedName')}>
          <Icon
            name={identity.verifiedName ? 'check-decagram-outline' : 'minus-circle-outline'}
            size={22}
            color={identity.verifiedName ? AGENT_COLORS.okText : AGENT_COLORS.muted}
            accessibilityElementsHidden
          />
          <ThemedText style={styles.factText}>
            {identity.verifiedName
              ? t('ConnectedAgents.VerifiedName', { name: verifiedNameForDisplay(identity.verifiedName), ...RAW })
              : t('ConnectedAgents.NoVerifiedName')}
          </ThemedText>
        </View>
      </View>
    </View>
  )
}

const UnverifiedBody: React.FC<{ identity: Extract<AgentIdentityShown, { kind: 'unverified' }> }> = ({ identity }) => {
  const { t } = useTranslation()
  // No mark and no robot (PLAN:861): with no proof, Keyring can't even say this is an agent.
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <View style={styles.unknownAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <ThemedText style={styles.unknownMark}>?</ThemedText>
        </View>
        <View style={styles.headText}>
          {/* The heading is the identifier, never the name it gave itself (§3.16 layer 1). */}
          <ThemedText style={styles.didHeading} accessibilityRole="header">
            {shortDid(identity.did)}
          </ThemedText>
          {identity.calledName ? (
            <ThemedText style={styles.small}>
              {t('ConnectedAgents.CallsItself', { name: identity.calledName, ...RAW })}
            </ThemedText>
          ) : null}
        </View>
      </View>
      <View style={styles.warn} accessible testID={testIdWithKey('AgentIdentityUnknown')}>
        <Icon name="alert-outline" size={22} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
        <ThemedText style={styles.warnText}>{t('ConnectedAgents.OwnerUnknown')}</ThemedText>
      </View>
      <View style={styles.facts}>
        <IdentityFact did={identity.did} first />
      </View>
    </View>
  )
}

const AgentIdentityBody: React.FC<AgentIdentityBodyProps> = ({ identity, answersOthers }) => (
  <View testID={testIdWithKey('AgentIdentity')}>
    {identity.kind === 'own' ? (
      <OwnBody identity={identity} answersOthers={answersOthers} />
    ) : identity.kind === 'verified' ? (
      <VerifiedBody identity={identity} />
    ) : (
      <UnverifiedBody identity={identity} />
    )}
  </View>
)

export default AgentIdentityBody
