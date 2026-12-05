import {
  administeredVtaDid,
  agentVersion,
  hcpServedKnown,
  subscribeHcpServed,
  testIdWithKey,
  useTheme,
  vtaAgent,
} from '@bifold/core'
import { useAgent } from '@bifold/react-hooks'
import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

/**
 * The words for the HCP answer kept for this VTA. Only the four known answers have words. Anything else (an answer for
 * another VTA, no answer, or a value this row does not know) reads "not checked yet", so the row never shows a raw
 * value. This row only reads the kept answer: it never starts a check.
 */
export function hcpWords(kept: unknown, vtaDid: string): string {
  const answer = kept && typeof kept === 'object' ? (kept as { vtaDid?: unknown; served?: unknown }) : undefined
  if (!answer || answer.vtaDid !== vtaDid) return 'not checked yet'
  switch (answer.served) {
    case 'served':
      return 'served'
    case 'notServed':
      return 'not served'
    case 'failed':
      return 'no answer'
    case 'checking':
      return 'checking'
    default:
      return 'not checked yet'
  }
}

const administered = () => administeredVtaDid(vtaAgent.getState())

/**
 * The Developer screen's "VTA" line under Diagnostics: the version of the VTA this phone administers (its
 * `/openapi.json` `info.version`, read once when the line is shown and again on "Check again"), and whether it serves
 * the HCP lane, as already kept. With no VTA it says so and reads nothing.
 */
const VtaDiagnosticsRow: React.FC = () => {
  const { SettingsTheme, TextTheme, ColorPalette } = useTheme()
  const { agent } = useAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administered)
  const kept = useSyncExternalStore(subscribeHcpServed, hcpServedKnown)
  const [version, setVersion] = useState<string>('checking')
  // Only the latest read may set the version: a late answer for an earlier read (or an earlier VTA) is dropped. The
  // agent is kept here too, so a new agent object on a render does not start another read: only a new VTA does.
  const [reads] = useState<{ latest: number; agent?: typeof agent }>(() => ({ latest: 0 }))
  reads.agent = agent

  const read = useCallback(() => {
    const current = reads.agent
    if (!current || !vtaDid) return
    const mine = ++reads.latest
    setVersion('checking')
    agentVersion(current, vtaDid)
      .then((answer) => (answer === undefined ? 'unknown' : answer))
      .catch(() => 'unknown')
      .then((shown) => {
        if (mine === reads.latest) setVersion(shown)
      })
  }, [vtaDid, reads])

  useEffect(() => {
    read()
    return () => {
      // Unmounted or a different VTA: drop any answer still on its way.
      reads.latest++
    }
  }, [read, reads])

  const styles = StyleSheet.create({
    section: {
      backgroundColor: SettingsTheme.groupBackground,
      padding: 24,
    },
    rowTitle: {
      ...TextTheme.headingFour,
      flex: 1,
      fontWeight: 'normal',
      flexWrap: 'wrap',
    },
    valueLine: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 10,
    },
    copy: {
      ...TextTheme.normal,
      fontWeight: 'bold',
      color: ColorPalette.brand.link,
    },
    rowSeparator: {
      borderBottomWidth: 1,
      borderBottomColor: ColorPalette.brand.primaryBackground,
      marginHorizontal: 24,
    },
  })

  return (
    <>
      <View style={{ backgroundColor: SettingsTheme.groupBackground }}>
        <View style={styles.rowSeparator} />
      </View>
      <View style={styles.section} testID={testIdWithKey('DeveloperVtaRow')}>
        <Text style={styles.rowTitle}>{'VTA'}</Text>
        {vtaDid ? (
          <>
            <View style={styles.valueLine}>
              <Text style={[styles.rowTitle, { flexShrink: 1 }]}>
                {'Version: '}
                <Text style={[styles.rowTitle, { fontWeight: 'bold' }]} testID={testIdWithKey('DeveloperVtaVersion')}>
                  {version}
                </Text>
              </Text>
              <Pressable
                onPress={read}
                accessibilityRole="button"
                accessibilityLabel={'Check again'}
                testID={testIdWithKey('DeveloperVtaCheckAgain')}
                hitSlop={8}
              >
                <Text style={styles.copy}>{'Check again'}</Text>
              </Pressable>
            </View>
            <View style={styles.valueLine}>
              <Text style={[styles.rowTitle, { flexShrink: 1 }]}>
                {'Memory access (HCP): '}
                <Text style={[styles.rowTitle, { fontWeight: 'bold' }]} testID={testIdWithKey('DeveloperVtaHcp')}>
                  {hcpWords(kept, vtaDid)}
                </Text>
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.valueLine}>
            <Text style={styles.rowTitle} testID={testIdWithKey('DeveloperVtaNone')}>
              {'no VTA linked'}
            </Text>
          </View>
        )}
      </View>
    </>
  )
}

export default VtaDiagnosticsRow
