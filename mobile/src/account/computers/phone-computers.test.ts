import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { sealComputerCode } from '../../../../src/shared/bots/bot-team-share-seal'
import type * as CoordinatorModule from '../../pairing/pre-profile-pairing-coordinator'
import { MOBILE_PAIRED_E2EE_PRIMITIVES as primitives } from '../../transport/encryption/mobile-paired-e2ee-primitives'
import { pairingRelay } from '../../test-support/rpc-recording/fixtures/relay-pairing-fixtures'

// The phone's real sign-in, computer list and host store against a small Orca Cloud with two computers.
// Only the connection to a computer is a stand-in: it saves the host the way a pairing does.

const device = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  storage: new Map<string, string>()
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', constants: {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Alex’s phone' } }))
vi.mock('expo-web-browser', () => ({
  openAuthSessionAsync: async (pageUrl: string) => ({
    type: 'success',
    url: `orca://auth?code=code&state=${new URL(pageUrl).searchParams.get('state')}`
  })
}))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async (key: string) => device.keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void device.keychain.set(key, value),
  deleteItemAsync: async (key: string) => void device.keychain.delete(key)
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => device.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void device.storage.set(key, value),
    removeItem: async (key: string) => void device.storage.delete(key),
    multiGet: async (keys: string[]) => keys.map((key) => [key, device.storage.get(key) ?? null]),
    multiRemove: async (keys: string[]) => keys.forEach((key) => device.storage.delete(key))
  }
}))
vi.mock('../../pairing/pre-profile-pairing-coordinator', () => ({
  startPreProfilePairing: ({
    offer,
    dependencies
  }: Parameters<typeof CoordinatorModule.startPreProfilePairing>[0]) => ({
    result: pairAs(offer.publicKeyB64, dependencies?.noteOrigin),
    timedOut: false,
    dispose: () => {}
  })
}))

const keyOf = (seed: number) => primitives.encodeBase64(new Uint8Array(32).fill(seed))
const listed = (name: string, seed: number) => ({
  computerId: `computer-${seed}`,
  name,
  platform: 'darwin',
  publicKey: keyOf(seed),
  online: true,
  lastActiveAt: 1
})
const STUDIO = listed('Studio Mac', 1)
const OFFICE = listed('Office Mac mini', 2)

const cloud = {
  signInEnded: false,
  issued: 0,
  asks: new Array<{ requestId: string; sealKey: string; phonePass?: string }>(),
  list: (): Response => Response.json({}),
  answer: (_ask: { requestId: string; sealKey: string }): object => ({}),
  whilePairing: async (): Promise<void> => {}
}

async function pairAs(
  publicKey: string,
  noteOrigin?: (key: string) => Promise<void>
): Promise<{ hostId: string }> {
  const { countAsPairedByCode } = await import('./opened-computers')
  await (noteOrigin ?? countAsPairedByCode)(publicKey)
  await cloud.whilePairing()
  const store = await import('../../host-catalog/host-store')
  const { id, name } = await store.resolvePairingHostIdentity(publicKey, `host-${publicKey}`)
  await store.savePairedHost({
    id,
    name,
    endpoint: 'wss://relay.example/host',
    deviceToken: 'device-token',
    publicKeyB64: publicKey,
    lastConnected: 0
  })
  return { hostId: id }
}

const codeFor = (publicKeyB64: string) => (ask: { requestId: string; sealKey: string }) => {
  const offer = {
    v: 2,
    endpoint: 'ws://127.0.0.1:1',
    deviceToken: 'device-token',
    publicKeyB64,
    relay: pairingRelay()
  }
  const code = {
    v: 1 as const,
    requestId: ask.requestId,
    pairingUrl: `orca://pair?code=${btoa(JSON.stringify(offer))}`
  }
  return {
    v: 1,
    state: 'opened',
    sealedCode: sealComputerCode(primitives, { sealKey: ask.sealKey, code })
  }
}

async function answer(url: string, init?: RequestInit): Promise<Response> {
  const path = new URL(url).pathname
  const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
  if (path === '/v1/desktop/auth/clients/orca-mobile') {
    return Response.json({ clientId: 'orca-mobile' })
  }
  if (path === '/v1/desktop/auth/logout') {
    return Response.json({ ok: true })
  }
  if (path.startsWith('/v1/desktop/auth/')) {
    if (cloud.signInEnded) {
      return Response.json({ error: 'invalid_refresh_token' }, { status: 401 })
    }
    cloud.issued += 1
    return Response.json({
      accessToken: `access-${cloud.issued}`,
      refreshToken: `refresh-${cloud.issued}`,
      expiresAt: Date.now() + 60 * 60_000,
      cloud: { userId: 'usr_alex', email: 'alex@example.com' },
      phonePass: { token: `pass-${cloud.issued}`, expiresAt: Date.now() + 135 * 60_000 }
    })
  }
  if (path === '/v1/computers') {
    return cloud.list()
  }
  if (path.endsWith('/open')) {
    const requestId = `request-${cloud.asks.length + 1}`
    cloud.asks.push({ requestId, sealKey: body.sealKey, phonePass: body.phonePass })
    return Response.json({ requestId, serverNow: 1 }, { status: 202 })
  }
  return Response.json(cloud.answer(cloud.asks.at(-1)!))
}

