// M12: every minute, conversations a person took over but nobody answered
// within the number's auto-resume time go back to the bot (Human handoff
// page → "Bot answers again after"). Off for numbers without that setting.
import { resumeDueConversations } from '../modules/handoff/handoff.service.js';

const EVERY_MS = 60_000;

export function startAutoResumeJob({ broker, logger }) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const count = await resumeDueConversations(broker);
      if (count) logger.info({ count }, 'conversations handed back to the bot (auto-resume)');
    } catch (err) {
      logger.error({ err }, 'auto-resume job failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
