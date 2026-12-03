/**
 * The room in the bar above its chat (Alberto on 283.18, "Name + one small line"): its name with a chevron, its
 * community and kind under it, all one button to the room's details. And the details still say the whole date.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { toInertText } from '../inertText'
import {
  ROOM_BAR_NAME_LINE,
  ROOM_BAR_SMALL_LINE,
  ROOM_BAR_TARGET,
  ROOM_BAR_TEXT_GROWTH,
  RoomBarTitle,
  type RoomBarTitleProps,
} from '../components/RoomBarTitle'
import { RoomHeader } from '../components/RoomHeader'
import type { RoomSummary } from '../types'

const id = (key: string) => testIdWithKey(key)
const LONG = 'A very long name that no phone has the width to say in one line of its bar'
const room = (over: Partial<RoomSummary> = {}): RoomSummary =>
  ({
    roomId: 'r1',
    name: toInertText('Lab open'),
    nameFrom: 'name',
    communityName: toInertText('Keyring Lab 0.17'),
    tier: 'open',
    ...over,
  }) as RoomSummary
const onOpenDetails = jest.fn()
const draw = (props: Partial<RoomBarTitleProps> = {}) =>
  render(
    <BasicAppContext>
      <RoomBarTitle room={room()} onOpenDetails={onOpenDetails} {...props} />
    </BasicAppContext>
  )
const styleOf = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as object) as any
beforeEach(() => onOpenDetails.mockClear())

describe("a room's title in the bar", () => {
  test('says the name, then the community and the kind of room', () => {
    const tree = draw()
    expect(tree.getByTestId(id('RoomBarName'))).toHaveTextContent('Lab open')
    expect(tree.getByTestId(id('RoomBarWhere'))).toHaveTextContent('Keyring Lab 0.17 · Rooms.TierOpen')
  })

  test.each([
    ['no community known', { communityName: undefined }, 'Rooms.TierOpen'],
    ['a kind not known', { tier: 'unknown' as const }, 'Keyring Lab 0.17'],
  ])('%s: the line says the other alone, with no stray dot', (_, over, line) => {
    expect(draw({ room: room(over) }).getByTestId(id('RoomBarWhere'))).toHaveTextContent(line)
    // Exactly: no dot before or after it.
    expect(draw({ room: room(over) }).getByText(line)).toBeTruthy()
  })

  test('neither known: no line, and still a button', () => {
    const tree = draw({ room: room({ communityName: undefined, tier: 'unknown' }) })
    expect(tree.queryByTestId(id('RoomBarWhere'))).toBeNull()
    expect(tree.getByTestId(id('RoomDetailsOpen')).props.accessibilityLabel).toBe('Lab open')
  })

  test('is one button to the details: the name, the chevron and the line all open them', () => {
    const tree = draw()
    for (const part of ['RoomBarName', 'RoomBarChevron', 'RoomBarWhere'])
      fireEvent.press(tree.getByTestId(id(part), { includeHiddenElements: true }))
    expect(onOpenDetails).toHaveBeenCalledTimes(3)
  })

  test('is spoken as the name, the community and the kind, as a button that opens the details', () => {
    const { accessibilityRole, accessibilityLabel, accessibilityHint } = draw().getByTestId(id('RoomDetailsOpen')).props
    expect(accessibilityRole).toBe('button')
    expect(accessibilityLabel).toBe('Lab open, Keyring Lab 0.17, Rooms.TierOpen')
    expect(accessibilityHint).toBe('Rooms.DetailsHint')
  })

  test('is at least 44 pt each way to touch, however short the name', () => {
    const style = styleOf(draw({ room: room({ name: toInertText('A') }) }).getByTestId(id('RoomDetailsOpen')))
    expect(style.minHeight).toBeGreaterThanOrEqual(44)
    expect(style.minWidth).toBeGreaterThanOrEqual(44)
  })

  test('a long name and community end with "…", inside the bar, and never push the chevron off', () => {
    const tree = draw({ room: room({ name: toInertText(LONG), communityName: toInertText(LONG) }) })
    for (const part of ['RoomBarName', 'RoomBarCommunity']) {
      expect(tree.getByTestId(id(part)).props.numberOfLines).toBe(1)
      expect(tree.getByTestId(id(part)).props.ellipsizeMode).toBe('tail')
    }
    // Cut, not shrunk to fit: a shrunk name in a narrow bar cannot be read.
    expect(tree.getByTestId(id('RoomBarName')).props.adjustsFontSizeToFit).toBeFalsy()
    expect(styleOf(tree.getByTestId(id('RoomDetailsOpen'))).maxWidth).toBe('100%')
    expect(styleOf(tree.getByTestId(id('RoomBarName'))).flexShrink).toBe(1)
    expect(styleOf(tree.getByTestId(id('RoomBarChevron'), { includeHiddenElements: true })).flexShrink).toBe(0)
    expect(styleOf(tree.getByTestId(id('RoomBarWhere'))).maxWidth).toBe('100%')
    // The community is what is cut: the kind of room stays whole beside it.
    expect(styleOf(tree.getByTestId(id('RoomBarCommunity'))).flexShrink).toBe(1)
    expect(styleOf(tree.getByTestId(id('RoomBarKind'))).flexShrink).toBe(0)
    expect(tree.getByTestId(id('RoomBarKind')).props.children).toBe(' · Rooms.TierOpen')
  })

  test("large text: both lines stop growing where the iPhone's 44 pt bar would cut them", () => {
    const tree = draw()
    expect((ROOM_BAR_NAME_LINE + ROOM_BAR_SMALL_LINE) * ROOM_BAR_TEXT_GROWTH).toBeLessThanOrEqual(ROOM_BAR_TARGET)
    for (const [part, line] of [
      ['RoomBarName', ROOM_BAR_NAME_LINE],
      ['RoomBarCommunity', ROOM_BAR_SMALL_LINE],
      ['RoomBarKind', ROOM_BAR_SMALL_LINE],
    ] as const) {
      expect(tree.getByTestId(id(part)).props.maxFontSizeMultiplier).toBe(ROOM_BAR_TEXT_GROWTH)
      expect(styleOf(tree.getByTestId(id(part))).lineHeight).toBe(line)
    }
  })

  test("both lines and the chevron are in the bar's own colour, at full strength", () => {
    const tree = draw({ tintColor: '#FFFFFF' })
    for (const part of ['RoomBarName', 'RoomBarCommunity', 'RoomBarKind']) {
      const style = styleOf(tree.getByTestId(id(part)))
      expect(style.color).toBe('#FFFFFF')
      expect(style.opacity ?? 1).toBe(1)
    }
  })
})

describe("the room's details", () => {
  test('say until when on as many lines as it takes, and are no button themselves', () => {
    const tree = render(
      <BasicAppContext>
        <RoomHeader room={room({ communityName: toInertText(LONG), validUntil: '2027-01-26T00:00:00Z' })} />
      </BasicAppContext>
    )
    const where = tree.getByTestId(id('RoomWhere'))
    expect(where).toHaveTextContent(/Rooms\.RoomInUntil/)
    expect(where.props.numberOfLines).toBeUndefined()
    expect(tree.queryByTestId(id('RoomDetailsOpen'))).toBeNull()
  })
})
