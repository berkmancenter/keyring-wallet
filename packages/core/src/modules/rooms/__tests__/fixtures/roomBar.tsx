/**
 * The bar above a room's chat, as the room screen last gave it to its navigator (`setOptions`): the navigator is mocked
 * in the room's suites, so the bar is drawn here from what it was given.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../__tests__/helpers/app'

type BarOptions = { title: string; headerTitle: (props: { tintColor?: string }) => React.ReactNode }

const setOptions = () =>
  (jest.requireMock('@react-navigation/native').useNavigation() as { setOptions: jest.Mock<void, [BarOptions]> })
    .setOptions

/** Every bar title given since the mock was last cleared. */
export const barTitles = (): string[] => setOptions().mock.calls.map(([options]) => options.title)

/** Draws the bar's title as last given (or the `nth` one given). */
export const drawBar = (nth?: number, tintColor?: string) => {
  const given = setOptions().mock.calls
  const [options] = given[nth ?? given.length - 1]
  return render(<BasicAppContext>{options.headerTitle({ tintColor })}</BasicAppContext>)
}
