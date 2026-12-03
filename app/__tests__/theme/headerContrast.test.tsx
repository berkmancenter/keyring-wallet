/**
 * The bar's words are white on a three-colour gradient. A room's bar has a small line too (13 pt), which needs 4.5:1
 * everywhere along it. The colours are read from the drawn gradient, so a change to it is checked here.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import GradientHeaderBackground from '../../src/keyring-theme/components/GradientHeaderBackground'
import { ColorPalette } from '../../src/keyring-theme/theme'

const channel = (value: number) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
/** Between two of the gradient's colours, as it is drawn. */
const between = (a: string, b: string, at: number) =>
  '#' +
  [1, 3, 5]
    .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - at) + parseInt(b.slice(i, i + 2), 16) * at))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')

const drawnColors = () => {
  const tree = render(<GradientHeaderBackground />)
  const node = tree.UNSAFE_root.findAll((n) => Array.isArray(n.props.colors))[0]
  return node.props.colors as string[]
}

test("the bar's small words can be read on every part of its gradient", () => {
  const colors = drawnColors()
  expect(colors.length).toBeGreaterThan(1)
  for (let i = 0; i + 1 < colors.length; i++)
    for (let at = 0; at <= 1; at += 0.1)
      expect(contrast(ColorPalette.brand.headerText, between(colors[i], colors[i + 1], at))).toBeGreaterThanOrEqual(4.5)
})

test('CONTROL: a grey on the same gradient would not pass', () => {
  expect(contrast('#808080', drawnColors()[1])).toBeLessThan(4.5)
})
