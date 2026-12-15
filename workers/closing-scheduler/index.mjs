import { planCapture } from '../../scripts/closing-capture/core.mjs';
import { marketSession } from '../../src/lib/market-session.ts';

const endpoint = 'https://api.github.com/repos/maicatrades/maicatrades/actions/workflows/dashboard-close.yml/dispatches';

export function task(time, mode) {
  const plan = planCapture(time);
  const session = marketSession(time);
  if (time.getUTCHours() === 12 && time.getUTCMinutes() === 12 &&
      time.getUTCDay() % 6 !== 0 && plan.phase === 'verify') return plan;
  if (!session.isTradingDay) return null;
  const elapsed = session.minutes - session.closeMinutes;
  // Two opportunities with room for runner startup, then one read-only audit.
  if ([12,42].includes(elapsed) && plan.phase === 'capture') return plan;
  if (elapsed === 102 && plan.phase === 'verify') return plan;
  // During read-only rollout, repeat the audit on the next half-hour tick.
  if (mode === 'verify' && elapsed === 132 && plan.phase === 'verify') return plan;
  return null;
}

export async function dispatch(event, env, now = Date.now(), send = fetch) {
  const mode = env.SCHEDULER_MODE;
  if (!mode || mode === 'off') return {status:'disabled'};
  if (!['verify','capture'].includes(mode)) throw Error('Invalid scheduler mode');
  const planned = task(new Date(event.scheduledTime), mode);
  if (!planned || (mode === 'verify' && planned.phase !== 'verify')) return {status:'skip'};
  if (now < event.scheduledTime || now - event.scheduledTime >= 300000)
    throw Error('Stale scheduler event');
  if (!env.GH_DISPATCH_TOKEN) throw Error('Missing dispatch token');
  const response = await send(endpoint, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{
      Authorization:'Bearer ' + env.GH_DISPATCH_TOKEN,
      Accept:'application/vnd.github+json',
      'Content-Type':'application/json',
      'User-Agent':'maicatrades-closing-scheduler'
    },
    body:JSON.stringify({ref:'main', inputs:{mode:planned.phase}})
  });
  if (![200,204].includes(response.status)) throw Error('Dispatch failed HTTP ' + response.status);
  return {status:'dispatched', ...planned};
}

export default {
  async scheduled(event, env) {
    console.log(JSON.stringify(await dispatch(event, env)));
  }
};
