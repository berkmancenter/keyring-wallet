/**
 * IN-1249 (a tester on an iPhone 12 mini, 375 pt wide): the Wallet's passes cut the community's name to "Te…" and
 * "P…", because the days-left pill and the kind ("MEMBER", "ADMIN") shared its row. The name now has the row; the pill
 * is on the line under it (with the agent's name or the unnamed note when there is one), at every width.
 *
 * Jest lays nothing out, so how much of the name shows is a budget read from the pass's own styles, as drawn: the
 * phone's width, less the Wallet's margins, the strip's padding and gaps, the mark, the kind (and, before, the pill),
 * in average glyph widths (bold title 0.58 em; the kind's capitals 0.68 em plus its letter spacing; the pill 0.6 em).
 * It is an estimate, not a measurement; the screenshot showed fewer letters than it gives for the old row. Not checked
 * on a device.
 */
import { render, within } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'
import CommunityPass from '../components/CommunityPass'
import { PASS_MARGIN } from '../components/passGeometry'
import type { CommunityBrand } from '../module/communityBrand'
import type { PassFace } from '../screens/communityPass'

jest.mock('../../../hooks/reduce-motion', () => ({ useReduceMotion: () => false }))

const id = (key: string) => testIdWithKey(key)
const brand: CommunityBrand = { color: '#265373', pattern: 'waves', monogram: 'TR', fromAccent: false }
const face: PassFace = {
  communityDid: 'did:webvh:Qm:dids.example.org:test-room',
  published: 'Test Room Community',
  title: 'Test Room Community',
  kind: 'Member',
  lapsing: '16 days left',
  field: { label: 'Member since', value: '3 Dec 2026' },
  secondField: { label: 'Valid until', value: '2 Jan 2027' },
  accessibilityLabel: 'Test Room Community, Member, Member since 3 Dec 2026, 16 days left',
}
const show = (over: Partial<PassFace> = {}, status?: string) =>
  render(<CommunityPass face={{ ...face, ...over }} brand={{ known: true, value: brand }} front status={status} />)
const styleOf = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, number>

/** How many of the name's letters fit at `width`, from the pass's drawn styles; `pillInRow` is the layout of before. */
function nameLetters(tree: ReturnType<typeof render>, width: number, pillInRow: boolean): number {
  const strip = styleOf(tree.getByTestId(id('CommunityPassStrip')))
  const mark = styleOf(tree.getByTestId(id('CommunityPassMark')))
  const title = styleOf(tree.getByTestId(id('CommunityPassTitle')))
  const kindNode = tree.getByText(face.kind)
  const kind = styleOf(kindNode)
  const pillNode = tree.getByTestId(id('CommunityPassLapsing'))
  const pill = styleOf(pillNode)
  const kindWidth = String(face.kind).length * (kind.fontSize * 0.68 + (kind.letterSpacing ?? 0))
  const pillWidth = String(face.lapsing).length * pill.fontSize * 0.6 + 2 * pill.paddingHorizontal
  const gaps = (pillInRow ? 3 : 2) * strip.gap
  const room =
    width - 2 * PASS_MARGIN - 2 * strip.paddingHorizontal - mark.width - gaps - kindWidth - (pillInRow ? pillWidth : 0)
  return Math.floor(room / (title.fontSize * 0.58))
}

describe("a pass gives the community's name its row (IN-1249)", () => {
  it('the days-left pill is on the line under the name, not beside it', () => {
    const tree = show()
    const block = tree.getByTestId(id('CommunityPassTitleBlock'))
    expect(within(block).getByTestId(id('CommunityPassTitle'))).toBeTruthy()
    expect(within(block).getByTestId(id('CommunityPassLapsing'))).toBeTruthy()
    // The strip's row holds the mark, the name's block and the kind; the pill is no longer its own column.
    const row = tree.getByTestId(id('CommunityPassStrip'))
    expect(within(row).getByText('Member')).toBeTruthy()
    expect(within(block).queryByText('Member')).toBeNull()
  })

  it('so does a problem\'s pill ("Revoked"), and the agent\'s name shares that line with it', () => {
    const tree = show({ agent: 'Notes helper' }, 'Revoked')
    const under = tree.getByTestId(id('CommunityPassUnderTitle'))
    expect(within(under).getByTestId(id('CommunityPassAgent'))).toBeTruthy()
    expect(within(under).getByTestId(id('CommunityPassStatus'))).toBeTruthy()
  })

  it('at 375 pt (an iPhone 12 mini), at least 12 letters of the name show', () => {
    expect(nameLetters(show(), 375, false)).toBeGreaterThanOrEqual(12)
  })

  it('control: the row of before (the pill beside the name) left fewer than 12 at 375 pt', () => {
    expect(nameLetters(show(), 375, true)).toBeLessThan(12)
  })

  it('control: wide (430 pt) the name has more, and the pill is under it there too (one layout)', () => {
    const tree = show()
    expect(nameLetters(tree, 430, false)).toBeGreaterThan(nameLetters(tree, 375, false))
    expect(within(tree.getByTestId(id('CommunityPassTitleBlock'))).getByTestId(id('CommunityPassLapsing'))).toBeTruthy()
  })

  it('control: a pass with no pill and no note draws no line under the name', () => {
    const tree = show({ lapsing: undefined })
    expect(tree.queryByTestId(id('CommunityPassUnderTitle'))).toBeNull()
  })
})
