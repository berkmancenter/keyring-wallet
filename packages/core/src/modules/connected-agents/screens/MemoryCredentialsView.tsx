/**
 * What a memory holds (§6, Alberto's wording of 2026-11-25, "What a memory holds"; canvas frame 46; the 7.23 brief,
 * U23-c), opened by tapping a memory in "What <name> remembers". The header title is the memory's name, set by the
 * navigator. Under it, a section "Credentials" with each credential item's line by its state, newest first, and
 * "Other things it remembers: <n>", a count only, never the items. With no credentials the section reads "No
 * credentials in this memory."
 *
 * The lines: "Credential. Valid until <date>" (§6), "Credential. Revoked: removed from memory" (§6), and ruling 7's
 * PROPOSED "Credential. Expired: removed from memory" and ruling 6's "Credential. Changed in memory since you gave it";
 * a valid item with no end date reads the PROPOSED "Credential. Valid".
 *
 * A view only, over `useMemoryCredentials(memoryId)` (the seam's result type, declared here as the brief gives it),
 * tested with fakes; the hook is the core lane's (K23-e). It draws a credential's name and state, and nothing an item
 * holds: no claim value reaches it. Nothing is drawn unless `isAgentRoomsEnabled()` (ruling 9's interim).
 *
 * @module connected-agents/screens/MemoryCredentialsView
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { AGENT_COLORS } from '../components/agentStyle'

import { RAW } from './GiveCredentialPickView'

/** A credential item's state (the seam): `changed` is ruling 6's item something other than Keyring rewrote. */
export type MemoryCredentialState = 'valid' | 'revoked' | 'expired' | 'changed'

/** One item of `useMemoryCredentials(memoryId).items`, newest first. `validUntil` is ISO 8601. */
export type MemoryCredentialItem = {
  credentialId: string
  name: string
  state: MemoryCredentialState
  validUntil?: string
}

/** `useMemoryCredentials(memoryId)` (the 7.23 brief, "The seam"). */
export type MemoryCredentials = { items: MemoryCredentialItem[]; otherCount?: number }

export type MemoryCredentialsViewProps = Omit<MemoryCredentials, 'items'> & {
  /**
   * The items; `undefined` while they are read (once, when the view opens), so nothing says "No credentials in this
   * memory." before the memory has been read. The seam's type has no such state: K23-e is asked to answer one.
   */
  items: MemoryCredentialItem[] | undefined
  /** A date as this phone shows it (the details' `formatAgentDate`). */
  formatDate: (iso: string) => string
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 28 },
  section: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: AGENT_COLORS.muted,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingVertical: 14 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  rowText: { flex: 1, gap: 2 },
  name: { fontFamily: 'SourceSans3-Regular', fontSize: 18, color: AGENT_COLORS.text },
  gone: { color: AGENT_COLORS.muted },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 21, color: AGENT_COLORS.muted },
  valid: { color: AGENT_COLORS.okText },
  changed: { color: AGENT_COLORS.warnText },
  none: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  other: { fontFamily: 'SourceSans3-Regular', fontSize: 18, color: AGENT_COLORS.muted },
})

/** The words of an item's state line, as a key and its values. */
export function credentialLine(
  item: MemoryCredentialItem,
  formatDate: (iso: string) => string
): [string, ({ date: string } & typeof RAW)?] {
  switch (item.state) {
    case 'revoked':
      return ['ConnectedAgents.CredentialRevokedRemoved']
    case 'expired':
      return ['ConnectedAgents.CredentialExpiredRemoved']
    case 'changed':
      return ['ConnectedAgents.CredentialChanged']
    case 'valid':
      return item.validUntil
        ? ['ConnectedAgents.CredentialValidUntil', { date: formatDate(item.validUntil), ...RAW }]
        : ['ConnectedAgents.CredentialValid']
  }
}

const MemoryCredentialsView: React.FC<MemoryCredentialsViewProps> = ({ items, otherCount, formatDate }) => {
  const { t } = useTranslation()
  if (!isAgentRoomsEnabled()) return null
  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('MemoryCredentials')}>
      <ThemedText style={styles.section} accessibilityRole="header">
        {t('ConnectedAgents.MemoryCredentials')}
      </ThemedText>
      {items === undefined ? (
        <ActivityIndicator style={{ alignSelf: 'flex-start' }} testID={testIdWithKey('MemoryCredentialsReading')} />
      ) : items.length === 0 ? (
        <ThemedText style={styles.none} testID={testIdWithKey('MemoryCredentialsNone')}>
          {t('ConnectedAgents.NoCredentialsInMemory')}
        </ThemedText>
      ) : (
        <View style={styles.card}>
          {items.map((item, i) => {
            const [key, values] = credentialLine(item, formatDate)
            const line = values ? t(key, values) : t(key)
            const gone = item.state === 'revoked' || item.state === 'expired'
            return (
              <View
                key={item.credentialId}
                style={[styles.row, i === 0 ? null : styles.rule]}
                accessible
                accessibilityLabel={`${item.name}. ${line}`}
                testID={testIdWithKey('MemoryCredentialRow')}
              >
                <Icon
                  name="card-account-details-outline"
                  size={26}
                  color={gone ? AGENT_COLORS.disabled : AGENT_COLORS.primary}
                  accessibilityElementsHidden
                />
                <View style={styles.rowText}>
                  <ThemedText style={[styles.name, gone ? styles.gone : null]}>{item.name}</ThemedText>
                  <ThemedText
                    style={[
                      styles.line,
                      item.state === 'valid' ? styles.valid : item.state === 'changed' ? styles.changed : null,
                    ]}
                  >
                    {line}
                  </ThemedText>
                </View>
              </View>
            )
          })}
        </View>
      )}
      {otherCount === undefined ? null : (
        <ThemedText style={styles.other} testID={testIdWithKey('MemoryCredentialsOther')}>
          {t('ConnectedAgents.OtherThingsItRemembers', { count: otherCount })}
        </ThemedText>
      )}
    </ScrollView>
  )
}

export default MemoryCredentialsView
