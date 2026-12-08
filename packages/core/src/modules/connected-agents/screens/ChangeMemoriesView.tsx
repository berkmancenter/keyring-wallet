import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import AgentActionNotice, { AgentActionLine } from '../components/AgentActionNotice'
import MemoryPicker, { CreateMemoryResult, PickerMemory } from '../components/MemoryPicker'
import OwnerCheckLine, {
  type OwnerAnswer,
  type OwnerCheckFailure,
  ownerCheckFailureOf,
} from '../components/OwnerCheckLine'

/**
 * A widen or narrow, as the logic answers it; the view re-reads the agent's memories after either. A failure always
 * carries the line the logic's `agentActionLine('addMemory' | 'removeMemory', code)` gives it (ac's #1122 obligation
 * 1), and the view draws that line; a call that throws is drawn as ActionNotConfirmed.
 */
export type MemoryChangeResult = { ok: true } | { ok: false; code: string; line: AgentActionLine }

export interface ChangeMemoriesViewProps {
  agentName: string
  /** Every memory the owner has, as the picker shows them. */
  memories: PickerMemory[]
  /** They are still being listed and none is known yet (`MemoryPicker`). */
  loading?: boolean
  /** They could not be listed and none is known (`MemoryPicker`). */
  failed?: boolean
  onTryAgain?: () => void
  /** The memories the agent can use now (ids). */
  current: string[]
  onCreateMemory: (name: string) => Promise<CreateMemoryResult>
  /** The phone's face or fingerprint check; true only when it passed. Widening asks it first (D34). */
  confirm: () => Promise<OwnerAnswer>
  onWiden: (memoryId: string) => Promise<MemoryChangeResult>
  onNarrow: (memoryId: string) => Promise<MemoryChangeResult>
}

type Ask = { kind: 'widen' | 'narrow'; memory: PickerMemory }

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 10, paddingBottom: 24 },
  section: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#E7E7E9',
  },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 21, lineHeight: 27, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  helper: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
})

/**
 * "Change memories" (§6; §3.15 step 4, D34; canvas frames K20 and K20b), in its P0 no-room form: the same picker as
 * the connect step, showing what the agent can use now. Ticking a memory asks first: "Let "<name>" use "<memory>"?",
 * "It will be able to read and change it.", and "Allow" takes the phone's face or fingerprint check. Unticking asks
 * once: "Stop "<name>" using "<memory>"?", with "Stop using" and "Keep". Nothing changes until the person answers, and
 * one change is made at a time. The room sentence ("This also applies in <rooms>.") is the P1 form.
 */
