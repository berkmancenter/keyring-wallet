/**
 * Who someone is in a room, opened from their name: the name when one is known, where it comes from, the identity
 * they act as here with Copy, and for the member themselves, their profile. The raw identifier lives only here,
 * never as a label: the room's words for a person are a name, "You", or "Member …saddle".
 *
 * The member's own name is their Keyring profile's, shown on this phone only: the sheet says that the room's
 * members see the identity, not the name. Another member can be given a name of the member's own ("Name them"), kept
 * on this phone and always shown as theirs; a name can be given or changed here, not left blank.
 *
 * Where another member is shown by the name they gave themselves in this room and their directory card holds a
 * different one, the sheet says the card's name too ("On their community card: …"): a room name is only their claim,
 * and could be another member's name.
 *
 * With agent connect's rooms tier on (`isAgentRoomsEnabled()`, step 7.14, §3.16), the sheet asks
 * `useAgentIdentity(roomId, did)` who the author is, and for an agent draws `AgentIdentityBody` in place of the
 * person's; until the hook settles (`'loading'`) it draws neither body. The hook is called inside the sheet, so its callers don't change; it is mounted only with the switch on,
 * so with it off the sheet is today's for every DID. For the owner's own agent (not revoked), "Answers other people"
 * is `useAnswersOthers(agentId)`, as in the agent's details; its confirmation replaces the agent's body inside this
 * sheet rather than opening a second modal above it.
 *
 * @module rooms/components/RoomIdentitySheet
 */
