import NetInfo, { NetInfoConfiguration, NetInfoState } from '@react-native-community/netinfo'
import Config from 'react-native-config'

import BCLogger from './logger'

// We don't want to actually request an invitation from the mediator (which follows the '?'), so the base URL.
export const reachabilityUrlOf = (mediatorUrl: string | undefined): string => (mediatorUrl ?? '').split('?')[0]

const reachabilityUrl = reachabilityUrlOf(Config.MEDIATOR_URL)

/** The reachability URL's host, for the log: never its path or query. */
const hostOf = (url: string): string => url.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0]

/**
 * Whether an answer from the reachability URL means the phone is online (283.5: the "No internet connection" banner
 * stayed up on every tester's phone, because the mediator's `/invitation` path now answers 404 while the mediator
 * itself works).
 *
 * - **https:** any answer below 500 from the mediator's own host. Reaching the server proves the phone is online,
 *   whatever the path answers; and a captive portal cannot answer for that host with a valid certificate, so its
 *   interception fails TLS and never reaches here. A 5xx is not counted: the server answered, but not as itself.
 * - **http** (a local `yarn mediator`): a 2xx only, as before, since a captive portal can answer a plain request.
 *
 * A network error or a timeout (`reachabilityRequestTimeout`) gives no answer at all: netinfo counts it as not
 * reachable without asking this.
 */
export const isReachableAnswer = (url: string, status: number): boolean =>
  /^https:\/\//i.test(url) ? status > 0 && status < 500 : status >= 200 && status <= 299

// The last answer logged, so the log says each change once and not every check (one a minute while online).
let lastAnswer: number | undefined

/** Our netinfo configuration, checking `url` (the mediator's, without its query). */
export const netInfoConfigFor = (url: string): Partial<NetInfoConfiguration> => ({
  // Our test decides on both platforms. On iOS the native module reports no reachability, so netinfo's own check runs
  // anyway; on Android the native answer would otherwise replace ours (internetReachability.ts `update`).
  useNativeReachability: false,
  reachabilityUrl: url,
  reachabilityTest: async (response: Response) => {
    const reachable = isReachableAnswer(url, response.status)
    if (response.status !== lastAnswer) {
      lastAnswer = response.status
      BCLogger.info('[NetInfo] reachability check answered', { host: hostOf(url), status: response.status, reachable })
    }
    return reachable
  },
  // No answer in 10 s is not reachable. 3 s, never live before 283.6, would have shown the banner on a slow network.
  reachabilityRequestTimeout: 10 * 1000,
})

// Links to docs: https://github.com/react-native-netinfo/react-native-netinfo/tree/master?tab=readme-ov-file#netinfoconfiguration
export const netInfoConfig: Partial<NetInfoConfiguration> = netInfoConfigFor(reachabilityUrl)

/**
 * Apply our configuration ({@link netInfoConfigFor} the build's mediator URL), once, at app start, before `NetworkProvider` reads netinfo (283.5: nothing applied it,
 * so netinfo ran its defaults, a HEAD to `clients3.google.com/generate_204` that must answer 204; on a tester's network
 * that host timed out while the internet worked, and the "No internet connection" banner never went).
 *
 * With no mediator URL there is nothing of ours to check, so netinfo keeps its defaults: a blank URL would read as
 * offline for ever. Each change of `isInternetReachable` is logged, so a report says why the banner shows (no answer
 * in time logs `false` with no answer line before it).
 *
 * @returns whether our configuration was applied.
 */
export function configureNetInfo(mediatorUrl: string | undefined = Config.MEDIATOR_URL): boolean {
  const url = reachabilityUrlOf(mediatorUrl)
  if (!url) {
    BCLogger.info('[NetInfo] no mediator URL: netinfo keeps its own reachability check')
    return false
  }
  NetInfo.configure(url === reachabilityUrl ? netInfoConfig : netInfoConfigFor(url))
  let lastReachable: boolean | null | undefined
  NetInfo.addEventListener((state: NetInfoState) => {
    if (state.isInternetReachable === lastReachable) return
    lastReachable = state.isInternetReachable
    BCLogger.info('[NetInfo] internet reachable changed', {
      isInternetReachable: state.isInternetReachable,
      isConnected: state.isConnected,
      type: state.type,
    })
  })
  return true
}