/** What a start of the app gives: only what is stored survives. */
async function startApp(removal: (remove: () => Promise<void>) => Promise<void> = (run) => run()) {
  vi.resetModules()
  const { phoneAccount } = await import('../phone-account')
  const { phoneComputers } = await import('./phone-computers')
  const store = await import('../../host-catalog/host-store')
  phoneAccount.start()
  phoneComputers.start((hostId) => removal(() => store.removeHost(hostId)))
  await vi.waitFor(() => expect(phoneAccount.getState()).not.toBe('unknown'))
  const open = (computer: typeof STUDIO, signal = new AbortController().signal) =>
    phoneComputers.open(computer, signal)
  const hosts = async () => (await store.loadHostCatalog()).map((host) => host.publicKeyB64).sort()
  return { phoneAccount, phoneComputers, open, hosts }
}

async function signedInApp() {
  const app = await startApp()
  expect(await app.phoneAccount.signIn({ method: 'google' })).toBe('signed-in')
  return app
}

// The first load compiles every module; keep that out of the first test's time.
beforeAll(async () => {
  vi.stubGlobal('__DEV__', true)
  await import('./phone-computers')
}, 60_000)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubGlobal('__DEV__', true)
  vi.stubEnv('EXPO_PUBLIC_ORCA_ACCOUNT_SERVICE', 'https://login.example.com')
  vi.stubEnv('EXPO_PUBLIC_ORCA_COMPUTERS_SERVICE', 'https://computers.example.com')
  vi.stubGlobal('fetch', answer)
  device.keychain.clear()
  device.storage.clear()
  Object.assign(cloud, { signInEnded: false, issued: 0, asks: [] })
  cloud.list = () => Response.json({ v: 1, serverNow: 1, computers: [STUDIO, OFFICE] })
  cloud.answer = codeFor(STUDIO.publicKey)
  cloud.whilePairing = async () => {}
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('opens a computer with this sign-in’s key and pass, and asks only once', async () => {
  const app = await signedInApp()
  const opened = await app.open(STUDIO)
  expect(opened).toEqual({ status: 'opened', hostId: `host-${STUDIO.publicKey}` })
  const token = await app.phoneAccount.freshToken()
  expect(cloud.asks).toMatchObject([
    { sealKey: token.status === 'ok' && token.phoneKey.publicKeyB64, phonePass: 'pass-1' }
  ])
  expect(await app.open(STUDIO)).toEqual(opened)
  expect(cloud.asks).toHaveLength(1)
})

it('refuses a code that is not from the computer that was tapped', async () => {
  const app = await signedInApp()
  cloud.answer = codeFor(OFFICE.publicKey)
  expect(await app.open(STUDIO)).toEqual({ status: 'failed' })
  expect(await app.hosts()).toEqual([])
})

it('asks again while the computer stays off, and says why one refuses', async () => {
  const app = await signedInApp()
  cloud.answer = ({ requestId }) =>
    requestId === 'request-3'
      ? { v: 1, state: 'refused', reason: 'company_rule' }
      : { v: 1, state: 'refused', reason: 'expired' }
  expect(await app.open(STUDIO)).toEqual({ status: 'company-rule' })
  expect(cloud.asks).toHaveLength(3)

  const leave = new AbortController()
  cloud.answer = () => (leave.abort(), { v: 1, state: 'waiting' })
  expect(await app.open(STUDIO, leave.signal)).toEqual({ status: 'cancelled' })
})

it('gets a newer pass once when a computer refuses the first', async () => {
  const app = await signedInApp()
  vi.setSystemTime(Date.now() + 2 * 60_000)
  cloud.answer = () => ({ v: 1, state: 'refused', reason: 'pass_expired' })
  expect(await app.open(STUDIO)).toEqual({ status: 'failed' })
  expect(cloud.asks.map((ask) => ask.phonePass)).toEqual(['pass-1', 'pass-2'])
})

it('takes along at sign-out only the computers that came with the sign-in', async () => {
  const app = await signedInApp()
  await pairAs(OFFICE.publicKey)
  await app.open(STUDIO)
  expect(await app.open(OFFICE)).toMatchObject({ status: 'opened' })
  expect(cloud.asks).toHaveLength(1)
  await app.phoneComputers.refresh()
  await app.phoneAccount.signOut()
  await vi.waitFor(async () => expect(await app.hosts()).toEqual([OFFICE.publicKey]))
  expect(app.phoneComputers.getState()).toEqual({ computers: [], list: 'unknown' })
  await vi.waitFor(() => expect(app.phoneAccount.signInMark().over).toBe(false))
})

