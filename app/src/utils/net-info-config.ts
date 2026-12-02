import { NetInfoConfiguration } from '@react-native-community/netinfo'
import Config from 'react-native-config'

// We don't want to actually request an invitation from the mediator
// (which follows the '?') so we just use the base URL
const fullMedUrl = Config.MEDIATOR_URL || ''
let endIndex = fullMedUrl.indexOf('?')
if (endIndex === -1) {
  endIndex = fullMedUrl.length
}
const reachabilityUrl = fullMedUrl.substring(0, endIndex)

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

// Links to docs: https://github.com/react-native-netinfo/react-native-netinfo/tree/master?tab=readme-ov-file#netinfoconfiguration
export const netInfoConfig: Partial<NetInfoConfiguration> = {
  useNativeReachability: false,
  reachabilityUrl,
  reachabilityTest: async (response: Response) => isReachableAnswer(reachabilityUrl, response.status),
  reachabilityRequestTimeout: 3000,
}
