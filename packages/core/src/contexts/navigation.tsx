import { NavigationContainer } from '@react-navigation/native'
import type { useNavigationContainerRef } from '@react-navigation/native'
import React, { useEffect } from 'react'

import { logScreenChange } from '../utils/navLog'
import { noteNavigationState, setReturnNavigationRef } from '../utils/navReturn'
import { useTheme } from './theme'

export interface NavContainerProps extends React.PropsWithChildren {
  navigationRef: ReturnType<typeof useNavigationContainerRef> | null
}

type ContainerState = Parameters<typeof noteNavigationState>[0]

// Where the person is, for the lock (navReturn) and for the problem report's log (navLog: the screen's name, once per
// change).
const onStateChange = (state: ContainerState): void => {
  noteNavigationState(state)
  logScreenChange(state)
}

const NavContainer = ({ navigationRef, children }: NavContainerProps) => {
  const { NavigationTheme } = useTheme()

  // Where the person is, so an inactivity lock can bring them back to it (utils/navReturn.ts).
  useEffect(() => setReturnNavigationRef(navigationRef), [navigationRef])

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={NavigationTheme}
      onReady={() => logScreenChange(navigationRef?.getRootState())}
      onStateChange={onStateChange}
    >
      {children}
    </NavigationContainer>
  )
}

export default NavContainer