import Clipboard from '@react-native-clipboard/clipboard'
import React, { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import SafeAreaModal from '../../../components/modals/SafeAreaModal'
import { KeyboardSpace } from '../../../components/views/KeyboardPaddedView'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { initialsOf } from '../../../utils/initials'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import type { AnswersOthersRowProps, AnswersOthersSetResult } from '../../connected-agents/components/AnswersOthersRow'
import { useAnswersOthers } from '../../connected-agents/ConnectedAgentsProvider'
import { isAgentIdentitySettled, useAgentIdentity } from '../../connected-agents/rooms/hooks'
import AgentIdentityBody, {
  type AgentIdentityShown,
  isAgentIdentity,
} from '../../connected-agents/screens/AgentIdentityBody'
import AnswersOthersConfirmSheet from '../../connected-agents/screens/AnswersOthersConfirmSheet'
import { communityLabelOf } from '../../trust-tasks/screens/communityName'
import type { Identity } from '../types'
import { PETNAME_MAX } from '../petnames'
import type { MyName } from '../useMyName'
import { usePetname } from '../usePetname'

import { useDirectoryName, useRoomName } from './memberWords'
import { RoomNameSection } from './RoomNameSection'
import type { RoomNameWrite } from '../useRoomNameWrite'
import { sameNameKey } from '../publicCardName'
import { memberText } from './roomWords'

/** Up to two letters for a name's circle; "?" when there is no name. */
export { initialsOf }

export interface RoomIdentitySheetProps {
  /** Whose sheet; none closes it. */
  identity?: Identity
  /** The room's community: another member's name of the member's own is kept for it. None offers no naming. */
  communityDid?: string
  /** Whether it is the member's own identity in this room. */
  mine: boolean
  me: MyName
  onClose: () => void
  /** Opens the member's profile to see or edit it, or to add a name when it has none. */
  onOpenProfile: (profileId?: string) => void
  /**
   * Opens another member's card in the community's directory, for one who shows their identity to members; `standIn`
   * is what the room calls them. Without it, the sheet offers no card.
   */
  onViewCard?: (did: string, standIn: string) => void
  /**
   * The room, for `useAgentIdentity` (step 7.14). Without it an own agent is still found from Keyring's records, but no
   * delegation is read, so another party's agent is never `verified`.
   */
  roomId?: string
  /** Whether the identity was opened as an agent's (a post by an agent, or the members' Agents section). */
  byAgent?: boolean
  /** The name the agent goes by there, a claim: shown only as "calls itself" when nothing verifies it. */
  calledName?: string
  /**
   * In the member's own sheet: their name in this room, and sending a new one (`useRoomNameWrite`). Absent where the
   * room takes no names, or names are switched off: then nothing about it is drawn.
   */
  roomName?: RoomNameWrite
}

export const RoomIdentitySheet: React.FC<RoomIdentitySheetProps> = ({
  identity,
  communityDid,
  mine,
  me,
  onClose,
  onOpenProfile,
  onViewCard,
  roomId,
  byAgent,
  calledName,
  roomName,
}) => (
  <SafeAreaModal visible={!!identity} transparent animationType="slide" onRequestClose={onClose}>
    {identity ? (
      // The gate is the sheet's own, not only the hook's: with the switch off nothing of step 7.14 is mounted or asked.
      isAgentRoomsEnabled() && !mine ? (
        <AgentOrPersonBody
          identity={identity}
          communityDid={communityDid}
          mine={mine}
          me={me}
          onClose={onClose}
          onOpenProfile={onOpenProfile}
          onViewCard={onViewCard}
          roomId={roomId}
          byAgent={byAgent}
          calledName={calledName}
        />
      ) : (
        <SheetBody
          identity={identity}
          communityDid={communityDid}
          mine={mine}
          me={me}
          onClose={onClose}
          onOpenProfile={onOpenProfile}
          onViewCard={onViewCard}
          roomName={roomName}
        />
      )
    ) : null}
  </SafeAreaModal>
)

type BodyProps = Omit<RoomIdentitySheetProps, 'identity'> & { identity: Identity }

/**
 * Who the author is (step 7.14): the agent's body for anything but `'none'`, else today's person body. Until the hook
 * settles (`'loading'`, backlog 5 IDN-L) it draws neither: only the sheet's frame, so a person is never drawn for a
 * moment before the agent.
 */
const AgentOrPersonBody: React.FC<BodyProps> = ({ roomId, byAgent, calledName, ...person }) => {
  const found = useAgentIdentity(roomId ?? '', person.identity.did, { byAgent, calledName })
  if (!isAgentIdentitySettled(found)) return <LoadingSheetBody onClose={person.onClose} />
  return isAgentIdentity(found) ? (
    <AgentSheetBody identity={found} onClose={person.onClose} />
  ) : (
    <SheetBody {...person} />
  )
}

/**
 * The sheet's frame while `useAgentIdentity` has not settled: neither the person's body nor the agent's, only a
 * spinner and Close, so a read that is slow can still be closed.
 */
const LoadingSheetBody: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    sheet: {
      backgroundColor: ColorPalette.brand.primaryBackground,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 20,
      gap: 14,
    },
  })
  return (
    <View style={{ flex: 1 }}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('Global.Close') as string}
        testID={testIdWithKey('RoomIdentityBackdrop')}
      />
      <SafeAreaView edges={['bottom']} style={styles.sheet} testID={testIdWithKey('RoomIdentityLoading')}>
        <ActivityIndicator color={ColorPalette.brand.primary} />
        <Button
          title={t('Global.Close')}
          buttonType={ButtonType.Secondary}
          onPress={onClose}
          testID={testIdWithKey('RoomIdentityClose')}
        />
      </SafeAreaView>
    </View>
  )
}

