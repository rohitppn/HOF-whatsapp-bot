import cron from 'node-cron'
import { getSheetRows } from '../services/sheets.js'
import { syncBigBillSheetFromRawMessages } from './handlers/operations.js'
import { buildDailyBigBillLeaderboardMessage } from './leaderboard.js'
import { log, REMINDERS_ONLY, TIMEZONE } from './runtime.js'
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

export async function runHourlyReminder({ state, sendAndRemember }) {
  const now = getNowParts()
  const currentHour = Number(now.time.split(':')[0])
  const hourBlock = hourBlockFromHour((currentHour + 23) % 24)
  const meta = { job: 'hourly_reminder', date: now.date, slot: hourBlock }

  log.info(meta, 'hourly reminder: started')

  if (isBotPaused(state)) {
    log.info(meta, 'hourly reminder: skipped, bot is paused (STOP)')
    return
  }

  const allStores = getStoresFromEnv()
  const stores = getActiveStores(state)
  if (stores.length === 0) {
    log.warn({ ...meta, configuredStores: allStores.length }, 'hourly reminder: skipped, no active stores (check STORES variable)')
    return
  }
  if (ALLOWED_GROUPS.length === 0) {
    log.warn(meta, 'hourly reminder: skipped, no group to send to (check ALLOWED_GROUPS variable)')
    return
  }

  let rows = []
  try {
    rows = await getSheetRows(process.env.HOURLY_SHEET_NAME || 'Sheet1')
  } catch (err) {
    log.warn({ ...meta, err: err?.message }, 'hourly reminder: could not read sheet, reminding all stores')
  }
  const reported = buildHourlyReportedStoreSet(rows, now, allStores, hourBlock)

  const missing = stores.filter(
    s => !reported.has((canonicalStoreName(s, allStores) || s).toLowerCase())
  )
  if (missing.length === 0) {
    log.info({ ...meta, stores: stores.length }, 'hourly reminder: skipped, every store already reported')
    return
  }

  const msg = buildStoreReminderPayload(
    missing,
    `please send your hourly sales report for ${hourBlock}.`
  )
  const untagged = missing.length - msg.mentions.length

  let sent = 0
  for (const [i, group] of ALLOWED_GROUPS.entries()) {
    try {
      await sendAndRemember(group, msg)
      sent += 1
      log.info(
        { ...meta, group, stores: missing.length, tagged: msg.mentions.length, untagged },
        `hourly reminder sent — ${missing.length} stores, ${hourBlock}`
      )
    } catch (err) {
      log.error(
        { ...meta, group, err: err?.message, code: err?.code },
        'hourly reminder FAILED to send'
      )
    }
    if (i < ALLOWED_GROUPS.length - 1) await sleep(randomGapMs())
  }

  log.info({ ...meta, sentGroups: sent, totalGroups: ALLOWED_GROUPS.length }, 'hourly reminder: finished')
}

// startSock() runs again on every WhatsApp reconnect. Timers are created only
// once; later calls just swap in the newest connection's sender, so reminders
// are never duplicated or sent through a closed connection.
let scheduled = false
let currentSender = null

export function registerScheduledJobs({ state, sendAndRemember }) {
  currentSender = sendAndRemember
  if (scheduled) {
    log.info({ job: 'hourly_reminder' }, 'whatsapp reconnected; reminders use the new connection')
    return
  }
  scheduled = true

  const send = (...args) => currentSender(...args)

  cron.schedule(
    HOURLY_REMINDER_CRON,
    () =>
      runHourlyReminder({ state, sendAndRemember: send }).catch(err =>
        log.error({ job: 'hourly_reminder', err: err?.message }, 'hourly reminder crashed')
      ),
    { timezone: TIMEZONE }
  )
  log.info(
    { cron: HOURLY_REMINDER_CRON, timezone: TIMEZONE, groups: ALLOWED_GROUPS, stores: getStoresFromEnv().length },
    'hourly reminders scheduled for 3 PM, 5 PM, 7 PM'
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
        await send(group, leaderboardMessage)
        await sleep(randomGapMs())
      }
    },
    { timezone: TIMEZONE }
  )
}