it('leaves at sign-out a computer that was paired by QR code later', async () => {
  const app = await signedInApp()
  await app.open(STUDIO)
  await pairAs(STUDIO.publicKey)
  await app.phoneAccount.signOut()
  await vi.waitFor(() => expect(app.phoneAccount.signInMark().over).toBe(false))
  expect(await app.hosts()).toEqual([STUDIO.publicKey])
})

it('takes nothing off the phone because its stored sign-in came back empty', async () => {
  const app = await signedInApp()
  await app.open(STUDIO)
  device.keychain.delete('orca.phone-account')
  const restarted = await startApp()
  expect(await restarted.phoneAccount.freshToken()).toEqual({ status: 'signed-out' })
  await restarted.phoneComputers.refresh()
  expect(await restarted.hosts()).toEqual([STUDIO.publicKey])

  // The next real sign-out takes it along all the same.
  await restarted.phoneAccount.signIn({ method: 'google' })
  await restarted.phoneAccount.signOut()
  await vi.waitFor(async () => expect(await restarted.hosts()).toEqual([]))
})

it('finishes at the next start what the app closed over, on the service’s word too', async () => {
  const app = await startApp(() => new Promise(() => {}))
  await app.phoneAccount.signIn({ method: 'google' })
  await app.open(STUDIO)
  cloud.signInEnded = true
  vi.setSystemTime(Date.now() + 61 * 60_000)
  expect(await app.phoneAccount.freshToken()).toEqual({ status: 'signed-out' })
  expect(await app.hosts()).toEqual([STUDIO.publicKey])

  const restarted = await startApp()
  await vi.waitFor(async () => expect(await restarted.hosts()).toEqual([]))
})

it('keeps what the new sign-in opened when the old one is cleared up late', async () => {
  const app = await startApp(() => Promise.reject(new Error('storage is full')))
  await app.phoneAccount.signIn({ method: 'google' })
  await app.open(STUDIO)
  await app.phoneAccount.signIn({ method: 'google' })
  cloud.answer = codeFor(OFFICE.publicKey)
  expect(await app.open(OFFICE)).toMatchObject({ status: 'opened' })

  const restarted = await startApp()
  await vi.waitFor(async () => expect(await restarted.hosts()).toEqual([OFFICE.publicKey]))
})

it('leaves no computer behind when the sign-out comes while one is opening', async () => {
  const app = await signedInApp()
  cloud.whilePairing = async () => {
    await app.phoneAccount.signOut()
    await vi.waitFor(() => expect(app.phoneAccount.signInMark().over).toBe(false))
  }
  expect(await app.open(STUDIO)).toEqual({ status: 'signed-out' })
  expect(await app.hosts()).toEqual([])
})

it('never says there are no computers when the list could not be had', async () => {
  const app = await signedInApp()
  await app.phoneComputers.refresh()
  expect(app.phoneComputers.getState()).toEqual({ computers: [STUDIO, OFFICE], list: 'listed' })
  const answers = [
    () => Response.json({ error: 'not_found' }, { status: 404 }),
    () => Response.json({ v: 1, serverNow: 1, computers: [{ name: 'from a newer service' }] }),
    () =>
      new Response('<html>Sign in to Wi-Fi</html>', { headers: { 'content-type': 'text/html' } })
  ]
  for (const list of answers) {
    cloud.list = list
    await app.phoneComputers.refresh()
    expect(app.phoneComputers.getState()).toEqual({
      computers: [STUDIO, OFFICE],
      list: 'unreachable'
    })
  }
  cloud.list = () => Response.json({ v: 1, serverNow: 1, computers: [] })
  await app.phoneComputers.refresh()
  expect(app.phoneComputers.getState()).toEqual({ computers: [], list: 'listed' })
})

it('lists the new account’s computers while the old list is still on its way', async () => {
  const app = await signedInApp()
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const asked = new Promise<void>((resolve) => {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/computers') && cloud.issued === 1) {
        resolve()
        await held
        return Response.json({ v: 1, serverNow: 1, computers: [STUDIO] })
      }
      return answer(url, init)
    })
  })
  const old = app.phoneComputers.refresh()
  await asked
  await app.phoneAccount.signOut()
  expect(await app.phoneAccount.signIn({ method: 'google' })).toBe('signed-in')
  const fresh = app.phoneComputers.refresh()
  release()
  await Promise.all([old, fresh])
  expect(app.phoneComputers.getState()).toEqual({ computers: [STUDIO, OFFICE], list: 'listed' })
})
