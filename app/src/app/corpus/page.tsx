"use client";

import Link from "next/link";

import { useEffect, useMemo, useState } from "react";
import { Notes } from "@/components/Notes";
import { Transcript } from "@/components/Transcript";

// ---- types mirroring /api/corpus ----
interface Summary {
  id: string;
  title: string;
  date: string;
  attendees: number;
  attendeeNames: string[];
  organizations: string[];
  notesTokens: number;
  transcriptTokens: number;
  hasTranscript: boolean;
  tags: string[];
}
interface Bar {
  label: string;
  count: number;
}
interface NotesBar extends Bar {
  lo: number;
  hi: number | null;
}
// A clickable facet that narrows the meeting list. `key` dedupes/toggles it.
type Filter =
  | { kind: "person"; key: string; label: string }
  | { kind: "organization"; key: string; label: string }
  | { kind: "notes"; key: string; label: string; lo: number; hi: number | null };
interface Stats {
  meetings: number;
  withTranscript: number;
  dateRange: { from: string; to: string } | null;
  totalTokens: number;
  people: number;
  organizations: number;
  hubs: string[];
  months: { month: string; count: number }[];
  notesHist: NotesBar[];
  topPeople: Bar[];
  topOrganizations: Bar[];
}
interface Detail {
  id: string;
  title: string;
  date: string;
  attendees: { name: string; email?: string | null; organization?: string | null; role?: string | null }[];
  organizations: string[];
  tags: string[];
  notes: string;
  transcript: string | null;
}

const fmtDate = (iso: string) => (iso ? iso.slice(0, 10) : "—");
const fmtNum = (n: number) => n.toLocaleString();

