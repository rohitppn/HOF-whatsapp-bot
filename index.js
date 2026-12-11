import { isOpenClawEnabled } from './services/openclaw.js'
import { registerCoreRoutes, buildServerLogMeta } from './bot/httpRoutes.js'
import {
  ALLOWED_GROUPS,
  getStoresFromEnv,
  MANAGERS_GROUP_ID
} from './bot/storeConfig.js'
import {
  app,
  HANDLER_VERSION,
  log,
  OPENCLAW_MANAGER_ONLY,
  port,
  REMINDERS_ONLY,
  TIMEZONE
} from './bot/runtime.js'
import { createBotState } from './bot/state.js'
import { startSock } from './bot/socket.js'

// Baileys can throw from its own background work (e.g. a decrypt-retry
// request answered with "bad-request"). Nothing in our code awaits that
// promise, so Node would kill the whole bot. Log it and keep running.
process.on('unhandledRejection', (err) => {
  log.error(
    { err: err?.message || String(err), code: err?.data, stack: err?.stack?.split('\n').slice(0, 4).join(' | ') },
    'unhandled error from whatsapp library (ignored, bot keeps running)'
  )
})

const state = createBotState()

registerCoreRoutes(app, state)

log.info({ HANDLER_VERSION }, 'boot')
log.info(
  {
    LOG_LEVEL: process.env.LOG_LEVEL,
    TIMEZONE,
    ALLOWED_GROUPS,
    MANAGERS_GROUP_ID,
    STORES_COUNT: getStoresFromEnv().length,
    OPENCLAW_ENABLED: isOpenClawEnabled(),
    OPENCLAW_MANAGER_ONLY,
    REMINDERS_ONLY
  },
  'boot config'
)

app.listen(port, () => log.info(buildServerLogMeta(port), 'server on'))

startSock({ app, state }).catch(err => log.error({ err }, 'fatal error'))