/** The agent's body in the sheet's frame, with Close. */
const AgentSheetBody: React.FC<{ identity: AgentIdentityShown; onClose: () => void }> = ({ identity, onClose }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    sheet: {
      backgroundColor: ColorPalette.brand.primaryBackground,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 20,
      gap: 14,
    },
  })
  const close = (
    <Button
      title={t('Global.Close')}
      buttonType={ButtonType.Secondary}
      onPress={onClose}
      testID={testIdWithKey('RoomIdentityClose')}
    />
  )
  return (
    <View style={{ flex: 1 }}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('Global.Close') as string}
        testID={testIdWithKey('RoomIdentityBackdrop')}
      />
      <SafeAreaView edges={['bottom']} style={styles.sheet} testID={testIdWithKey('RoomIdentitySheet')}>
        {/* The setting only for an own agent that is not revoked: the revoked one is fb's markOwnAgents repair. */}
        {identity.kind === 'own' && !identity.revoked ? (
          <OwnAgentAnswers agentId={identity.agentId} name={identity.name}>
            {(answersOthers) => (
              <>
                <AgentIdentityBody identity={identity} answersOthers={answersOthers} />
                {close}
              </>
            )}
          </OwnAgentAnswers>
        ) : (
          <>
            <AgentIdentityBody identity={identity} />
            {close}
          </>
        )}
      </SafeAreaView>
    </View>
  )
}

/**
 * "Answers other people" for an own agent, as the agent's details give it (T3): turning it on asks first
 * (`AnswersOthersConfirmSheet`, whose "Turn on" alone calls `set(true)`), turning it off calls `set(false)` at once, and
 * a `set` that throws is `'notSaved'`. `notSaved` holds until the next change, which clears it as its `set` starts. The
 * confirmation is drawn in this sheet in place of the body, so no second modal opens above the sheet.
 */
const OwnAgentAnswers: React.FC<{
  agentId: string
  name: string
  children: (answersOthers: AnswersOthersRowProps) => React.ReactNode
}> = ({ agentId, name, children }) => {
  const { value, offered, pending, set } = useAnswersOthers(agentId)
  const [notSaved, setNotSaved] = useState(false)
  const [asking, setAsking] = useState(false)
  // Only the latest change may say it wasn't saved: an earlier one that fails after a later one saved says nothing.
  const latest = useRef(0)
  const change = useCallback(
    async (on: boolean): Promise<AnswersOthersSetResult> => {
      const mine = ++latest.current
      setNotSaved(false)
      let result: AnswersOthersSetResult
      try {
        result = await set(on)
      } catch {
        result = 'notSaved'
      }
      if (result === 'notSaved' && mine === latest.current) setNotSaved(true)
      return result
    },
    [set]
  )
  const turnOn = useCallback(async () => {
    const result = await change(true)
    setAsking(false)
    return result
  }, [change])
  const keepOff = useCallback(() => setAsking(false), [])
  if (asking) return <AnswersOthersConfirmSheet name={name} onTurnOn={turnOn} onKeepOff={keepOff} />
  return (
    <>
      {children({
        name,
        value,
        offered,
        pending,
        notSaved,
        onTurnOn: () => setAsking(true),
        onTurnOff: () => void change(false),
      })}
    </>
  )
}

