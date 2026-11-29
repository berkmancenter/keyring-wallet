/**
 * The foot of a community card's Details in the Wallet (226): where the card is
 * kept, and — in place of "Remove" — the way to the community.
 *
 * The Wallet's copy of a community card is derived from the community store
 * (vtiWalletCards): deleting the copy would be undone at the next reconcile,
 * and the card would still be held. Giving a card up is leaving the community,
 * which the community's own screen does (with its confirmation and the
 * community told), so the card says so and opens it.
 *
 * @module trust-tasks/screens/CommunityCardDetails
 */

import { useAgent } from '@bifold/react-hooks'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { GiveToAgentRow, type GiveToAgentRowProps } from '../../connected-agents/screens/GiveCredentialPickView'
import { classifyCredential } from '../module/vtiInbox'
import { GenericRecordsCommunityStore, type VtiCommunityStore } from '../module/VtiCommunityStore'
import { isCommunityCard, roleShownWithMembershipCard } from '../module/vtiWalletCards'
import { myVtaRoute } from '../module/vtiLinks'

import { CardKeptRow } from './CardKeptRow'
import { communityCardKey } from './CommunityCard'
import { communityHeadingOf } from './communityName'

/** The community a Wallet credential is a card of, or undefined for any other credential. */
export function communityCardOf(vc: unknown): { communityDid: string; kind: string } | undefined {
  if (!vc || typeof vc !== 'object') return undefined
  const json = vc as Record<string, unknown>
  if (!isCommunityCard(json)) return undefined
  const { communityDid, kind } = classifyCredential(json)
  return communityDid ? { communityDid, kind } : undefined
}

type Navigate = { navigate: (name: string, params?: object) => void }

/**
 * Open a community's screen from anywhere, through the tabs (as links do).
 * `initial: false` keeps the My Agent stack's own first screen ("Your agent")
 * under it: without it the community screen became the stack's only route, and
 * the My Agent tab was stuck there with no way back (226 candidate 3, a device).
 */
export const openCommunityFrom = (navigation: unknown, communityDid: string): void => {
  // With agent connect on, the community is in "My VTA" under Settings (agent-connect plan §7.8).
  const moved = myVtaRoute(Screens.VtiCommunity, { communityDid })
  if (moved) return (navigation as Navigate).navigate(moved.name, moved.params)
  ;(navigation as Navigate).navigate(Stacks.TabStack, {
    screen: TabStacks.MyAgentStack,
    params: { screen: Screens.VtiCommunity, params: { communityDid }, initial: false },
  })
}

export const CommunityCardDetails: React.FC<{
  card: Record<string, unknown>
  onOpenCommunity: (did: string) => void
  /** The community store; the agent's by default. */
  store?: Pick<VtiCommunityStore, 'listMemberships'>
  /**
   * "Give to an agent" (step 7.23, canvas frame 41; ruling 1's interim (a)), from `useGivableCredential(credentialId)`.
   * Drawn above "Open community" only when given, givable and the P1 switch is on (`GiveToAgentRow`). Today no
   * community card is givable (its subject is a persona, refused by the vault: VTI-45), so the row stays absent until
   * VTI-45 is fixed upstream or ruling 1's option (b) is built.
   */
  giveToAgent?: GiveToAgentRowProps
}> = ({ card, onOpenCommunity, store, giveToAgent }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const { agent } = useAgent()
  const of = communityCardOf(card)
  // A plain "member" role has no card of its own in the Wallet (IN-109): the
  // membership card's Details say it instead, so the role is not hidden.
  const [role, setRole] = useState<'member'>()
  const isMembership = of?.kind === 'membership'
  useEffect(() => {
    const source = store ?? (agent ? new GenericRecordsCommunityStore(agent) : undefined)
    if (!isMembership || !source) return
    let live = true
    roleShownWithMembershipCard(source, card)
      .then((r) => live && setRole(r))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [agent, store, card, isMembership])
  if (!of) return null
  const community = communityHeadingOf(of.communityDid, t, { claim: 'plain' })
  const handle = communityCardKey(of.communityDid)
  const styles = StyleSheet.create({
    box: { backgroundColor: ColorPalette.brand.secondaryBackground, padding: 16, gap: 12, marginTop: 16 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
  })
  return (
    <View style={styles.box} testID={testIdWithKey('CommunityCardDetails')}>
      <CardKeptRow
        card={card}
        kind={of.kind === 'membership' ? 'membership' : 'role'}
        handle={handle}
        community={community}
      />
      {role ? (
        <ThemedText testID={testIdWithKey('CommunityCardRole')}>{t('Community.CardRoleMember')}</ThemedText>
      ) : null}
      <ThemedText style={styles.muted} testID={testIdWithKey('CommunityCardFrom')}>
        {t('Community.CardFromCommunity', { community, interpolation: { escapeValue: false } })}
      </ThemedText>
      {giveToAgent ? <GiveToAgentRow {...giveToAgent} /> : null}
      <Button
        title={t('Community.CardOpenCommunity', { community, interpolation: { escapeValue: false } })}
        buttonType={ButtonType.Secondary}
        onPress={() => onOpenCommunity(of.communityDid)}
        testID={testIdWithKey('CommunityCardOpenCommunity')}
      />
    </View>
  )
}
