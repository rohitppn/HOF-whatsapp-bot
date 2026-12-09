import { TIMEZONE } from '../runtime.js'
import {
  closeAllStores,
  getStoresFromEnv,
  markStoreClosed,
  normalizeStoreName,
  reopenAllStores,
  reopenStore
} from '../storeConfig.js'
import { getNowParts } from '../time.js'

// Manager-group commands:
//   close <store>                  closed for the rest of today
//   close <store>, <store>         several at once
//   close <store> for 3 days       today plus the next 2 days
//   close all                      every store, rest of today
//   reopen <store> / reopen all
//   closed stores                  list what is closed and until when

const ADDRESS_PREFIX = /^(?:\s*@\S+[\s,:]*)+/

function stripAddress(text) {
  const body = String(text || '').trim()
  const stripped = body.replace(ADDRESS_PREFIX, '').trim()
  return { body: stripped, addressed: stripped !== body }
}

function splitTargets(raw) {
  return String(raw || '')
    .split(/\s*(?:,|&|\band\b)\s*/i)
    .map(s => s.replace(/\bstores?\b/gi, '').replace(/\btoday\b/gi, '').trim())
    .filter(Boolean)
}

function isAllTarget(raw) {
  return /^all(?:\s+(?:the\s+)?stores?)?$/i.test(String(raw || '').trim())
}

// Exact name first, then a single partial match. Ambiguous or too-short
// input is treated as not found rather than guessed.
function matchStore(input, stores) {
  const wanted = normalizeStoreName(input)
  if (wanted.length < 3) return { store: null }

  const exact = stores.find(s => normalizeStoreName(s) === wanted)
  if (exact) return { store: exact }

  const partial = stores.filter(s => {
    const name = normalizeStoreName(s)
    return name.includes(wanted) || wanted.includes(name)
  })
  if (partial.length === 1) return { store: partial[0] }
  if (partial.length > 1) return { store: null, ambiguous: partial }
  return { store: null }
}

export function parseStoreClosureCommand(text) {
  const { body, addressed } = stripAddress(text)
  if (!body) return null

  if (/^(?:list\s+|show\s+)?closed(?:\s+stores?)?\s*\??$/i.test(body)) {
    return { action: 'list', addressed }
  }

  const close = body.match(/^close\s+(.+?)(?:\s+for\s+(\d{1,2})\s*days?)?\s*[.!]?$/i)
  if (close) {
    const days = close[2] ? Math.max(1, Number(close[2])) : 1
    return { action: 'close', target: close[1].trim(), days, addressed }
  }

  const reopen = body.match(/^re-?open\s+(.+?)\s*[.!]?$/i)
  if (reopen) {
    return { action: 'reopen', target: reopen[1].trim(), addressed }
  }

  return null
}

// Hours from now until midnight (bot timezone) at the end of day N.
function hoursUntilEndOfDay(days) {
  const [h, m] = getNowParts().time.split(':').map(Number)
  const minutesLeftToday = 24 * 60 - (h * 60 + m)
  return minutesLeftToday / 60 + (days - 1) * 24
}

function formatUntil(ms) {
  // Closures end at midnight, so show the last day the store is closed.
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: 'numeric',
    month: 'short'
  }).format(new Date(ms - 60 * 1000))
}

function closedUntilText(days) {
  if (days <= 1) return 'for today'
  const until = Date.now() + hoursUntilEndOfDay(days) * 60 * 60 * 1000
  return `till end of ${formatUntil(until)}`
}

function listClosed(state, stores) {
  const now = Date.now()
  const closed = stores
    .map(store => ({
      store,
      until: state.temporaryStoreClosures.get(normalizeStoreName(store)) || 0
    }))
    .filter(entry => entry.until > now)

  if (!closed.length) return 'No stores are marked closed. All stores get reminders.'
  return (
    `Closed stores (no reminders):\n` +
    closed.map(e => `- ${e.store} (till end of ${formatUntil(e.until)})`).join('\n')
  )
}

// Returns a reply for the managers' group, or null if the message is not a
// closure command. Unknown store names only get a reply when the bot was
// addressed (@bot / mention), so ordinary chat like "close the deal" is ignored.
export function handleStoreClosureCommand({ text, state }) {
  const cmd = parseStoreClosureCommand(text)
  if (!cmd) return null

  const stores = getStoresFromEnv()

  if (cmd.action === 'list') return listClosed(state, stores)

  if (isAllTarget(cmd.target)) {
    if (cmd.action === 'close') {
      closeAllStores(state, hoursUntilEndOfDay(cmd.days))
      return `All ${stores.length} stores marked closed ${closedUntilText(cmd.days)}. No hourly reminders will go out for them.`
    }
    reopenAllStores(state)
    return 'All stores reopened. Hourly reminders are back on for every store.'
  }

  const matched = []
  const problems = []
  for (const target of splitTargets(cmd.target)) {
    const { store, ambiguous } = matchStore(target, stores)
    if (store) {
      if (!matched.includes(store)) matched.push(store)
    } else if (ambiguous) {
      problems.push(`"${target}" matches more than one store: ${ambiguous.join(', ')}`)
    } else {
      problems.push(`"${target}" is not a store I know`)
    }
  }

  if (!matched.length && !cmd.addressed) return null

  const lines = []
  if (matched.length) {
    if (cmd.action === 'close') {
      const hours = hoursUntilEndOfDay(cmd.days)
      for (const store of matched) markStoreClosed(state, store, hours)
      lines.push(
        `Marked closed ${closedUntilText(cmd.days)}: ${matched.join(', ')}. No hourly reminders for ${matched.length > 1 ? 'these stores' : 'this store'}.`
      )
    } else {
      for (const store of matched) reopenStore(state, store)
      lines.push(`Reopened: ${matched.join(', ')}. Hourly reminders are back on.`)
    }
  }
  if (problems.length) {
    lines.push(problems.join('\n'))
    lines.push(`Stores: ${stores.join(', ')}`)
  }
  return lines.join('\n\n')
}
