import { CoinGeckoClient } from '@/lib/coingecko/client'
import { configureNotificationHandler, defineBackgroundTask, ensureAlertsChannel } from './background'
import {
  loadMintSet,
  loadWalletAddress,
  saveMintSet,
  SEEN_MINTS_KEY,
  WATCHED_MINTS_KEY,
} from './storage'

/**
 * Registered synchronously in global scope at app startup so Android displays
 * heads-up notifications and can execute the 15-minute background fetch even
 * when DropSieve is closed.
 */
configureNotificationHandler()
void ensureAlertsChannel().catch(() => undefined)

defineBackgroundTask(
  async () => {
    const client = CoinGeckoClient.fromEnv()
    const address = loadWalletAddress()
    return client && address ? { client, address } : null
  },
  async () => loadMintSet(SEEN_MINTS_KEY),
  async (mints) => saveMintSet(SEEN_MINTS_KEY, mints),
  async () => loadMintSet(WATCHED_MINTS_KEY),
)
