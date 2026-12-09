import cron from 'node-cron'
import { getSheetRows } from '../services/sheets.js'
import { syncBigBillSheetFromRawMessages } from './handlers/operations.js'
import { buildDailyBigBillLeaderboardMessage } from './leaderboard.js'
import { REMINDERS_ONLY, TIMEZONE } from './runtime.js'
import { isBotPaused } from './state.js'
import {
  ALLOWED_GROUPS,
  buildStoreReminderPayload,
  canonicalStoreName,
  getActiveStores,
  getStoresFromEnv
} from './storeConfig.js'
import {
  getNowParts,
  hourBlockFromHour,
  normalizeHourLabel,
  randomGapMs,
  sleep
} from './time.js'

function buildHourlyReportedStoreSet(rows, now, stores, expectedHourBlock) {
  const reported = new Set()

  for (const row of rows.slice(1)) {
    if (row[0] !== now.date) continue

    // Use the time the report was logged (column B) to read the hour label,
    // so old rows like "2-3pm" or "3 PM" still match "2-3 PM".
    const rowHourBlock = normalizeHourLabel(row[3], row[1] || now.time)
    if (rowHourBlock !== expectedHourBlock) continue

    const rawStore = (row[2] || '').toString().trim()
    if (!rawStore) continue

    const canonical = canonicalStoreName(rawStore, stores) || rawStore
    reported.add(canonical.toLowerCase())
  }

  return reported
}

// Reminders run on the hour and ask for the slot that just ended
// (3 PM asks for "2-3 PM").
const HOURLY_REMINDER_CRON = '0 15,17,19 * * *'

export function registerScheduledJobs({ state, sendAndRemember }) {
  cron.schedule(
    HOURLY_REMINDER_CRON,
    async () => {
      if (isBotPaused(state)) return

      const allStores = getStoresFromEnv()
      const stores = getActiveStores(state)
      if (stores.length === 0) return

      const now = getNowParts()
      const currentHour = Number(now.time.split(':')[0])
      const hourBlock = hourBlockFromHour((currentHour + 23) % 24)
      const rows = await getSheetRows(process.env.HOURLY_SHEET_NAME || 'Sheet1')
      const reported = buildHourlyReportedStoreSet(rows, now, allStores, hourBlock)

      const missing = stores.filter(
        s => !reported.has((canonicalStoreName(s, allStores) || s).toLowerCase())
      )
      if (missing.length === 0) return

      const msg = buildStoreReminderPayload(
        missing,
        `please send your hourly sales report for ${hourBlock}.`
      )
      for (const group of ALLOWED_GROUPS) {
        await sendAndRemember(group, msg)
        await sleep(randomGapMs())
      }
    },
    { timezone: TIMEZONE }
  )

  if (REMINDERS_ONLY) return

  cron.schedule(
    '30 21 * * *',
    async () => {
      if (isBotPaused(state)) return

      await syncBigBillSheetFromRawMessages({ maxRows: 50 })

      const now = getNowParts()
      const leaderboardMessage = await buildDailyBigBillLeaderboardMessage(now.date)
      if (!leaderboardMessage) return

      for (const group of ALLOWED_GROUPS) {
        await sendAndRemember(group, leaderboardMessage)
        await sleep(randomGapMs())
      }
    },
    { timezone: TIMEZONE }
  )
}
