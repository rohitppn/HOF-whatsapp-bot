import { TIMEZONE } from './runtime.js'

export function getPartsFromDate(date) {
  const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })

  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })

  const dateStr = dateFormatter.format(date)
  const timeStr = timeFormatter.format(date)

  return {
    date: dateStr,
    time: timeStr.slice(0, 5),
    recordedAt: `${dateStr} ${timeStr}`
  }
}

export function getPartsFromTimestamp(tsSeconds) {
  return getPartsFromDate(new Date(Number(tsSeconds) * 1000))
}

export function hourBlockFromHour(hour24) {
  const h = Number(hour24)
  const start = h % 12 === 0 ? 12 : h % 12
  const end = (h + 1) % 12 === 0 ? 12 : (h + 1) % 12
  const suffix = h < 12 ? 'AM' : 'PM'
  return `${start}-${end} ${suffix}`
}

export function getNowParts() {
  return getPartsFromDate(new Date())
}

export function isLateOpening(timeStr) {
  const [h, m] = timeStr.split(':').map(Number)
  return h * 60 + m > 10 * 60 + 30
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function randomGapMs() {
  const min = 60 * 1000
  const max = 3 * 60 * 1000
  return Math.floor(Math.random() * (max - min + 1)) + min
}

// Reports that arrive (or are stamped) within this many minutes after the
// hour count for the slot that just ended, e.g. 3:05 PM -> "2-3 PM".
export const LATE_REPORT_GRACE_MINUTES = 20

function wrapHour(h) {
  return ((h % 24) + 24) % 24
}

function parseClock(timeStr) {
  const m = String(timeStr || '').match(/(\d{1,2}):(\d{2})/)
  if (!m) return null
  return { hour: Number(m[1]), minutes: Number(m[2]) }
}

function to24(hour12, suffix) {
  const base = hour12 % 12
  return /pm/i.test(suffix) ? base + 12 : base
}

// Hour written without AM/PM: pick the AM or PM reading closest to when the
// report was sent.
function guess24(hour, refHour) {
  if (hour > 12) return hour
  const am = hour % 12
  const pm = am + 12
  if (refHour == null || !Number.isFinite(refHour)) return hour < 8 ? pm : am
  return Math.abs(am - refHour) <= Math.abs(pm - refHour) ? am : pm
}

function slotForClock(hour24, minutes) {
  const start = minutes < LATE_REPORT_GRACE_MINUTES ? hour24 - 1 : hour24
  return hourBlockFromHour(wrapHour(start))
}

// Turns whatever a store typed as the hour ("2-3pm", "2 - 3 PM", "2 to 3",
// "3 PM", "15:00", or nothing) into one canonical label like "2-3 PM".
export function normalizeHourLabel(raw, fallbackTime) {
  const value = String(raw || '').trim()
  const ref = parseClock(fallbackTime)
  const refHour = ref ? ref.hour : null

  if (!value) {
    if (!ref) return ''
    return slotForClock(ref.hour, ref.minutes)
  }

  const range = value.match(
    /(\d{1,2})(?:[:.]\d{2})?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?:[:.]\d{2})?\s*(am|pm)?/i
  )
  if (range) {
    const startHour = Number(range[1])
    const startSuffix = range[2]
    const endHour = Number(range[3])
    const endSuffix = range[4]

    let start24
    if (endSuffix) {
      start24 = (endHour > 12 ? endHour : to24(endHour, endSuffix)) - 1
    } else if (startSuffix) {
      start24 = startHour > 12 ? startHour : to24(startHour, startSuffix)
    } else {
      start24 = guess24(endHour, refHour) - 1
    }
    return hourBlockFromHour(wrapHour(start24))
  }

  const single = value.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i)
  if (!single) return value

  const hour = Number(single[1])
  const minutes = single[2] != null ? Number(single[2]) : 0
  const suffix = single[3]
  if (hour > 23 || minutes > 59) return value

  const hour24 = suffix && hour <= 12 ? to24(hour, suffix) : guess24(hour, refHour)
  return slotForClock(hour24, minutes)
}