// A tiny horizontal bar — width relative to the row's max.
function BarRow({
  label,
  count,
  max,
  sub,
  onClick,
  active,
}: {
  label: string;
  count: number;
  max: number;
  sub?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-xs ${
        onClick ? "cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800" : "cursor-default"
      } ${active ? "bg-indigo-50 dark:bg-indigo-500/15" : ""}`}
    >
      <div
        className={`w-32 shrink-0 truncate ${active ? "font-medium text-indigo-700 dark:text-indigo-300" : "text-neutral-600 dark:text-neutral-300"}`}
        title={label}
      >
        {label}
        {sub && <span className="ml-1 text-neutral-400 dark:text-neutral-500">{sub}</span>}
      </div>
      <div className="h-3.5 flex-1 rounded bg-neutral-100 dark:bg-neutral-800">
        <div
          className={`h-3.5 rounded ${active ? "bg-indigo-500 dark:bg-indigo-300" : "bg-indigo-600 dark:bg-indigo-400"}`}
          style={{ width: `${max ? (count / max) * 100 : 0}%` }}
        />
      </div>
      <div className="w-10 shrink-0 text-right tabular-nums text-neutral-500 dark:text-neutral-400">{count}</div>
    </button>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800/50">
      <div className="text-lg font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{value}</div>
      <div className="text-xs text-neutral-500 dark:text-neutral-400">{label}</div>
    </div>
  );
}

export default function CorpusPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [meetings, setMeetings] = useState<Summary[]>([]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"date" | "notes" | "transcript" | "title">("date");
  const [onlyTranscript, setOnlyTranscript] = useState(false);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [tab, setTab] = useState<"notes" | "transcript">("notes");

  // Set a facet filter; clicking the active one again clears it (toggle).
  const applyFilter = (f: Filter) => setFilter((cur) => (cur?.key === f.key ? null : f));

  useEffect(() => {
    fetch("/api/corpus")
      .then((r) => r.json())
      .then((d) => {
        setStats(d.stats);
        setMeetings(d.meetings);
      });
  }, []);

  useEffect(() => {
    if (!selected) return;
    setDetail(null);
    setTab("notes");
    fetch(`/api/corpus/meeting?id=${selected}`)
      .then((r) => r.json())
      .then(setDetail);
  }, [selected]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let rows = meetings;
    if (needle) {
      rows = rows.filter(
        (m) =>
          m.title.toLowerCase().includes(needle) ||
          m.attendeeNames.some((a) => a.toLowerCase().includes(needle)) ||
          m.organizations.some((c) => c.toLowerCase().includes(needle)),
      );
    }
    if (onlyTranscript) rows = rows.filter((m) => m.hasTranscript);
    if (filter) {
      rows = rows.filter((m) => {
        if (filter.kind === "person")
          return m.attendeeNames.includes(filter.label);
        if (filter.kind === "organization") return m.organizations.includes(filter.label);
        return m.notesTokens >= filter.lo && (filter.hi === null || m.notesTokens < filter.hi);
      });
    }
    const sorted = [...rows];
    sorted.sort((a, b) => {
      if (sort === "date") return (b.date || "").localeCompare(a.date || "");
      if (sort === "notes") return b.notesTokens - a.notesTokens;
      if (sort === "transcript") return b.transcriptTokens - a.transcriptTokens;
      return a.title.localeCompare(b.title);
    });
    return sorted;
  }, [meetings, q, sort, onlyTranscript, filter]);

  const monthMax = stats ? Math.max(...stats.months.map((m) => m.count)) : 0;
  const histMax = stats ? Math.max(...stats.notesHist.map((b) => b.count)) : 0;
  const peopleMax = stats ? Math.max(...stats.topPeople.map((b) => b.count)) : 0;
  const compMax = stats ? Math.max(...stats.topOrganizations.map((b) => b.count)) : 0;

  return (
    <div className="flex h-screen flex-col bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      {/* header */}
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-3 dark:border-neutral-800 dark:bg-neutral-900">
        <div>
          <h1 className="text-base font-semibold">Corpus Explorer</h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Flick through the meetings the agent retrieves over.
          </p>
        </div>
        <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100">
          ← Back to chat
        </Link>
      </header>

      {!stats ? (
        <div className="flex flex-1 items-center justify-center text-neutral-400">Loading corpus…</div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* LEFT: stats dashboard */}
          <aside className="scroll-thin w-80 shrink-0 space-y-4 overflow-y-auto border-r border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
            <div className="grid grid-cols-2 gap-2">
              <StatCard label="meetings" value={fmtNum(stats.meetings)} />
              <StatCard
                label="with transcript"
                value={`${Math.round((stats.withTranscript / stats.meetings) * 100)}%`}
              />
              <StatCard label="people" value={fmtNum(stats.people)} />
              <StatCard label="organisations" value={fmtNum(stats.organizations)} />
              <StatCard label="≈ tokens" value={`${(stats.totalTokens / 1e6).toFixed(1)}M`} />
              <StatCard
                label="span"
                value={stats.dateRange ? `${stats.dateRange.from.slice(0, 7)}→${stats.dateRange.to.slice(2, 7)}` : "—"}
              />
            </div>

            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
                Meetings per month
              </h2>
              <div className="flex h-24 items-end gap-px">
                {stats.months.map((m) => (
                  <div
                    key={m.month}
                    className="flex-1 rounded-t bg-indigo-300 hover:bg-indigo-600 dark:bg-indigo-500/60 dark:hover:bg-indigo-400"
                    style={{ height: `${monthMax ? (m.count / monthMax) * 100 : 0}%` }}
                    title={`${m.month}: ${m.count}`}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-neutral-400 dark:text-neutral-500">
                <span>{stats.months[0]?.month}</span>
                <span>{stats.months[stats.months.length - 1]?.month}</span>
              </div>
            </section>

            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
                Notes length (tokens)
              </h2>
              <div className="space-y-1">
                {stats.notesHist.map((b) => {
                  const key = `notes:${b.lo}`;
                  return (
                    <BarRow
                      key={b.label}
                      label={`${b.label} tok`}
                      count={b.count}
                      max={histMax}
                      active={filter?.key === key}
                      onClick={() =>
                        applyFilter({ kind: "notes", key, label: `notes ${b.label} tok`, lo: b.lo, hi: b.hi })
                      }
                    />
                  );
                })}
              </div>
            </section>

            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
                Top people
              </h2>
              <div className="space-y-1">
                {stats.topPeople.map((b) => (
                  <BarRow
                    key={b.label}
                    label={b.label}
                    count={b.count}
                    max={peopleMax}
                    active={filter?.key === `person:${b.label}`}
                    onClick={() => applyFilter({ kind: "person", key: `person:${b.label}`, label: b.label })}
                  />
                ))}
              </div>
            </section>

            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
                Top organisations
              </h2>
              <div className="space-y-1">
                {stats.topOrganizations.map((b) => (
                  <BarRow
                    key={b.label}
                    label={b.label}
                    count={b.count}
                    max={compMax}
                    active={filter?.key === `organization:${b.label}`}
                    onClick={() => applyFilter({ kind: "organization", key: `organization:${b.label}`, label: b.label })}
                  />
                ))}
              </div>
              {stats.hubs.length > 0 && (
                <p className="mt-2 text-[10px] text-neutral-400 dark:text-neutral-500">
                  Hidden as a hub (in more than half of all meetings): {stats.hubs.join(", ")}
                </p>
              )}
            </section>
          </aside>

          {/* MIDDLE: meeting list */}
          <section className="flex w-96 shrink-0 flex-col border-r border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
            <div className="space-y-2 border-b border-neutral-200 p-3 dark:border-neutral-800">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search title / person / organisation…"
                className="w-full rounded-lg border border-neutral-200 px-3 py-1.5 text-sm focus:border-neutral-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:focus:border-neutral-500"
              />
              <div className="flex items-center justify-between text-xs">
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as typeof sort)}
                  className="rounded border border-neutral-200 px-1.5 py-1 text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                >
                  <option value="date">Newest</option>
                  <option value="notes">Longest notes</option>
                  <option value="transcript">Longest transcript</option>
                  <option value="title">Title A–Z</option>
                </select>
                <label className="flex items-center gap-1 text-neutral-500 dark:text-neutral-400">
                  <input
                    type="checkbox"
                    checked={onlyTranscript}
                    onChange={(e) => setOnlyTranscript(e.target.checked)}
                  />
                  has transcript
                </label>
                <span className="text-neutral-400 dark:text-neutral-500">{filtered.length}</span>
              </div>
              {filter && (
                <button
                  onClick={() => setFilter(null)}
                  className="flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-xs text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:hover:bg-indigo-500/30"
                  title="Clear filter"
                >
                  <span className="text-neutral-500 dark:text-neutral-400">
                    {filter.kind === "person" ? "person" : filter.kind === "organization" ? "organisation" : "length"}:
                  </span>
                  {filter.label.replace(/^notes /, "")}
                  <span className="font-semibold">×</span>
                </button>
              )}
            </div>
            <div className="scroll-thin flex-1 overflow-y-auto">
              {filtered.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelected(m.id)}
                  className={`block w-full border-b border-neutral-100 px-3 py-2 text-left hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800/50 ${
                    selected === m.id ? "bg-neutral-100 dark:bg-neutral-800" : ""
                  }`}
                >
                  <div className="truncate text-sm font-medium text-neutral-800 dark:text-neutral-100">{m.title}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-neutral-400 dark:text-neutral-500">
                    <span>{fmtDate(m.date)}</span>
                    {m.tags.length > 0 && <span className="truncate">· {m.tags.join(", ")}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                      {m.notesTokens} note tok
                    </span>
                    {m.hasTranscript ? (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                        {fmtNum(m.transcriptTokens)} tx
                      </span>
                    ) : (
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">no tx</span>
                    )}
                    {m.organizations.slice(0, 2).map((c) => (
                      <span key={c} className="rounded bg-neutral-100 px-1.5 py-0.5 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                        {c}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* RIGHT: detail */}
          <section className="scroll-thin flex-1 overflow-y-auto bg-neutral-50 dark:bg-neutral-950">
            {!selected ? (
              <div className="flex h-full items-center justify-center text-neutral-400 dark:text-neutral-500">
                Select a meeting to read its notes &amp; transcript.
              </div>
            ) : !detail ? (
              <div className="flex h-full items-center justify-center text-neutral-400 dark:text-neutral-500">Loading…</div>
            ) : (
              <div className="mx-auto max-w-3xl p-6">
                <h2 className="text-xl font-semibold">{detail.title}</h2>
                <div className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                  {fmtDate(detail.date)}
                  {detail.tags.length > 0 && <>{" · "}{detail.tags.join(", ")}</>}
                </div>

                {(detail.attendees.length > 0 || detail.organizations.length > 0) && (
                  <div className="mt-3 flex flex-wrap gap-1 text-xs">
                    {detail.organizations.map((c) => (
                      <button
                        key={c}
                        onClick={() => applyFilter({ kind: "organization", key: `organization:${c}`, label: c })}
                        className="rounded-full bg-neutral-200 px-2 py-0.5 text-neutral-700 hover:bg-indigo-200 hover:text-indigo-800 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-indigo-500/30 dark:hover:text-indigo-200"
                        title={`Filter by ${c}`}
                      >
                        {c}
                      </button>
                    ))}
                    {detail.attendees.map((a, i) => (
                      <button
                        key={i}
                        onClick={() => applyFilter({ kind: "person", key: `person:${a.name}`, label: a.name })}
                        className="rounded-full bg-white px-2 py-0.5 text-neutral-500 ring-1 ring-neutral-200 hover:bg-indigo-50 hover:text-indigo-700 hover:ring-indigo-300 dark:bg-neutral-800 dark:text-neutral-400 dark:ring-neutral-700 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                        title={`Filter by ${a.name}`}
                      >
                        {a.name}
                      </button>
                    ))}
                  </div>
                )}

                {/* tabs */}
                <div className="mt-5 flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
                  <button
                    onClick={() => setTab("notes")}
                    className={`px-3 py-1.5 text-sm ${tab === "notes" ? "border-b-2 border-neutral-900 font-medium dark:border-neutral-100" : "text-neutral-500 dark:text-neutral-400"}`}
                  >
                    Notes
                  </button>
                  <button
                    onClick={() => detail.transcript && setTab("transcript")}
                    disabled={!detail.transcript}
                    className={`px-3 py-1.5 text-sm ${
                      tab === "transcript" ? "border-b-2 border-neutral-900 font-medium dark:border-neutral-100" : "text-neutral-500 dark:text-neutral-400"
                    } ${!detail.transcript ? "cursor-not-allowed opacity-40" : ""}`}
                  >
                    Transcript {detail.transcript ? "" : "(none)"}
                  </button>
                </div>

                {tab === "notes" ? (
                  <div className="mt-4">
                    <Notes text={detail.notes} />
                  </div>
                ) : (
                  <div className="mt-4">
                    <Transcript text={detail.transcript ?? ""} />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
