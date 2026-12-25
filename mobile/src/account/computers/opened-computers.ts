import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import { lazyZodSchema } from '../../../../src/shared/schema/lazy-zod-schema'
import { computersServiceUrl } from '../sign-in-service-url'

const KEY = 'orca:computers-opened-by-sign-in'

/** Each computer this phone opened by signing in, by its public key, with the sign-in that did. */
const Opened = lazyZodSchema(() => z.record(z.string(), z.string()))
type Opened = z.infer<typeof Opened>

let last: Promise<unknown> = Promise.resolve()

/** Rejects while the storage can't be read, which is not "none". */
export function openedComputers(change?: (opened: Opened) => Opened): Promise<Opened> {
  const done = last.then(async () => {
    const raw = await AsyncStorage.getItem(KEY)
    const opened = raw === null ? {} : Opened.parse(JSON.parse(raw))
    if (!change) {
      return opened
    }
    const next = change(opened)
    await AsyncStorage.setItem(KEY, JSON.stringify(next))
    return next
  })
  last = done.catch(() => {})
  return done
}

export async function dropOpened(publicKey: string): Promise<void> {
  await openedComputers(({ [publicKey]: _dropped, ...rest }) => rest)
}

/** A QR code makes it the person's own, so a sign-out leaves it. Before pairing, as a crash must not cost that. */
export async function countAsPairedByCode(publicKey: string): Promise<void> {
  if (computersServiceUrl !== null) {
    await dropOpened(publicKey).catch(() => {})
  }
}
