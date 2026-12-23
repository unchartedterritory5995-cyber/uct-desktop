import { CHANNELS, SITE_EVENTS, type AlertNotification, type AppUpdate, type DesktopInfo, type DiskSpace, type LakeAsk, type LakePiece, type SiteEvent } from '../../shared/contract'
import { toLakeAsk, toLakeEnc } from '../../shared/lake-ask'
import { toAlertNotification, toBadgeCount } from '../../shared/notify-shape'
import { toRecentSymbols } from '../../shared/deep-links'
import { assertTrustedSender, type SenderEventLike } from './sender'

export interface IpcMainLike {
  handle(channel: string, listener: (event: SenderEventLike, ...args: unknown[]) => unknown): void
  on(channel: string, listener: (event: SenderEventLike, ...args: unknown[]) => void): void
}

export interface BridgeDeps {
  origin: string
  getInfo(): DesktopInfo
  /** Task 18 supplies the real quit sequence; until then an ack is simply handed on. */
  onAckBeforeQuit(): void
  /** A site-reported event, already checked against SITE_EVENTS. */
  onSiteEvent?(name: SiteEvent): void
  /** The downloaded update waiting to install, or null. */
  getAppUpdate?(): AppUpdate
  /** The member asked to restart into the waiting update (ignored by the caller when none waits). */
  onRestartToUpdate?(): void
  /** The free disk of the volume holding the app's data (cached, never rejects), or null. */
  getDiskSpace?(): Promise<DiskSpace>
  /** One piece from the app's lake mirror (src/main/lake-mirror.ts createLakeReader), or null. Absent: always null. */
  getLakePiece?(ask: LakeAsk): Promise<LakePiece | null>
  /** One symbol's index text from the app's lake index copy (src/main/lake-index.ts), or null. Absent: always null. */
  getLakeIndex?(enc: string): Promise<string | null>
  /** The page's unread alert count (already checked: 0-9999). */
  setBadge?(count: number): void
  /** Show an alert notification for the page that asked (`sender`: its web contents id). True when shown now. */
  showNotification?(n: AlertNotification, sender: number): boolean
  /** The page's recently viewed tickers (already checked: tickers only, at most six; [] = forget them). */
  setRecentSymbols?(symbols: string[]): void
}

type WithSender = { sender?: { id?: unknown } }

export function registerBridgeHandlers(ipc: IpcMainLike, deps: BridgeDeps): void {
  ipc.handle(CHANNELS.getInfo, (event) => {
    assertTrustedSender(event, deps.origin)
    return deps.getInfo()
  })
  ipc.on(CHANNELS.ackBeforeQuit, (event) => {
    try {
      assertTrustedSender(event, deps.origin)
    } catch {
      return
    }
    deps.onAckBeforeQuit()
  })
  ipc.on(CHANNELS.reportEvent, (event, name) => {
    try {
      assertTrustedSender(event, deps.origin)
    } catch {
      return
    }
    // Checked again here: the preload is not the only thing that can send on this channel.
    if (typeof name === 'string' && (SITE_EVENTS as readonly string[]).includes(name)) deps.onSiteEvent?.(name as SiteEvent)
  })
  ipc.handle(CHANNELS.getAppUpdate, (event) => {
    assertTrustedSender(event, deps.origin)
    return deps.getAppUpdate?.() ?? null
  })
  ipc.on(CHANNELS.restartToUpdate, (event) => {
    try {
      assertTrustedSender(event, deps.origin)
    } catch {
      return
    }
    deps.onRestartToUpdate?.()
  })
  ipc.handle(CHANNELS.getDiskSpace, async (event) => {
    assertTrustedSender(event, deps.origin)
    try {
      return (await deps.getDiskSpace?.()) ?? null
    } catch {
      return null
    }
  })
  ipc.handle(CHANNELS.getLakePiece, async (event, raw) => {
    assertTrustedSender(event, deps.origin)
    // checked again here: the preload is not the only thing that can send on this channel
    const ask = toLakeAsk(raw)
    if (!ask || !deps.getLakePiece) return null
    try {
      return (await deps.getLakePiece(ask)) ?? null
    } catch {
      return null
    }
  })
  ipc.on(CHANNELS.setBadge, (event, raw) => {
    try {
      assertTrustedSender(event, deps.origin)
    } catch {
      return
    }
    const n = toBadgeCount(raw)
    if (n !== null) deps.setBadge?.(n)
  })
  ipc.on(CHANNELS.setRecentSymbols, (event, raw) => {
    try {
      assertTrustedSender(event, deps.origin)
    } catch {
      return
    }
    // checked again here: the preload is not the only thing that can send on this channel
    const list = toRecentSymbols(raw)
    if (list) deps.setRecentSymbols?.(list)
  })
  ipc.handle(CHANNELS.showNotification, (event, raw) => {
    assertTrustedSender(event, deps.origin)
    // checked again here: the preload is not the only thing that can send on this channel
    const n = toAlertNotification(raw)
    const sender = (event as WithSender).sender?.id
    if (!n || !deps.showNotification || typeof sender !== 'number') return false
    try {
      return deps.showNotification(n, sender) === true
    } catch {
      return false
    }
  })
  ipc.handle(CHANNELS.getLakeIndex, async (event, raw) => {
    assertTrustedSender(event, deps.origin)
    const enc = toLakeEnc(raw)
    if (!enc || !deps.getLakeIndex) return null
    try {
      const t = await deps.getLakeIndex(enc)
      return typeof t === 'string' && t ? t : null
    } catch {
      return null
    }
  })
}
