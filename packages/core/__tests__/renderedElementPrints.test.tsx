/**
 * A rendered element prints as one line when a matcher fails on it (jestSetupAfterEnv.js).
 *
 * Without that, jest prints the react-test-renderer instance it received, which points at React's whole fiber tree:
 * hundreds of milliseconds with the thread held, for every failed poll of a `waitFor`. Two or three such polls used up
 * a three-second wait on the CI runner and failed tests whose app code was right.
 */
import { render, waitFor } from '@testing-library/react-native'
import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

/** What jest says when `toBeNull` fails on `received`. */
const failureOf = (received: unknown): string => {
  try {
    expect(received).toBeNull()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('toBeNull passed')
}

/** A screen with enough under it to make a real tree: fifty rows of text in nested views. */
const Screen: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <View testID="screen">
    {Array.from({ length: 50 }, (_, i) => (
      <View key={i}>
        <View>
          <Text>{`row ${i}`}</Text>
        </View>
      </View>
    ))}
    {children}
  </View>
)

describe('a rendered element in a failed matcher', () => {
  it('prints as what it is, in one line: its type, its test id and its label, and nothing of React inside', () => {
    const tree = render(
      <Screen>
        <View testID="sheet" accessibilityLabel="Turn on" />
      </Screen>
    )
    const message = failureOf(tree.getByTestId('sheet'))
    expect(message).toContain('"element": "View"')
    expect(message).toContain('"testID": "sheet"')
    expect(message).toContain('"accessibilityLabel": "Turn on"')
    expect(message).not.toContain('_fiber')
    expect(message.length).toBeLessThan(400)
    // An element with neither says only its type.
    expect(failureOf(tree.getByText('row 3'))).toContain('"element": "Text"')
  })

  it("CONTROL: jest's own printing of the same element is React's fiber, cut down to fit", () => {
    const tree = render(<Screen />)
    const element = tree.getByTestId('screen')
    const instance = Object.getPrototypeOf(element) as { toJSON?: unknown }
    const ours = Object.getOwnPropertyDescriptor(instance, 'toJSON') as PropertyDescriptor
    expect(ours).toBeDefined()
    delete instance.toJSON
    try {
      const message = failureOf(element)
      // jest prints the whole tree, finds it too long, and prints it again at a lesser depth until it fits: the
      // message is short in the end, and the passes are what take the time.
      expect(message).toContain('_fiber')
      expect(message).not.toContain('"element": "View"')
    } finally {
      Object.defineProperty(instance, 'toJSON', ours)
    }
  })

  it('a wait that fails a few polls before it passes keeps polling: the thread is not held between them', async () => {
    // The sheet goes 400 ms after the screen is shown, as one closes after its work is done.
    const Closing: React.FC = () => {
      const [shown, setShown] = useState(true)
      useEffect(() => {
        const timer = setTimeout(() => setShown(false), 400)
        return () => clearTimeout(timer)
      }, [])
      return <Screen>{shown ? <View testID="sheet" /> : null}</Screen>
    }
    const tree = render(<Closing />)
    let polls = 0
    await waitFor(() => {
      polls += 1
      expect(tree.queryByTestId('sheet')).toBeNull()
    })
    // Polls are 50 ms apart. With jest's own printing each failed one held the thread about as long as the whole
    // 400 ms, and the wait ended on its second or third poll.
    expect(polls).toBeGreaterThanOrEqual(4)
  })
})