const ChangeMemoriesView: React.FC<ChangeMemoriesViewProps> = ({
  agentName,
  memories,
  loading = false,
  failed = false,
  onTryAgain,
  current,
  onCreateMemory,
  confirm,
  onWiden,
  onNarrow,
}) => {
  const { t } = useTranslation()
  const [ask, setAsk] = useState<Ask | undefined>()
  // What the VTA has confirmed on this screen since `current` was read: a change's own answer (the act reads the
  // entry back before it answers), so the tick follows at once and does not wait for the screen's re-read. A newer
  // `current` is a newer read of the same thing and replaces these notes.
  const [confirmed, setConfirmed] = useState<{ on: string[]; off: string[] }>({ on: [], off: [] })
  const currentKey = current.join('\n')
  useEffect(() => setConfirmed({ on: [], off: [] }), [currentKey])
  const ticked = useMemo(
    () => [
      ...current.filter((id) => !confirmed.off.includes(id)),
      ...confirmed.on.filter((id) => !current.includes(id)),
    ],
    [current, confirmed]
  )
  const [working, setWorking] = useState(false)
  // The line the last change left. It spends the change: the sheet then offers only its closing button, and choosing
  // the memory again opens a new sheet, a new action, not a retry inside this one.
  const [line, setLine] = useState<AgentActionLine | undefined>()
  // The phone's check did not confirm a widening: its line, under the button, until the next press or the sheet's
  // end. A cancel leaves none.
  const [check, setCheck] = useState<OwnerCheckFailure>()
  // Memories made here, until the next listing carries them: the picker ticks a new one at once, before any re-read.
  const made = useRef<PickerMemory[]>([])
  const known = () => [...memories, ...made.current.filter((m) => !memories.some((n) => n.id === m.id))]

  const toggle = (id: string) => {
    if (working || ask) return
    const memory = known().find((m) => m.id === id)
    if (!memory) return
    setLine(undefined)
    setAsk({ kind: ticked.includes(id) ? 'narrow' : 'widen', memory })
  }

  // A memory made here is not the agent's yet: it is ticked, so widening it asks as any other would.
  const create = async (name: string): Promise<CreateMemoryResult> => {
    const result = await onCreateMemory(name)
    if (result.ok) made.current = [...made.current, result.memory]
    return result
  }

  const answer = async (yes: boolean) => {
    if (!ask || working) return
    if (!yes) {
      setLine(undefined)
      setCheck(undefined)
      setAsk(undefined)
      return
    }
    if (line) return
    setWorking(true)
    try {
      // Only widening takes the face or fingerprint check (D34): it gives the agent more. Narrowing only takes access
      // away, so one confirmation is enough, by design; do not make the two match.
      if (ask.kind === 'widen') {
        setCheck(undefined)
        let passed = false
        try {
          const owner = await confirm()
          passed = owner === true
          setCheck(ownerCheckFailureOf(owner))
        } catch {
          // A confirmation that throws is not a cancel: it is shown.
          passed = false
          setCheck('checkError')
        }
        if (!passed) return
      }
      const result = await (ask.kind === 'widen' ? onWiden(ask.memory.id) : onNarrow(ask.memory.id))
      // The memories the VTA reads back are as asked: the tick changes now, also when the permission written with the
      // change is not as asked (`capabilitiesNotApplied`: the record then takes what the VTA lists, so the tick follows
      // the VTA). On any other answer it stays as it was.
      const memoriesAsAsked = result.ok || result.code === 'capabilitiesNotApplied'
      if (memoriesAsAsked) {
        const changed = ask.memory.id
        const widened = ask.kind === 'widen'
        setConfirmed((noted) => ({
          on: widened ? [...noted.on.filter((id) => id !== changed), changed] : noted.on.filter((id) => id !== changed),
          off: widened
            ? noted.off.filter((id) => id !== changed)
            : [...noted.off.filter((id) => id !== changed), changed],
        }))
      }
      if (result.ok) setAsk(undefined)
      else setLine(result.line)
    } catch {
      // A throw is no answer: true whatever happened, the VTA did not confirm the change.
      setLine({ key: 'ActionNotConfirmed' })
    } finally {
      setWorking(false)
    }
  }

  const name = agentName
  const memory = ask?.memory.name ?? ''
  // The agent's own memory is never in the picker (`pickerMemories` leaves agents' own contexts out): it is always the
  // agent's, so nothing here can take it away. The line says so, and when the owner has no other memory, a second line
  // says that too, so the picker's lone "New memory" does not read as an empty or broken list.
  const noOthers = !loading && !failed && known().length === 0
  return (
    <View style={styles.screen} testID={testIdWithKey('ChangeMemories')}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.section}>{t('ConnectedAgents.MemoryItCanUse')}</ThemedText>
        <ThemedText style={styles.helper}>{t('ConnectedAgents.ChangeMemoriesOwn', { name, ...RAW })}</ThemedText>
        {noOthers ? <ThemedText style={styles.helper}>{t('ConnectedAgents.ChangeMemoriesNoneYet')}</ThemedText> : null}
        <MemoryPicker
          memories={known()}
          loading={loading}
          failed={failed}
          onTryAgain={onTryAgain}
          selected={ticked}
          onToggle={toggle}
          onCreate={create}
        />
      </ScrollView>
      {ask ? (
        <View style={styles.sheet} testID={testIdWithKey('ChangeMemoriesSheet')} accessibilityViewIsModal>
          <ThemedText style={styles.title} accessibilityRole="header">
            {ask.kind === 'widen'
              ? t('ConnectedAgents.WidenTitle', { name, memory, ...RAW })
              : t('ConnectedAgents.NarrowTitle', { name, memory, ...RAW })}
          </ThemedText>
          <ThemedText style={styles.line}>
            {ask.kind === 'widen'
              ? t('ConnectedAgents.WidenBody')
              : t('ConnectedAgents.NarrowBody', { memory, ...RAW })}
          </ThemedText>
          {line ? <AgentActionNotice line={line} testID={testIdWithKey('ChangeMemoriesLine')} /> : null}
          {line ? null : (
            <Button
              title={ask.kind === 'widen' ? t('ConnectedAgents.Allow') : t('ConnectedAgents.StopUsing')}
              buttonType={ask.kind === 'widen' ? ButtonType.Primary : ButtonType.Critical}
              onPress={() => answer(true)}
              disabled={working}
              testID={testIdWithKey('ChangeMemoriesYes')}
              accessibilityLabel={ask.kind === 'widen' ? t('ConnectedAgents.Allow') : t('ConnectedAgents.StopUsing')}
            />
          )}
          <OwnerCheckLine failure={check} testID={testIdWithKey('ChangeMemoriesCheckLine')} />
          <Button
            title={ask.kind === 'widen' ? t('Global.NotNow') : t('ConnectedAgents.Keep')}
            buttonType={ButtonType.Secondary}
            onPress={() => answer(false)}
            disabled={working}
            testID={testIdWithKey('ChangeMemoriesNo')}
            accessibilityLabel={ask.kind === 'widen' ? t('Global.NotNow') : t('ConnectedAgents.Keep')}
          />
        </View>
      ) : null}
    </View>
  )
}

export default ChangeMemoriesView
