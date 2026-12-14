# Closing scheduler

Separate Worker, disabled by default. Leaves GitHub cron and the website intact.
Cloudflare triggers the existing main workflow at close +12 and +42 minutes,
then requests verification at +102 minutes and 12:12 UTC weekdays.
A dispatch receipt only means GitHub accepted the request. Runner outages,
queue delays, disabled jobs and provider failures can still leave gaps.
GitHub concurrency can replace pending jobs. Check the actual capture step
and evidence artifact for the expected date and matching final score and breadth.
Never fill gaps with current quotes. Renew the shared calendar before 2029.

From this directory use Node 24 and the repository Wrangler installation.

1. Run node --test scheduler.test.mjs and npx wrangler deploy --dry-run.
2. After approval deploy with npx wrangler deploy while off. Set the secret with
   npx wrangler secret put GH_DISPATCH_TOKEN using a fine-grained token limited
   to maicatrades/maicatrades with Actions write. This permission can trigger
   other workflows too. Never add database secrets here.
3. Confirm the GitHub variable DASHBOARD_CLOSING_CAPTURE_ENABLED is true.
   Enabling it also enables the existing scheduled writer independently.
   Set SCHEDULER_MODE in wrangler.toml to verify and redeploy. Inspect the next
   verification run and artifact. Verify mode skips both capture slots.
4. After review set the mode to capture and redeploy. Confirm the next close
   and morning receipts. To stop extra dispatches redeploy with off.
   This does not cancel queued jobs or disable the original GitHub schedule.
