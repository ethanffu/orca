import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { startPreProfilePairing } from '../../pairing/pre-profile-pairing-coordinator'
import { phoneAccount, type PhoneAccount } from '../phone-account'
import { computersServiceUrl } from '../sign-in-service-url'
import { askForCode, listComputers, type OpenRefusal } from './computers-service'
import { dropOpened, openedComputers } from './opened-computers'

const PAIRING_TIMEOUT_MS = 25_000

export type PhoneComputersState = {
  /** The account's computers as this sign-in last had them. */
  computers: readonly ListedComputer[]
  /** Only `listed` with no computers means there are none. */
  list: 'unknown' | 'listed' | 'unreachable'
}

export type OpenResult = { status: 'opened'; hostId: string } | { status: OpenRefusal }

export type PhoneComputers = {
  /** The same object until something changes. */
  getState: () => PhoneComputersState
  subscribe: (listener: () => void) => () => void
  refresh: () => Promise<void>
  /** Makes a listed computer one of this phone's hosts. Waits while it is off, until `signal`. */
  open: (computer: ListedComputer, signal: AbortSignal) => Promise<OpenResult>
  /** Runs while the app does; `removeHost` takes a host off the phone. Returns its stop. */
  start: (removeHost: (hostId: string) => Promise<void>) => () => void
}

const UNKNOWN: PhoneComputersState = { computers: [], list: 'unknown' }

const OFF: PhoneComputers = {
  getState: () => UNKNOWN,
  subscribe: () => () => {},
  refresh: async () => {},
  open: async () => ({ status: 'failed' }),
  start: () => () => {}
}

const hostIdOf = async (publicKey: string) =>
  (await loadHostCatalog()).find((host) => host.publicKeyB64 === publicKey)?.id

export function createPhoneComputers(account: PhoneAccount, serviceUrl: string): PhoneComputers {
  const listeners = createListenerSet()
  let state = UNKNOWN
  let signIn: string | null = null
  let refreshing: Promise<void> | null = null
  let clearing: Promise<void> | null = null
  let removeHost = async (_hostId: string): Promise<void> => {
    throw new Error('not started')
  }

  function show(next: PhoneComputersState): void {
    state = next
    listeners.notify()
  }

  async function removeOpened(publicKey: string): Promise<void> {
    const hostId = await hostIdOf(publicKey)
    if (hostId !== undefined) {
      await removeHost(hostId)
    }
    await dropOpened(publicKey)
  }

  /** Only once a sign-in truly ended. A session that is merely missing takes nothing off the phone. */
  async function clearUp(): Promise<void> {
    while (account.signInMark().over) {
      const { current } = account.signInMark()
      for (const [publicKey, openedBy] of Object.entries(await openedComputers())) {
        if (openedBy !== current) {
          await removeOpened(publicKey)
        }
      }
      if (account.signInMark().current === current) {
        await account.clearedUp()
      }
    }
  }

  /** At start and whenever the account changes. */
  function follow(): void {
    const { current, over } = account.signInMark()
    if (over) {
      // One that fails is tried again at the next change or start.
      clearing ??= clearUp()
        .catch(() => {})
        .finally(() => {
          clearing = null
          listeners.notify()
        })
    }
    if (current !== signIn) {
      signIn = current
      // One still running answers for the sign-in before.
      refreshing = null
      show(UNKNOWN)
    }
  }

  function refresh(): Promise<void> {
    const askedBy = signIn
    refreshing ??= listComputers(serviceUrl, account)
      .then((computers) => {
        if (askedBy && askedBy === signIn) {
          show(computers ? { computers, list: 'listed' } : { ...state, list: 'unreachable' })
        }
      })
      .finally(() => {
        refreshing = null
      })
    return refreshing
  }

  async function open(
    { computerId, publicKey }: ListedComputer,
    signal: AbortSignal
  ): Promise<OpenResult> {
    await clearing
    const openedBy = account.signInMark().current
    if (!openedBy) {
      return { status: 'signed-out' }
    }
    const [hostId, opened] = await Promise.all([hostIdOf(publicKey), openedComputers()])
    // One paired by QR code stays that, also when it is on this account.
    if (hostId !== undefined && (opened[publicKey] ?? openedBy) === openedBy) {
      return { status: 'opened', hostId }
    }
    const offer = await askForCode(serviceUrl, account, computerId, signal)
    if (typeof offer === 'string') {
      return { status: offer }
    }
    // A code for any other key is not from the computer that was tapped.
    if (offer.publicKeyB64 !== publicKey || !offer.relay) {
      return { status: 'failed' }
    }
    const attempt = startPreProfilePairing({
      offer,
      timeoutMs: PAIRING_TIMEOUT_MS,
      dependencies: {
        // Before there is a host: one the app closes over must still go at the sign-out.
        noteOrigin: async (key) => {
          await openedComputers((all) => ({ ...all, [key]: openedBy }))
        }
      }
    })
    signal.addEventListener('abort', attempt.dispose)
    const paired = await attempt.result.catch(() => null)
    signal.removeEventListener('abort', attempt.dispose)
    if (account.signInMark().current !== openedBy) {
      // Signed out meanwhile, maybe after the clearing up had looked.
      await removeOpened(publicKey)
      return { status: 'signed-out' }
    }
    return paired
      ? { status: 'opened', hostId: paired.hostId }
      : { status: signal.aborted ? 'cancelled' : 'failed' }
  }

  return {
    getState: () => state,
    subscribe: listeners.subscribe,
    refresh,
    open: (computer, signal) => open(computer, signal).catch(() => ({ status: 'failed' })),
    start: (remove) => {
      removeHost = remove
      follow()
      return account.subscribe(follow)
    }
  }
}

export const phoneComputers = computersServiceUrl
  ? createPhoneComputers(phoneAccount, computersServiceUrl)
  : OFF