const SheetBody: React.FC<Omit<RoomIdentitySheetProps, 'identity'> & { identity: Identity }> = ({
  identity,
  communityDid,
  mine,
  me,
  onClose,
  onOpenProfile,
  onViewCard,
  roomName,
}) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const [copied, setCopied] = useState(false)
  // Another member's name of the member's own: given or changed here, never left blank.
  const naming = !mine && !!communityDid
  const petname = usePetname(naming ? communityDid : undefined, naming ? identity.did : undefined)
  const theirOwn = useDirectoryName(mine ? undefined : identity.did)
  // The name they gave themselves in this room: after the member's own name for them, before their directory card.
  const inRoom = useRoomName(mine ? undefined : identity.did)
  // The member's own name in this room, as the room's records say: whether others see a name beside their ID.
  const ownInRoom = useRoomName(mine ? identity.did : undefined)
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const name = mine ? me.name : (petname.name ?? inRoom ?? theirOwn ?? identity.identityWords)
  const title = mine
    ? (me.name ?? (t('Rooms.You') as string))
    : (petname.name ?? inRoom ?? theirOwn ?? memberText(t, identity))
  const source = mine
    ? me.name
      ? t('Rooms.NameFromProfile')
      : t('Rooms.NameNotSet')
    : petname.name
      ? t('Rooms.PetnameSource')
      : inRoom
        ? t('Rooms.RoomNameSource')
        : theirOwn
          ? t('Rooms.NameTheirOwn', {
              community: communityDid ? communityLabelOf(communityDid, t) : '',
              interpolation: { escapeValue: false },
            })
          : identity.identityWords
            ? t('Rooms.NameFromCommunity')
            : t('Rooms.NameNotKnown')
  // Shown by their room name, and their card says another: the card's name is said too.
  const cardDiffers = !mine && !petname.name && !!inRoom && !!theirOwn && sameNameKey(inRoom) !== sameNameKey(theirOwn)
  const canSave = !!draft?.trim() && !saving
  const save = async () => {
    if (!draft?.trim()) return
    setSaving(true)
    setSaveFailed(false)
    try {
      await petname.set(draft)
      setDraft(undefined)
    } catch {
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }
  const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    sheet: {
      backgroundColor: ColorPalette.brand.primaryBackground,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 20,
      gap: 14,
    },
    head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    circle: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: name ? ColorPalette.brand.primary : 'transparent',
      borderWidth: name ? 0 : 1.5,
      borderStyle: 'dashed',
      borderColor: ColorPalette.grayscale.mediumGrey,
    },
    initials: { color: name ? ColorPalette.grayscale.white : ColorPalette.grayscale.mediumGrey, fontSize: 20 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    idBox: { gap: 4, padding: 12, borderRadius: 10, backgroundColor: ColorPalette.brand.secondaryBackground },
    id: {
      ...TextTheme.normal,
      fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
      fontSize: 13,
    },
    copy: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' },
    input: {
      ...TextTheme.normal,
      borderWidth: 1,
      borderRadius: 8,
      borderColor: ColorPalette.grayscale.lightGrey,
      backgroundColor: ColorPalette.brand.secondaryBackground,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    error: { color: ColorPalette.semantic.error },
  })
  return (
    <KeyboardSpace style={{ flex: 1 }}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('Global.Close') as string}
        testID={testIdWithKey('RoomIdentityBackdrop')}
      />
      <SafeAreaView edges={['bottom']} style={styles.sheet} testID={testIdWithKey('RoomIdentitySheet')}>
        <View style={styles.head}>
          <View style={styles.circle}>
            <ThemedText variant="bold" style={styles.initials}>
              {initialsOf(name)}
            </ThemedText>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <ThemedText variant="headingFour" accessibilityRole="header" testID={testIdWithKey('RoomIdentityName')}>
              {title}
            </ThemedText>
            {!mine && (petname.name || inRoom || theirOwn) ? (
              <ThemedText style={styles.muted} testID={testIdWithKey('RoomIdentityStandIn')}>
                {memberText(t, identity)}
              </ThemedText>
            ) : null}
            <ThemedText style={styles.muted} testID={testIdWithKey('RoomIdentitySource')}>
              {source}
            </ThemedText>
            {cardDiffers ? (
              <ThemedText style={styles.muted} testID={testIdWithKey('RoomIdentityCardName')}>
                {t('Rooms.RoomNameOnCard', { name: theirOwn, interpolation: { escapeValue: false } })}
              </ThemedText>
            ) : null}
            {/* Their card is reachable only where they show their identity to members; most members don't. */}
            {!mine && communityDid && !theirOwn ? (
              <ThemedText variant="caption" style={styles.muted} testID={testIdWithKey('RoomIdentityNoCard')}>
                {t('Directory.NoCardToShow', {
                  member: title,
                  community: communityLabelOf(communityDid, t),
                  interpolation: { escapeValue: false },
                })}
              </ThemedText>
            ) : null}
          </View>
        </View>
        <View style={styles.idBox}>
          <ThemedText variant="caption" style={styles.muted}>
            {t('Rooms.InThisRoomAs')}
          </ThemedText>
          <ThemedText style={styles.id} selectable testID={testIdWithKey('RoomIdentityDid')}>
            {identity.did}
          </ThemedText>
          <Pressable
            style={styles.copy}
            onPress={() => {
              Clipboard.setString(identity.did)
              setCopied(true)
            }}
            accessibilityRole="button"
            testID={testIdWithKey('RoomIdentityCopy')}
          >
            <Icon name={copied ? 'check' : 'content-copy'} size={18} color={ColorPalette.brand.primary} />
            <ThemedText variant="bold" style={{ color: ColorPalette.brand.primary }}>
              {copied ? t('Rooms.IdCopied') : t('Rooms.CopyId')}
            </ThemedText>
          </Pressable>
          {mine ? (
            <ThemedText variant="caption" style={styles.muted} testID={testIdWithKey('RoomIdentityOthersSee')}>
              {t(ownInRoom ? 'Rooms.OthersSeeIdAndName' : 'Rooms.OthersSeeId')}
            </ThemedText>
          ) : null}
        </View>
        {!mine && theirOwn && onViewCard ? (
          <Button
            title={t('Directory.ViewCard')}
            buttonType={ButtonType.Secondary}
            onPress={() => onViewCard(identity.did, memberText(t, identity))}
            testID={testIdWithKey('RoomIdentityViewCard')}
          />
        ) : null}
        {naming && petname.loaded ? (
          draft === undefined ? (
            <Button
              title={petname.name ? t('Rooms.Rename') : t('Rooms.NameThem')}
              buttonType={ButtonType.Secondary}
              onPress={() => setDraft(petname.name ?? '')}
              testID={testIdWithKey(petname.name ? 'RoomIdentityRename' : 'RoomIdentityNameThem')}
            />
          ) : (
            <View style={{ gap: 10 }}>
              <TextInput
                style={styles.input}
                value={draft}
                onChangeText={setDraft}
                maxLength={PETNAME_MAX}
                autoFocus
                placeholder={t('Rooms.PetnamePlaceholder') as string}
                placeholderTextColor={ColorPalette.grayscale.mediumGrey}
                accessibilityLabel={t('Rooms.NameThem') as string}
                returnKeyType="done"
                onSubmitEditing={canSave ? save : undefined}
                testID={testIdWithKey('RoomIdentityNameInput')}
              />
              {saveFailed ? (
                <ThemedText style={styles.error} accessibilityLiveRegion="polite">
                  {t('Rooms.PetnameSaveFailed')}
                </ThemedText>
              ) : null}
              <Button
                title={t('Global.Save')}
                buttonType={ButtonType.Primary}
                onPress={save}
                disabled={!canSave}
                testID={testIdWithKey('RoomIdentityNameSave')}
              />
              <Button
                title={t('Global.Cancel')}
                buttonType={ButtonType.Secondary}
                onPress={() => setDraft(undefined)}
                testID={testIdWithKey('RoomIdentityNameCancel')}
              />
            </View>
          )
        ) : null}
        {mine && roomName ? <RoomNameSection write={roomName} profileName={me.name} /> : null}
        {mine ? (
          <Button
            title={me.name ? t('Rooms.OpenProfile') : t('Rooms.AddYourName')}
            buttonType={ButtonType.Primary}
            onPress={() => {
              onClose()
              onOpenProfile(me.profileId)
            }}
            testID={testIdWithKey(me.name ? 'RoomIdentityOpenProfile' : 'RoomIdentityAddName')}
          />
        ) : null}
        <Button
          title={t('Global.Close')}
          buttonType={ButtonType.Secondary}
          onPress={onClose}
          testID={testIdWithKey('RoomIdentityClose')}
        />
      </SafeAreaView>
    </KeyboardSpace>
  )
}

export default RoomIdentitySheet
