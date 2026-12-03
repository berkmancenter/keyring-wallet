/**
 * Whether the keyboard is up, from keyboard-controller's app-wide events (as `SheetKeyboardLift` reads them): true once
 * it starts to show, false once it starts to hide. The room's chat folds its header away while it is up, so a small
 * phone keeps some of the chat above the composer (IN-1248, an iPhone 12 mini: the header, "Writing as" and the
 * composer left a sliver).
 *
 * @module rooms/useKeyboardShown
 */
import { useEffect, useState } from 'react'
import { KeyboardEvents } from 'react-native-keyboard-controller'

export function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const show = KeyboardEvents.addListener('keyboardWillShow', () => setShown(true))
    const hide = KeyboardEvents.addListener('keyboardWillHide', () => setShown(false))
    // A net under "will hide": a keyboard that went without saying it would (an interrupted animation) still brings
    // the header back once it has gone.
    const gone = KeyboardEvents.addListener('keyboardDidHide', () => setShown(false))
    return () => {
      show.remove()
      hide.remove()
      gone.remove()
    }
  }, [])
  return shown
}
