import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoinGeckoClient } from '@/lib/coingecko/client'
import type { Holding } from '@/lib/sieve/types'

import {
  DROPSIEVE_ALERTS_CHANNEL_ID,
  runBackgroundCheck,
  scheduleBackgroundNotifications,
} from './background'

const {
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationHandler,
  setNotificationChannelAsync,
  scheduleNotificationAsync,
} = vi.hoisted(() => ({
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  scheduleNotificationAsync: vi.fn(),
}))

vi.mock('expo-background-fetch', () => ({
  BackgroundFetchResult: { NoData: 1, NewData: 2, Failed: 3 },
  registerTaskAsync: vi.fn(),
}))
vi.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  AndroidNotificationPriority: { HIGH: 'high' },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationHandler,
  setNotificationChannelAsync,
  scheduleNotificationAsync,
}))
vi.mock('expo-task-manager', () => ({
  defineTask: vi.fn(),
}))

function makeHolding(overrides: Partial<Holding> = {}): Holding {
  return {
    mint: 'LaunchMint111111111111111111111111111111111',
    tokenAccount: null,
    symbol: 'NEW',
    name: 'New Drop',
    balanceRaw: '1000000000',
    decimals: 9,
    balanceUi: 1,
    usdValue: 0,
    liquidityUsd: null,
    priceUsd: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('runBackgroundCheck', () => {
  it('stays silent while pending, notifies when promoted to real, and does not repeat', async () => {
    const notify = vi.fn().mockResolvedValue(undefined)
    const getBalances = vi
      .fn()
      .mockResolvedValueOnce([makeHolding()])
      .mockResolvedValueOnce([makeHolding({ usdValue: 28, priceUsd: 28, liquidityUsd: 65_000 })])
      .mockResolvedValueOnce([makeHolding({ usdValue: 30, priceUsd: 30, liquidityUsd: 70_000 })])

    const client = { getBalances } as unknown as CoinGeckoClient
    const watched = new Set(['LaunchMint111111111111111111111111111111111'])

    const afterFirst = await runBackgroundCheck({
      client,
      address: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
      previousMints: new Set(),
      watchedMints: watched,
      notify,
    })
    expect(notify).not.toHaveBeenCalled()
    expect(afterFirst.size).toBe(0)

    const afterSecond = await runBackgroundCheck({
      client,
      address: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
      previousMints: afterFirst,
      watchedMints: watched,
      notify,
    })
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0].mint).toBe('LaunchMint111111111111111111111111111111111')
    expect(afterSecond.has('LaunchMint111111111111111111111111111111111')).toBe(true)

    await runBackgroundCheck({
      client,
      address: '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',
      previousMints: afterSecond,
      watchedMints: watched,
      notify,
    })
    expect(notify).toHaveBeenCalledTimes(1)
  })
})

describe('scheduleBackgroundNotifications', () => {
  it('returns false and does not send confirmation when permission is denied', async () => {
    getPermissionsAsync.mockResolvedValue({ status: 'undetermined' })
    requestPermissionsAsync.mockResolvedValue({ status: 'denied' })

    const granted = await scheduleBackgroundNotifications()
    expect(granted).toBe(false)
    expect(setNotificationChannelAsync).toHaveBeenCalledWith(
      DROPSIEVE_ALERTS_CHANNEL_ID,
      expect.objectContaining({ importance: 5 }),
    )
    expect(scheduleNotificationAsync).not.toHaveBeenCalled()
  })

  it('creates high-importance channel and sends DropSieve alerts on confirmation when granted', async () => {
    getPermissionsAsync.mockResolvedValue({ status: 'granted' })

    const granted = await scheduleBackgroundNotifications()
    expect(granted).toBe(true)
    expect(scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'DropSieve alerts on',
          priority: 'high',
        }),
        trigger: { channelId: DROPSIEVE_ALERTS_CHANNEL_ID },
      }),
    )
  })
})
