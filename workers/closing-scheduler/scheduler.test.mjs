import test from 'node:test';
import assert from 'node:assert/strict';
import {task, dispatch} from './index.mjs';

for (const [date,close] of [['2026-12-14',21],['2026-06-15',20],['2026-11-27',18],
  ['2026-12-25',null],['2026-12-13',null]]) {
  test(date, () => {
    const runs = [];
    for (let h=17; h<=23; h++) for (const m of [12,42]) {
      const plan = task(new Date(date+'T'+h+':'+m+':00Z'));
      if (plan) runs.push([h,m,plan.phase,plan.date]);
    }
    assert.deepEqual(runs, close ? [[close,12,'capture',date],[close,42,'capture',date],
      [close+1,42,'verify',date]] : []);
  });
}
test('prior session and expired calendar', () => {
  assert.deepEqual(task(new Date('2026-12-14T12:12Z')), {phase:'verify',date:'2026-12-11'});
  assert.throws(()=>task(new Date('2029-01-02T21:12Z')), /renewal/);
});
test('gates, payload and failed dispatch', async () => {
  const scheduledTime = Date.parse('2026-12-14T21:12Z');
  const env = {SCHEDULER_MODE:'capture',GH_DISPATCH_TOKEN:'fixture'};
  const call = (settings, delay=0, send=assert.fail) =>
    dispatch({scheduledTime},settings,scheduledTime+delay,send);
  assert.equal((await call({})).status,'disabled');
  assert.equal((await call({SCHEDULER_MODE:'verify'})).status,'skip');
  await assert.rejects(call(env,300000),/Stale/);
  await assert.rejects(call({SCHEDULER_MODE:'capture'}),/Missing/);
  await assert.rejects(call(env,0,()=>({status:403})),/403/);
  const result = await call(env,0,(url,init)=>{
    assert.ok(url.endsWith('/dashboard-close.yml/dispatches'));
    assert.deepEqual(JSON.parse(init.body),{ref:'main',inputs:{mode:'capture'}});
    return {status:204};
  });
  assert.equal(result.status,'dispatched');
});
