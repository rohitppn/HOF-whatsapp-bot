import cron from 'node-cron';
import { sendTo } from '../bot.js';
import { templates } from '../templates.js';
import { MAIN_GROUP_JID, HOURLY_SLOTS, TIMEZONE } from '../config.js';

const opts = { timezone: TIMEZONE };

// Single-group model — all managers are in one group, so a "broadcast" is
// exactly one send. No-op silently if the group isn't configured yet.
function promptGroup(text) {
  if (!MAIN_GROUP_JID) return Promise.resolve();
  return sendTo(MAIN_GROUP_JID, text).catch((e) => console.error('[cron] send fail:', e.message));
}

// The ONLY thing the bot posts on its own schedule:
//   • Hourly @mention sales-reminder prompts at the times in HOURLY_SLOTS.
//
// Everything else — opening-balance prompt, late-opening nudge, grooming
// prompt, DSR prompt, daily ranking — is intentionally OFF. Add them back
// by uncommenting or restoring their cron.schedule blocks.
export function startSchedulers() {
  for (const slot of HOURLY_SLOTS) {
    cron.schedule(`${slot.minute} ${slot.hour} * * *`, () => promptGroup(templates.promptHourly(slot.hour)), opts);
  }

  const times = HOURLY_SLOTS.map((s) => `${((s.hour + 11) % 12) + 1}${s.hour >= 12 ? 'PM' : 'AM'}`).join(' / ');
  console.log(`[cron] sales-reminder slots only — ${times}`);
}
