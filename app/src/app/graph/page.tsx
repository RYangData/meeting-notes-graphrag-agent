"use client";

import Link from "next/link";

import { useEffect, useMemo, useRef, useState } from "react";

interface GNode { id: string; type: string; label: string; meetingCount: number; description: string; }
interface GEdge { source: string; target: string; rel: string; }
interface GraphData { nodes: GNode[]; edges: GEdge[]; stats: { totalNodes: number; totalEdges: number; typeCounts: Record<string, number>; relCounts: Record<string, number> }; }

// 3D-force-graph node/link shapes (the lib mutates these with x/y/z + the
// resolved source/target objects after layout).
interface FNode extends GNode { val: number; x?: number; y?: number; z?: number; }
interface FLink { source: string | FNode; target: string | FNode; rel: string; }

// Vivid palette tuned for a dark 3D canvas, hues spaced apart so the default schema's types stay
// distinct. Types from a custom schema get a stable colour from the fallback palette.
const TYPE_COLORS: Record<string, string> = {
  Person: "#3b82f6",       // blue
  Organization: "#22d3ee", // cyan
  Topic: "#fbbf24",        // amber
  Project: "#34d399",      // emerald
  Team: "#c084fc",         // violet
  Customer: "#a3e635",     // lime
  Decision: "#f87171",     // red
  ActionItem: "#f472b6",   // pink
};
const FALLBACK = ["#fb923c", "#2dd4bf", "#818cf8", "#facc15", "#e879f9", "#94a3b8"];
function typeColor(t: string): string {
  if (TYPE_COLORS[t]) return TYPE_COLORS[t];
  let h = 0;
  for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}
const DIM = "#39414f"; // dimmed node color on dark bg

const TOP_N = 500;
const linkId = (l: FLink) => `${typeof l.source === "string" ? l.source : l.source.id}__${typeof l.target === "string" ? l.target : l.target.id}`;
const endId = (e: string | FNode) => (typeof e === "string" ? e : e.id);

