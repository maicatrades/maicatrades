"use client";

import Link from "next/link";
import { ArrowRight, ListChecks } from "lucide-react";

import { formatEasternQuote } from "@/lib/market-session";
import { watchlistStatusStyles, type WatchlistDisplayStatus as Status } from "@/lib/watchlist-status";

type WatchlistItem = {
  symbol: string;
  price: string;
  change: string;
  status: Status;
  note?: string;
  quoteTime?: number;
};

type WatchlistProps = {
  items: WatchlistItem[];
  warning?: string | null;
};

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-slate-800 bg-[#09131d] shadow-[0_10px_30px_rgba(0,0,0,0.16)] ${className}`}
    >
      {children}
    </section>
  );
}

function CardTitle({
  icon: Icon,
  children,
}: {
  icon?: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
      <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-blue-400">
        {Icon && <Icon size={17} />}
        {children}
      </div>

      <div className="flex items-center gap-2 text-sm text-blue-400">
        <span>View All</span>

        <ArrowRight
          size={16}
          className="transition group-hover:translate-x-1"
        />
      </div>
    </div>
  );
}

function ChangeText({ value }: { value: string }) {
  const numericValue = Number(
    value.replace("%", "").replace("+", ""),
  );

  const positive = numericValue > 0;
  const negative = numericValue < 0;

  const textColor = positive
    ? "text-emerald-400"
    : negative
      ? "text-red-400"
      : "text-slate-400";

  return (
    <span className={`font-medium ${textColor}`}>
      {value}
    </span>
  );
}

function StatusBadge({
  status,
  note,
}: {
  status: Status;
  note?: string;
}) {
  return (
    <span
      title={note}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${watchlistStatusStyles[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />

      {status}
    </span>
  );
}

export default function Watchlist({
  items,
  warning,
}: WatchlistProps) {
  return (
    <Link
      href="/markets/watchlist"
      aria-label="View full watchlist"
      className="group block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
    >
      <Card className="h-full overflow-hidden transition duration-200 group-hover:-translate-y-1 group-hover:border-blue-500/60 group-hover:shadow-[0_16px_40px_rgba(0,0,0,0.28)]">
        <CardTitle icon={ListChecks}>
          My Watchlist
        </CardTitle>
        <p className="px-4 pt-3 text-xs text-slate-400">Swing setup: 20/160-day SMAs and momentum. Pulse uses separate session/backdrop conditions.</p>

        {warning && <p role="status" className="px-4 pt-2 text-xs text-amber-300">{warning}</p>}
        <div className="overflow-x-auto p-4">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No watchlist data is currently available.
            </div>
          ) : (
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="pb-3 font-normal">
                    Symbol
                  </th>

                  <th className="pb-3 font-normal">
                    Price
                  </th>

                  <th className="pb-3 font-normal">
                    Regular Change
                  </th>

                  <th className="pb-3 font-normal">
                    Swing Setup
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-800">
                {items.map((stock) => (
                  <tr
                    key={stock.symbol}
                    title={stock.note}
                    className="transition hover:bg-slate-800/30"
                  >
                    <td className="py-3 font-semibold text-white">
                      {stock.symbol}
                      <p className="mt-1 text-[10px] font-normal text-slate-500">{formatEasternQuote(stock.quoteTime)}</p>
                    </td>

                    <td className="py-3 text-slate-300">
                      {stock.price}
                    </td>

                    <td className="py-3">
                      <ChangeText value={stock.change} />
                    </td>

                    <td className="py-3">
                      <StatusBadge
                        status={stock.status}
                        note={stock.note}
                      />
                      {stock.status === "Weak" && stock.note && (
                        <p className="mt-1 max-w-[190px] text-[11px] leading-4 text-slate-400">{stock.note}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 px-4 py-4 text-sm font-medium text-blue-400">
          <span>Manage Watchlist</span>

          <ArrowRight
            size={15}
            className="transition group-hover:translate-x-1"
          />
        </div>
      </Card>
    </Link>
  );
}