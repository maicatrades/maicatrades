import Link from "next/link";
import { redirect } from "next/navigation";
import { readMtrResearch } from "@/lib/mtr-research";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const easternTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function showTime(value: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? `${easternTime.format(new Date(value))} ET`
    : "Unavailable";
}

export default async function MtrResearchPage() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect("/login?next=%2Fpro%2Fmtr");

  const research = await readMtrResearch();

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-10 text-slate-100">
      <div className="mx-auto max-w-5xl space-y-8">
        <Link href="/pro" className="text-sm text-sky-300 hover:underline">Back to Pro</Link>
        <h1 className="text-3xl font-semibold">MTR Research</h1>
        {!research ? (
          <p role="status">The private research log is currently unavailable.</p>
        ) : (
          <>
            <dl className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900 p-5 sm:grid-cols-3">
              <div>
                <dt className="text-sm text-slate-400">Latest published session</dt>
                <dd>{research.lastSession ?? "No published session"}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-400">Latest scan attempt</dt>
                <dd>{showTime(research.attemptedAt)}</dd>
                <dd>{research.scanState === "failed" ? "Failed" : research.scanState === "success" ? "Succeeded" : "Status unavailable"}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-400">Last successful automated scan</dt>
                <dd>{showTime(research.lastSuccessAt)}</dd>
              </div>
            </dl>
            {research.scanState === "failed" && (
              <p className="text-amber-300">The latest scan attempt failed. Signal data below comes from the published journal.</p>
            )}
            {research.missedEntryWindow ? (
              <p>The latest published session missed the entry window. Its candidates were excluded from the forward signal log.</p>
            ) : research.loggedCount !== null && (
              <p>New forward signals in the latest published session: {research.loggedCount}</p>
            )}
            <section aria-labelledby="mtr-signals" className="space-y-3">
              <h2 id="mtr-signals" className="text-xl font-semibold">Forward research signals</h2>
              {research.signals.length === 0 ? (
                <p>No forward signals have been published.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full whitespace-nowrap text-left text-sm">
                    <thead className="bg-slate-900 text-slate-300">
                      <tr>
                        {["Symbol", "Signal date", "Support", "Planned stop", "Status"].map(label => (
                          <th key={label} scope="col" className="px-4 py-3">{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {research.signals.map(signal => (
                        <tr key={signal.id} className="border-t border-slate-800">
                          <th scope="row" className="px-4 py-3">{signal.symbol}</th>
                          <td className="px-4 py-3">{signal.signalDate}</td>
                          <td className="px-4 py-3">{dollars.format(signal.support)}</td>
                          <td className="px-4 py-3">{dollars.format(signal.stop)}</td>
                          <td className="px-4 py-3 capitalize">{signal.status.replaceAll("_", " ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