export default function GraphPage() {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fgRef = useRef<any>(null);
  const allNodesRef = useRef<FNode[]>([]);
  const allLinksRef = useRef<FLink[]>([]);
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const topSetRef = useRef<Set<string>>(new Set());
  // mutable highlight state read by the color/width accessors each frame
  const hlNodes = useRef<Set<string>>(new Set());
  const hlLinks = useRef<Set<string>>(new Set());
  const searchRef = useRef<string>("");
  const focusRef = useRef<string | null>(null);

  const [data, setData] = useState<GraphData | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [hover, setHover] = useState<GNode | null>(null);
  const [focusInfo, setFocusInfo] = useState<{ node: GNode; neighbors: { label: string; type: string; rel: string }[] } | null>(null);
  const [search, setSearch] = useState("");
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [topOnly, setTopOnly] = useState(true);
  const [spin, setSpin] = useState(false);
  const [status, setStatus] = useState<"loading" | "layout" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");

  useEffect(() => {
    fetch("/api/graph").then((r) => r.json()).then((d: GraphData) => {
      setData(d);
      const init: Record<string, boolean> = {};
      Object.keys(d.stats.typeCounts).forEach((t) => (init[t] = t !== "Decision" && t !== "ActionItem"));
      setActive(init);
    }).catch((e) => { setStatus("error"); setErrMsg("Failed to load /api/graph: " + String(e)); });
  }, []);

  // Build the 3D force graph once data is loaded. three.js touches WebGL/window
  // globals → dynamic import inside the effect (client-only) to avoid Next SSR.
  useEffect(() => {
    if (!data || !containerRef.current) return;
    setStatus("layout");
    let cancelled = false;
    let fg: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any

    (async () => {
      // Cast to any: we drive the fluent API with our own FNode/FLink shapes,
      // which are wider than the lib's base NodeObject/LinkObject.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ForceGraph3D = (await import("3d-force-graph")).default as any;
      if (cancelled || !containerRef.current) return;

      // Source-of-truth node/link arrays (3d-force-graph mutates copies in place).
      const nodes: FNode[] = data.nodes.map((n) => ({ ...n, val: Math.pow(Math.max(1, n.meetingCount), 1.5) }));
      const nodeIds = new Set(nodes.map((n) => n.id));
      const links: FLink[] = data.edges
        .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
        .map((e) => ({ source: e.source, target: e.target, rel: e.rel }));
      allNodesRef.current = nodes;
      allLinksRef.current = links;

      // Adjacency + degree.
      const adj = new Map<string, Set<string>>();
      const deg = new Map<string, number>();
      for (const n of nodes) adj.set(n.id, new Set());
      for (const l of links) {
        const s = l.source as string, t = l.target as string;
        adj.get(s)!.add(t); adj.get(t)!.add(s);
        deg.set(s, (deg.get(s) || 0) + 1); deg.set(t, (deg.get(t) || 0) + 1);
      }
      adjRef.current = adj;
      topSetRef.current = new Set([...nodes].sort((a, b) => (deg.get(b.id) || 0) - (deg.get(a.id) || 0)).slice(0, TOP_N).map((n) => n.id));

      try {
        fg = new ForceGraph3D(containerRef.current!, { controlType: "trackball" })
          .backgroundColor("#0b0e14")
          .showNavInfo(false)
          .nodeRelSize(1.5)
          .nodeVal((n: FNode) => n.val)
          .nodeColor((n: FNode) => nodeColor(n))
          .nodeLabel((n: FNode) => `<div style="font:600 12px ui-sans-serif,system-ui;color:#e8eaf0;background:#11151f;border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:4px 8px;max-width:240px">${escapeHtml(n.label)}<div style="color:${typeColor(n.type)};font-weight:400;margin-top:2px">${n.type} · ${n.meetingCount} meetings</div></div>`)
          .nodeOpacity(0.92)
          .nodeResolution(10)
          .linkColor((l: FLink) => (hlLinks.current.has(linkId(l)) ? "rgba(129,140,248,0.75)" : "rgba(148,163,184,0.12)"))
          .linkWidth((l: FLink) => (hlLinks.current.has(linkId(l)) ? 1.4 : 0.4))
          .linkOpacity(0.4)
          .warmupTicks(40)
          .cooldownTicks(120)
          .onNodeHover((n: FNode | null) => {
            if (focusRef.current) return; // focus locked → don't override on hover
            applyHighlightFor(n ? n.id : null);
            setHover(n ? { id: n.id, type: n.type, label: n.label, meetingCount: n.meetingCount, description: n.description } : null);
          })
          .onNodeClick((n: FNode) => focusNode(n))
          .onBackgroundClick(() => clearFocus());

        fg.onEngineStop(() => { if (!cancelled) setStatus("ready"); });
      } catch (e) { setStatus("error"); setErrMsg("WebGL / 3D renderer failed to initialize: " + String(e)); return; }

      fgRef.current = fg;
      applyFilters(); // sets the initial visible graphData
      // Ready fallback in case the engine never emits a stop (e.g. show-all).
      setTimeout(() => { if (!cancelled) setStatus("ready"); }, 2500);
    })();

    return () => {
      cancelled = true;
      try { fg?._destructor?.(); } catch { /* noop */ }
      if (containerRef.current) containerRef.current.innerHTML = "";
      fgRef.current = null;
    };
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- helpers (read refs, drive the live instance) ---

  const nodeColor = (n: FNode) => {
    const q = searchRef.current;
    if (q.length >= 2) return n.label.toLowerCase().includes(q) ? typeColor(n.type) : DIM;
    if (hlNodes.current.size) return hlNodes.current.has(n.id) ? typeColor(n.type) : DIM;
    return typeColor(n.type);
  };

  // Reassigning accessors to themselves forces 3d-force-graph to re-evaluate them.
  const refreshStyles = () => {
    const fg = fgRef.current; if (!fg) return;
    fg.nodeColor(fg.nodeColor()).linkColor(fg.linkColor()).linkWidth(fg.linkWidth());
  };

  const applyHighlightFor = (id: string | null) => {
    hlNodes.current.clear(); hlLinks.current.clear();
    if (id) {
      hlNodes.current.add(id);
      const nbrs = adjRef.current.get(id);
      if (nbrs) for (const nb of nbrs) { hlNodes.current.add(nb); hlLinks.current.add(`${id}__${nb}`); hlLinks.current.add(`${nb}__${id}`); }
    }
    refreshStyles();
  };

  const focusNode = (n: FNode) => {
    focusRef.current = n.id;
    applyHighlightFor(n.id);
    const adj = adjRef.current.get(n.id) || new Set<string>();
    const byId = new Map(allNodesRef.current.map((x) => [x.id, x]));
    const relOf = (a: string, b: string) => allLinksRef.current.find((l) => (endId(l.source) === a && endId(l.target) === b) || (endId(l.source) === b && endId(l.target) === a))?.rel || "";
    const neighbors = [...adj].map((id) => { const x = byId.get(id)!; return { label: x.label, type: x.type, rel: relOf(n.id, id) }; })
      .sort((a, b) => a.type.localeCompare(b.type)).slice(0, 30);
    setFocusInfo({ node: { id: n.id, type: n.type, label: n.label, meetingCount: n.meetingCount, description: n.description }, neighbors });
    // Fly the camera in to look at the node.
    const fg = fgRef.current;
    if (fg && n.x !== undefined) {
      const dist = 90, hyp = Math.hypot(n.x!, n.y!, n.z!) || 1, r = 1 + dist / hyp;
      fg.cameraPosition({ x: n.x! * r, y: n.y! * r, z: n.z! * r }, { x: n.x!, y: n.y!, z: n.z! }, 1200);
    }
  };

  const clearFocus = () => {
    focusRef.current = null; setFocusInfo(null);
    applyHighlightFor(null); setHover(null);
  };

  // Build the visible subset from active types + top-N toggle, and feed it in.
  const applyFilters = () => {
    const fg = fgRef.current; if (!fg) return;
    const activeSet = new Set(Object.keys(active).filter((t) => active[t]));
    const topOk = (id: string) => !topOnly || topSetRef.current.has(id);
    const vis = allNodesRef.current.filter((n) => activeSet.has(n.type) && topOk(n.id));
    const visIds = new Set(vis.map((n) => n.id));
    const visLinks = allLinksRef.current.filter((l) => visIds.has(l.source as string) && visIds.has(l.target as string));
    clearFocus();
    fg.graphData({ nodes: vis, links: visLinks });
  };

  useEffect(() => { applyFilters(); }, [active, topOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-spin toggle: rotate the camera around the scene center each frame.
  useEffect(() => {
    if (!spin) return;
    let raf = 0; let last = 0;
    const loop = (t: number) => {
      const fg = fgRef.current;
      if (fg) {
        const dt = last ? (t - last) / 1000 : 0; last = t;
        const p = fg.cameraPosition();
        const ang = 0.25 * dt; // rad/s
        const cos = Math.cos(ang), sin = Math.sin(ang);
        fg.cameraPosition({ x: p.x * cos - p.z * sin, z: p.x * sin + p.z * cos });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [spin]);

  // Debounced search: highlight matches, dim others, fly to fit; show count.
  useEffect(() => {
    const t = setTimeout(() => {
      const q = search.trim().toLowerCase();
      searchRef.current = q;
      const fg = fgRef.current; if (!fg) { return; }
      if (q.length >= 2) {
        const activeSet = new Set(Object.keys(active).filter((tt) => active[tt]));
        const matches = allNodesRef.current.filter((n) => activeSet.has(n.type) && n.label.toLowerCase().includes(q) && n.x !== undefined);
        setMatchCount(matches.length);
        if (matches.length) {
          const c = matches.reduce((a, n) => ({ x: a.x + n.x!, y: a.y + n.y!, z: a.z + n.z! }), { x: 0, y: 0, z: 0 });
          const cx = c.x / matches.length, cy = c.y / matches.length, cz = c.z / matches.length;
          const hyp = Math.hypot(cx, cy, cz) || 1, r = 1 + (matches.length === 1 ? 90 : 240) / hyp;
          fg.cameraPosition({ x: cx * r, y: cy * r, z: cz * r }, { x: cx, y: cy, z: cz }, 1000);
        }
      } else { setMatchCount(null); }
      refreshStyles();
    }, 250);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const types = useMemo(() => data ? Object.entries(data.stats.typeCounts).sort((a, b) => b[1] - a[1]) : [], [data]);
  const allOn = types.length > 0 && types.every(([t]) => active[t]);
  const setAll = (v: boolean) => setActive(Object.fromEntries(types.map(([t]) => [t, v])));

  return (
    <div className="flex h-screen flex-col bg-[#0b0e14] text-neutral-200">
      <header className="flex items-center gap-4 border-b border-white/10 bg-[#11151f] px-5 py-3">
        <Link href="/" className="text-sm text-neutral-400 hover:text-white">← Chat</Link>
        <h1 className="text-base font-semibold text-white">Knowledge Graph</h1>
        <span className="hidden text-xs text-neutral-500 sm:inline">
          {data ? `${data.stats.totalNodes.toLocaleString()} nodes · ${data.stats.totalEdges.toLocaleString()} relationships` : "loading…"}
        </span>
        {data && (
          <button
            onClick={() => setTopOnly((v) => !v)}
            title={topOnly ? `Showing the ${TOP_N} most-connected entities — click to render all ${data.stats.totalNodes.toLocaleString()}` : `Showing all ${data.stats.totalNodes.toLocaleString()} entities — click for the calmer top-${TOP_N} hub view`}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-neutral-300 hover:border-indigo-400 hover:text-white"
          >
            {topOnly ? `Top ${TOP_N} hubs` : `All ${data.stats.totalNodes.toLocaleString()}`}
          </button>
        )}
        {data && (
          <button
            onClick={() => setSpin((v) => !v)}
            title="Auto-rotate the graph"
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${spin ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-white/15 bg-white/5 text-neutral-300 hover:border-indigo-400 hover:text-white"}`}
          >
            ⟳ Spin
          </button>
        )}
        <div className="relative ml-auto">
          <input
            value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search entities…"
            className="w-56 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 pr-14 text-sm text-white placeholder:text-neutral-500 outline-none focus:border-indigo-400"
          />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-neutral-400 hover:text-white">✕</button>
          )}
          {matchCount !== null && (
            <span className="absolute right-7 top-1/2 -translate-y-1/2 text-[11px] text-neutral-500">{matchCount}</span>
          )}
        </div>
        <a href="/about" className="text-sm text-neutral-400 hover:text-white">About →</a>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Control deck */}
        <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-white/10 bg-[#11151f] p-4 text-sm">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-neutral-300">Node types</span>
            <button onClick={() => setAll(!allOn)} className="text-[11px] text-indigo-400 hover:text-indigo-300">{allOn ? "none" : "all"}</button>
          </div>
          {types.map(([t, c]) => (
            <label key={t} className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 hover:bg-white/5">
              <input type="checkbox" checked={!!active[t]} onChange={(e) => setActive({ ...active, [t]: e.target.checked })}
                className="accent-indigo-500" />
              <span className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-white/20" style={{ background: typeColor(t) }} />
              <span className="flex-1 text-neutral-300">{t}</span>
              <span className="text-xs text-neutral-500">{c.toLocaleString()}</span>
            </label>
          ))}

          <div className="mb-1 mt-5 font-medium text-neutral-300">Relationship types</div>
          {data && Object.entries(data.stats.relCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([r, c]) => (
            <div key={r} className="flex justify-between py-0.5 text-xs text-neutral-500"><span>{r}</span><span>{c.toLocaleString()}</span></div>
          ))}

          <div className="mt-5 rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-[11px] leading-relaxed text-neutral-500">
            <div><span className="text-neutral-300">Node size</span> = meetings the entity appears in.</div>
            <div className="mt-1.5"><span className="text-neutral-300">Drag</span> to rotate (tumble in 3D) · <span className="text-neutral-300">right-drag</span> to pan · scroll to zoom · <span className="text-neutral-300">hover</span> to highlight neighbors · <span className="text-neutral-300">click</span> a node to focus · click empty space to reset.</div>
          </div>
        </aside>

        {/* Canvas */}
        <div className="relative flex-1 bg-[#0b0e14]">
          <div ref={containerRef} className="absolute inset-0" />

          {status !== "ready" && status !== "error" && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-neutral-400">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/15 border-t-indigo-400" />
              <div className="text-sm">{status === "loading" ? "Loading knowledge graph…" : `Laying out ${data?.stats.totalNodes.toLocaleString()} nodes in 3D…`}</div>
            </div>
          )}
          {status === "error" && (
            <div className="absolute inset-0 flex items-center justify-center p-8">
              <div className="max-w-md rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
                <div className="font-semibold">Could not render the graph</div>
                <div className="mt-1 text-red-300/80">{errMsg}</div>
              </div>
            </div>
          )}

          {/* Hover card */}
          {hover && !focusInfo && (
            <div className="pointer-events-none absolute left-4 top-4 max-w-xs rounded-xl border border-white/10 bg-[#11151f]/95 p-3 text-sm shadow-2xl backdrop-blur">
              <div className="text-xs font-medium" style={{ color: typeColor(hover.type) }}>{hover.type}</div>
              <div className="font-semibold text-white">{hover.label}</div>
              {hover.description && <div className="mt-1 text-neutral-400">{hover.description}</div>}
              <div className="mt-1 text-xs text-neutral-500">{hover.meetingCount} meetings</div>
            </div>
          )}

          {/* Focus panel: node + its connections */}
          {focusInfo && (
            <div className="absolute left-4 top-4 max-h-[80%] w-72 overflow-y-auto rounded-xl border border-white/10 bg-[#11151f]/95 p-3.5 text-sm shadow-2xl backdrop-blur">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-xs font-medium" style={{ color: typeColor(focusInfo.node.type) }}>{focusInfo.node.type}</div>
                  <div className="font-semibold text-white">{focusInfo.node.label}</div>
                </div>
                <button onClick={clearFocus} className="text-neutral-500 hover:text-white">✕</button>
              </div>
              {focusInfo.node.description && <div className="mt-1 text-neutral-400">{focusInfo.node.description}</div>}
              <div className="mt-1 text-xs text-neutral-500">{focusInfo.node.meetingCount} meetings · {focusInfo.neighbors.length} connections</div>
              <div className="mt-2.5 border-t border-white/10 pt-2">
                <div className="mb-1 text-[11px] uppercase tracking-wide text-neutral-500">Connected to</div>
                {focusInfo.neighbors.map((nb, i) => (
                  <div key={i} className="flex items-center gap-2 py-0.5">
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: typeColor(nb.type) }} />
                    <span className="flex-1 truncate text-neutral-300">{nb.label}</span>
                    {nb.rel && <span className="text-[10px] text-neutral-500">{nb.rel}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}
