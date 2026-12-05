/**
 * A Developer-only preview of the linked agent views (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md
 * section 4.2), drawn from made-up example records (`linked/examples.ts`), so the owner can see them on a phone before
 * any real link exists. A banner at the top says the data is an example. Nothing here reads a store, writes a link or
 * revokes anything: each example's Revoke answers what the example says.
 *
 * Reached only from Developer options (the app's Developer screen), in the Settings stack.
 *
 * @module screens/agents/LinkedAgentsPreviewScreen
 */
import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../components/texts/ThemedText'
import { AgentAvatar } from '../../modules/connected-agents/components/AgentMark'
import { AGENT_COLORS } from '../../modules/connected-agents/components/agentStyle'
import { linkedExamples, type LinkedExample } from '../../modules/connected-agents/linked/examples'
import { aiAgentRows, linkedStatus } from '../../modules/connected-agents/linked/rows'
import LinkedAgentDetailsView from '../../modules/connected-agents/linked/screens/LinkedAgentDetailsView'
import LinkedAgentRow from '../../modules/connected-agents/linked/screens/LinkedAgentRow'
import LinkedRevokeSheet from '../../modules/connected-agents/linked/screens/LinkedRevokeSheet'
import { formatTime as formatAppTime } from '../../utils/helpers'
import { testIdWithKey } from '../../utils/testable'

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 14, gap: 10, paddingBottom: 24 },
  banner: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    backgroundColor: '#FFF4DC',
    borderWidth: 1.5,
    borderColor: '#F2C66D',
    borderRadius: 12,
    padding: 12,
    margin: 14,
    marginBottom: 0,
  },
  bannerWords: { flex: 1, gap: 2 },
  bannerTitle: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.warnText },
  bannerBody: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.warnText },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: AGENT_COLORS.edge,
    padding: 14,
    gap: 6,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  note: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  close: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  closeText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
})

/** "Example data, for preview only", on the screen and on each sheet it opens. */
export const ExampleBanner: React.FC = () => {
  const { t } = useTranslation()
  const title = t('LinkedAgents.PreviewBanner')
  const body = t('LinkedAgents.PreviewBannerBody')
  return (
    <View
      style={styles.banner}
      accessible
      accessibilityLabel={`${title} ${body}`}
      testID={testIdWithKey('LinkedPreviewBanner')}
    >
      <Icon name="flask-outline" size={22} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
      <View style={styles.bannerWords}>
        <ThemedText style={styles.bannerTitle}>{title}</ThemedText>
        <ThemedText style={styles.bannerBody}>{body}</ThemedText>
      </View>
    </View>
  )
}

/** A record with no link: drawn here as a plain card; the real list draws it as its own row, as today. */
const UnlinkedCard: React.FC<{ name: string }> = ({ name }) => {
  const { t } = useTranslation()
  return (
    <View style={styles.card} testID={testIdWithKey('LinkedPreviewUnlinked')}>
      <View style={styles.top}>
        <AgentAvatar />
        <ThemedText style={styles.name}>{name}</ThemedText>
      </View>
      <ThemedText style={styles.note}>{t('LinkedAgents.PreviewNotLinked')}</ThemedText>
    </View>
  )
}

type Open = { kind: 'details' | 'revoke'; example: LinkedExample } | undefined

const formatTime = (iso: string) => formatAppTime(new Date(iso), { includeHour: true, trim: true })

/** The preview: the example list as the AI agents list would draw it, and each example's details and Revoke sheet. */
const LinkedAgentsPreviewScreen: React.FC = () => {
  const { t } = useTranslation()
  const [now] = useState(() => new Date())
  const examples = useMemo(() => linkedExamples(now), [now])
  const rows = useMemo(
    () =>
      aiAgentRows(
        [...examples.linked.map((e) => e.record), examples.unlinkedRecord],
        [...examples.linked.map((e) => e.connection), examples.unlinkedConnection],
        true,
        now.getTime()
      ),
    [examples, now]
  )
  const [open, setOpen] = useState<Open>()
  const close = () => setOpen(undefined)
  const statusOf = (e: LinkedExample) => linkedStatus(e.record, e.connection, now, e.lastTry)
  const exampleOf = (id: string) => examples.linked.find((e) => e.record.id === id)

  return (
    <View style={styles.screen} testID={testIdWithKey('LinkedPreview')}>
      <ExampleBanner />
      <ScrollView contentContainerStyle={styles.body}>
        {rows.map((row) => {
          if (row.kind === 'base') return <UnlinkedCard key={row.record.id} name={row.record.name} />
          if (row.kind === 'hcp') return <UnlinkedCard key={row.connection.id} name={row.connection.name} />
          const example = exampleOf(row.record.id)
          if (!example) return null
          return (
            <LinkedAgentRow
              key={row.record.id}
              name={row.record.name}
              status={statusOf(example)}
              onOpen={() => setOpen({ kind: 'details', example })}
              onRevoke={() => setOpen({ kind: 'revoke', example })}
              onTryAgain={() => setOpen({ kind: 'revoke', example })}
            />
          )
        })}
      </ScrollView>
      <Modal visible={open !== undefined} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
        {open ? (
          <View style={styles.screen}>
            <ExampleBanner />
            {open.kind === 'details' ? (
              <>
                <TouchableOpacity
                  style={styles.close}
                  onPress={close}
                  accessibilityRole="button"
                  accessibilityLabel={t('Global.Close')}
                  testID={testIdWithKey('LinkedPreviewClose')}
                >
                  <ThemedText style={styles.closeText}>{t('Global.Close')}</ThemedText>
                </TouchableOpacity>
                <LinkedAgentDetailsView
                  record={open.example.record}
                  connection={open.example.connection}
                  status={statusOf(open.example)}
                  memories={open.example.memories}
                  categories={open.example.categories}
                  now={now}
                  formatTime={formatTime}
                  onRevoke={() => setOpen({ kind: 'revoke', example: open.example })}
                  onTryAgain={() => setOpen({ kind: 'revoke', example: open.example })}
                />
              </>
            ) : (
              <LinkedRevokeSheet
                name={open.example.record.name}
                onRevoke={async () => open.example.revokeAnswer}
                onKeep={close}
                onDone={close}
              />
            )}
          </View>
        ) : null}
      </Modal>
    </View>
  )
}

export default LinkedAgentsPreviewScreen
