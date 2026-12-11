import { runtimeModerator } from './runtime';
/** Runs every minute: the automated review of each newly queued submission, with retries. */
export const handler = async () => {
  const outcome = await runtimeModerator().moderatePending();
  if (outcome.complete || outcome.retry || outcome.failed)
    console.log(JSON.stringify({ event: 'moderation.run', ...outcome }));
  return outcome;
};
