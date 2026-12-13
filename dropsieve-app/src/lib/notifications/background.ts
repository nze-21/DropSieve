import * as BackgroundFetch from 'expo-background-fetch'
import * as Notifications from 'expo-notifications'
import {
  AndroidImportance,
  AndroidNotificationPriority,
  AndroidNotificationVisibility,
} from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { CoinGeckoClient } from '@/lib/coingecko/client'
import { findNewRealDrops, mintSet, sieveHoldings } from '@/lib/sieve/sieve'
import { draftRealDropNotifications } from '@/lib/sieve/notify'

export const DROPSIEVE_BACKGROUND_TASK = 'dropsieve-check'

/** High-importance Android notification channel for real airdrop alerts. */
export const DROPSIEVE_ALERTS_CHANNEL_ID = 'dropsieve-real-drops'

/** Storage key for the mint set from the last background scan. */
export const LAST_SCAN_MINTS_KEY = 'dropsieve:last-scan-mints'

export interface BackgroundCheckDeps {
  client: CoinGeckoClient
  address: string
  /** Real mints already notified in previous scans. */
  previousMints: ReadonlySet<string>
  /** Optional mints explicitly watched for launch by the user. */
  watchedMints?: ReadonlySet<string>
  notify: (draft: { title: string; body: string; mint: string }) => Promise<void>
}

/**
 * Configure the notification handler once at module startup so Android shows
 * heads-up alerts both in foreground and when woken in the background.
 */
export function configureNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  })
}

/** Create or update the high-importance Android notification channel. */
export async function ensureAlertsChannel(): Promise<void> {
  if (typeof Notifications.setNotificationChannelAsync !== 'function') return
  await Notifications.setNotificationChannelAsync(DROPSIEVE_ALERTS_CHANNEL_ID, {
    name: 'Real Airdrops',
    description: 'High-priority alerts for verified Solana airdrops above $5 and $10K liquidity.',
    importance: AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    sound: 'default',
    enableVibrate: true,
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
  })
}

/** Schedule an immediate high-priority system notification on the DropSieve channel. */
export async function sendSystemNotification(args: {
  title: string
  body: string
  data?: Record<string, unknown>
}): Promise<void> {
  await ensureAlertsChannel()
  await Notifications.scheduleNotificationAsync({
    content: {
      title: args.title,
      body: args.body,
      data: args.data,
      sound: 'default',
      priority: AndroidNotificationPriority.HIGH,
    },
    trigger: { channelId: DROPSIEVE_ALERTS_CHANNEL_ID },
  })
}

export async function hasNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync()
    return current.status === 'granted'
  } catch {
    return false
  }
}

/**
 * One background check. Pure apart from the injected client and notify
 * callback, so it can be tested without a phone. Re-evaluates Pending and
 * watched holdings every 15 minutes; returns only the real mint set so a
 * Pending holding that later passes the sieve flips to Real and notifies.
 */
export async function runBackgroundCheck(deps: BackgroundCheckDeps): Promise<Set<string>> {
  const holdings = await deps.client.getBalances(deps.address)
  const result = sieveHoldings(holdings, undefined, deps.watchedMints)
  const newDrops = findNewRealDrops(deps.previousMints, result)
  for (const draft of draftRealDropNotifications(newDrops)) {
    await deps.notify(draft)
  }
  return mintSet(result.real)
}

/**
 * Request notification permission, ensure the high-importance Android channel
 * exists, and send a labelled confirmation notification when granted.
 * Returns true only if OS permission is actually granted.
 */
export async function scheduleBackgroundNotifications(): Promise<boolean> {
  configureNotificationHandler()
  await ensureAlertsChannel()

  const existing = await Notifications.getPermissionsAsync()
  let status = existing.status
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync()
    status = requested.status
  }
  if (status !== 'granted') {
    return false
  }

  await sendSystemNotification({
    title: 'DropSieve alerts on',
    body: 'Background checks run every 15 minutes. Only new real drops above $5 and $10K liquidity will alert you.',
    data: { kind: 'alerts-enabled' },
  })
  return true
}

export function defineBackgroundTask(
  loadClientAndAddress: () => Promise<{ client: CoinGeckoClient; address: string } | null>,
  loadPreviousMints: () => Promise<Set<string>>,
  saveMints: (mints: Set<string>) => Promise<void>,
  loadWatchedMints?: () => Promise<Set<string>>,
): void {
  TaskManager.defineTask(DROPSIEVE_BACKGROUND_TASK, async () => {
    try {
      const loaded = await loadClientAndAddress()
      if (!loaded) return BackgroundFetch.BackgroundFetchResult.NoData
      const previous = await loadPreviousMints()
      const watchedMints = loadWatchedMints ? await loadWatchedMints() : undefined
      const next = await runBackgroundCheck({
        ...loaded,
        previousMints: previous,
        watchedMints,
        notify: async (draft) => {
          await sendSystemNotification({
            title: draft.title,
            body: draft.body,
            data: { mint: draft.mint },
          })
        },
      })
      await saveMints(next)
      return BackgroundFetch.BackgroundFetchResult.NewData
    } catch {
      return BackgroundFetch.BackgroundFetchResult.Failed
    }
  })
}

export async function registerBackgroundCheck(): Promise<void> {
  await BackgroundFetch.registerTaskAsync(DROPSIEVE_BACKGROUND_TASK, {
    minimumInterval: 60 * 15,
    stopOnTerminate: false,
    startOnBoot: true,
  })
}
