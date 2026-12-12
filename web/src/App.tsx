import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { diffLines } from "diff";
import { ago, api } from "./api";
import { Canvas, type BoxStyle, type Changes } from "./Canvas";
import { Editor } from "./Editor";
import { Icon } from "./icons";
import { exportSvg, itemsOf, stepsOf, svgToPng, type BoxItem } from "./render";
import type { Criterion, Diagram, DiagramSummary, Feedback, ItemStatus, Revision, SpecStatus } from "./types";

const idFromHash = () => location.hash.match(/^#\/d\/([a-z0-9-]+)/)?.[1] ?? null;
type Tab = "diagram" | "source" | "changes";

export function App() {
  const [list, setList] = useState<DiagramSummary[] | null>(null);
  const [id, setId] = useState<string | null>(idFromHash);
  const [d, setD] = useState<Diagram | null>(null);
  const [viewN, setViewN] = useState<number | null>(null); // null = follow latest
  const [tab, setTab] = useState<Tab>("diagram");
  const [side, setSide] = useState<"feedback" | "history" | "criteria">("feedback");
  // Spec status for the current diagram (items, tasks, criteria), if a status file exists for it.
  const [status, setStatus] = useState<SpecStatus | null>(null);
  // What is lit up on the canvas: one task's items, or one criterion's items.
  const [lit, setLit] = useState<{ kind: "task" | "criterion"; key: string } | null>(null);
  const [highlight, setHighlight] = useState(() => localStorage.getItem("flow.highlight") !== "off");
  const [around, setAround] = useState(() => localStorage.getItem("flow.around") === "on");
  const [focusFid, setFocusFid] = useState<string | null>(null);
  // Both sidebars collapse to give the diagram the full width; the choice survives reloads.
  const [railOpen, setRailOpen] = useState(() => localStorage.getItem("flow.rail") !== "closed");
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem("flow.panel") !== "closed");
  const toggleRail = () => setRailOpen((o) => (localStorage.setItem("flow.rail", o ? "closed" : "open"), !o));
  const togglePanel = () => setPanelOpen((o) => (localStorage.setItem("flow.panel", o ? "closed" : "open"), !o));
  const [conn, setConn] = useState<"live" | "down">("live");
  const [missing, setMissing] = useState(false);
  // Unsaved edits per diagram and starting revision; survive tab switches and live updates.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const svgEl = useRef<SVGSVGElement | null>(null);
  const onSvg = useCallback((s: SVGSVGElement | null) => void (svgEl.current = s), []);
  const idRef = useRef(id);
  idRef.current = id;
  const viewRef = useRef(viewN);
  viewRef.current = viewN;

  const say = useCallback((text: string, action?: { label: string; run: () => void }) => setToast({ text, action }), []);
  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(null), toast.action ? 8000 : 2600);
    return () => clearTimeout(h);
  }, [toast]);

  const loadList = useCallback(() => api.list().then(setList).catch(() => setList((l) => l ?? [])), []);
  const loadDiagram = useCallback(
    async (which: string, live = false) => {
      try {
        const next = await api.get(which);
        if (which !== idRef.current) return;
        setMissing(false);
        setD((prev) => {
          const before = prev?.id === which ? prev.revisions.at(-1)!.n : null;
          const now = next.revisions.at(-1)!.n;
          if (live && before && now > before && viewRef.current !== null)
            say(`Revision ${now} arrived`, { label: "View latest", run: () => setViewN(null) });
          return next;
        });
      } catch {
        if (which === idRef.current) (setD(null), setMissing(true));
      }
    },
    [say],
  );

  useEffect(() => {
    const on = () => setId(idFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  useEffect(() => void loadList(), [loadList]);

  // Default to the most recently updated diagram.
  useEffect(() => {
    if (!id && list?.length) location.replace(`#/d/${list[0].id}`);
  }, [id, list]);

  useEffect(() => {
    setD(null);
    setMissing(false);
    setViewN(null);
    setFocusFid(null);
    setTab("diagram");
    setStatus(null);
    setLit(null);
    if (id) (loadDiagram(id), api.status(id).then((st) => id === idRef.current && setStatus(st)));
  }, [id, loadDiagram]);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onopen = () => setConn("live");
    es.onerror = () => setConn("down");
    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "status" && msg.id === idRef.current) return void api.status(msg.id).then(setStatus);
      if (msg.type !== "changed") return;
      loadList();
      if (msg.id === idRef.current) loadDiagram(msg.id, true);
    };
    return () => es.close();
  }, [loadList, loadDiagram]);

  const latest = d?.revisions.at(-1) ?? null;
  const rev = (viewN !== null && d?.revisions.find((r) => r.n === viewN)) || latest;
  const prev = d && rev ? d.revisions.find((r) => r.n === rev.n - 1) ?? null : null;
  // Editing the latest keeps one draft even as new revisions arrive (the editor flags the conflict).
  const draftKey = `${d?.id}:${viewN === null ? "latest" : `r${viewN}`}`;
  const focusNode = d?.feedback.find((f) => f.id === focusFid)?.nodeId ?? null;
  // Code the spec's commits changed but no task names: added to a structure diagram automatically,
  // so the picture never looks complete when it isn't.
  const unplannedNodes = useMemo(() => {
    const m = new Map<string, string>();
    if (!rev || !status?.unplanned.code?.length || !/^\s*(flowchart|graph)\b/.test(rev.source) || !itemsOf(rev.source).size) return m;
    status.unplanned.code.forEach((f, i) => m.set(`unplanned_${i}`, f));
    return m;
  }, [rev, status]);
  // Unchanged code that imports, or is imported by, the change: shown only when switched on.
  const aroundNodes = useMemo(() => {
    const m = new Map<string, { file: string; uses: string[]; used_by: string[] }>();
    if (!around || !unplannedNodes.size && !(rev && itemsOf(rev.source).size)) return m;
    (status?.neighbours?.shown ?? []).forEach((n, i) => m.set(`around_${i}`, n));
    return m;
  }, [around, rev, status, unplannedNodes]);
  const shownSource = useMemo(() => {
    if (!rev || (!unplannedNodes.size && !aroundNodes.size)) return rev?.source ?? "";
    const box = (id: string, f: string) => `    ${id}["${f.split("/").pop()}<br/>${f.replace(/"/g, "'")}"]`;
    let src = rev.source;
    if (unplannedNodes.size)
      src += `\n  subgraph Unplanned["Built, but no task names it"]\n    direction LR\n${[...unplannedNodes].map(([id, f]) => box(id, f)).join("\n")}\n  end\n`;
    if (aroundNodes.size) {
      src += `\n  subgraph Around["Unchanged code that uses or is used by the change (hover for which)"]\n    direction LR\n${[...aroundNodes].map(([id, n]) => box(id, n.file)).join("\n")}\n  end\n`;
    }
    return src;
  }, [rev, status, unplannedNodes, aroundNodes]);
  const nodeItems = useMemo(() => (rev ? itemsOf(rev.source) : new Map<string, BoxItem[]>()), [rev]);
  const nodeSteps = useMemo(() => (rev ? stepsOf(rev.source) : new Map<string, { tasks: number[]; change: ItemStatus["change"] }>()), [rev]);
  // A process step's state comes from the tasks that deliver it.
  const stepState = useCallback(
    (node: string): { change: ItemStatus["change"]; state: ItemStatus["state"]; tasks: { n: number; done: boolean; title: string }[] } | null => {
      const st = nodeSteps.get(node);
      if (!st || !status) return null;
      const tasks = status.tasks.filter((t) => st.tasks.includes(t.n));
      if (!tasks.length) return null;
      const done = tasks.filter((t) => t.done).length;
      return { change: st.change, state: done === tasks.length ? "built" : done ? "partial" : "planned", tasks };
    },
    [nodeSteps, status],
  );
  // A box's view of its items: only the tasks working on the part of a file the box shows. A box
  // covering several items takes the state of its least finished one.
  const boxItem = useCallback(
    (nodeId: string): ItemStatus | null => {
      const parts = (nodeItems.get(nodeId) ?? []).flatMap((b): ItemStatus[] => {
        const item = status?.items[b.key];
        if (!item) return [];
        const change = b.change ?? item.change;
        if (!b.tasks) return [{ ...item, change }];
        const tasks = item.tasks.filter((t) => b.tasks!.includes(t.n));
        const done = tasks.some((t) => t.done), open = tasks.some((t) => !t.done);
        return [{ ...item, change, tasks, state: done && open ? "partial" : done ? "built" : "planned" }];
      });
      if (parts.length <= 1) return parts[0] ?? null;
      const state = STATE_ORDER.find((s) => parts.some((p) => p.state === s)) ?? parts[0].state;
      const change = parts.every((p) => p.change === parts[0].change) ? parts[0].change : "changed";
      const tasks = [...new Map(parts.flatMap((p) => p.tasks).map((t) => [t.n, t])).values()].sort((a, b) => a.n - b.n);
      return { ...parts[0], state, change, tasks, files: parts.flatMap((p) => p.files), flags: parts.flatMap((p) => p.flags), keys: parts.map((p) => p.key) };
    },
    [nodeItems, status],
  );
  const litNodes = useMemo(() => {
    if (!lit || !status) return null;
    return new Set(
      [...nodeItems]
        .filter(([node, b]) =>
          lit.kind === "task"
            ? (boxItem(node)?.tasks ?? []).some((t) => String(t.n) === lit.key)
            : b.some((x) => (status.criteria.find((c) => c.id === lit.key)?.items ?? []).includes(x.key)),
        )
        .map(([node]) => node)
        .concat(lit.kind === "task" ? [...nodeSteps].filter(([, st]) => st.tasks.includes(Number(lit.key))).map(([node]) => node) : []),
    );
  }, [lit, status, nodeItems, boxItem, nodeSteps]);
  const boxStyles = useMemo(() => {
    if (!status) return null;
    const m = new Map<string, BoxStyle>();
    for (const node of nodeItems.keys()) {
      const it = boxItem(node);
      if (it) m.set(node, styleFor(it.change, it.state));
    }
    for (const node of nodeSteps.keys()) {
      const st = stepState(node);
      if (st) m.set(node, styleFor(st.change, st.state));
    }
    for (const node of unplannedNodes.keys()) m.set(node, UNPLANNED_STYLE);
    for (const node of aroundNodes.keys()) m.set(node, AROUND_STYLE);
    return m;
  }, [status, nodeItems, boxItem, nodeSteps, stepState, unplannedNodes, aroundNodes]);
  // Legend entries for the colours the status actually puts on this diagram.
  const statusLegend = useMemo(() => {
    const seen = new Map<string, LegendItem>();
    for (const node of nodeItems.keys()) {
      const it = boxItem(node);
      if (!it) continue;
      const st = styleFor(it.change, it.state);
      seen.set(`${it.change}-${it.state}`, { name: `${it.change}-${it.state}`, label: `${CHANGE_LABEL[it.change]}, ${PROGRESS[it.state].label}`, fill: st.fill, stroke: st.stroke, dashed: !!st.dash });
    }
    for (const node of nodeSteps.keys()) {
      const it = stepState(node);
      if (!it) continue;
      const st = styleFor(it.change, it.state);
      seen.set(`${it.change}-${it.state}`, { name: `${it.change}-${it.state}`, label: `${CHANGE_LABEL[it.change]}, ${PROGRESS[it.state].label}`, fill: st.fill, stroke: st.stroke, dashed: !!st.dash });
    }
    if (aroundNodes.size) seen.set("around", { name: "around", label: "Unchanged, uses or is used by the change", fill: AROUND_STYLE.fill, stroke: AROUND_STYLE.stroke, dashed: true });
    if (unplannedNodes.size) seen.set("unplanned", { name: "unplanned", label: "Built, but no task names it", fill: UNPLANNED_STYLE.fill, stroke: UNPLANNED_STYLE.stroke, dashed: false });
    return [...seen.values()];
  }, [nodeItems, boxItem, nodeSteps, stepState, unplannedNodes, aroundNodes]);
  const infoFor = useCallback(
    (nodeId: string) => {
      const unplanned = unplannedNodes.get(nodeId);
      if (unplanned)
        return (
          <div className="item-info">
            <div className="item-head"><code>{unplanned}</code><span className="state state-partial">no task names it</span></div>
            <p className="item-plan">Changed by commits that name this spec, but none of its tasks lists it, so the plan doesn't account for it.</p>
            <ul className="item-tasks">{(status?.unplanned.files[unplanned] ?? []).map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        );
      const near = aroundNodes.get(nodeId);
      if (near)
        return (
          <div className="item-info">
            <div className="item-head"><code>{near.file}</code><span className="state">unchanged</span></div>
            {!!near.uses.length && <p className="item-plan">Imports {near.uses.map((f) => f.split("/").pop()).join(", ")}.</p>}
            {!!near.used_by.length && <p className="item-plan">Imported by {near.used_by.map((f) => f.split("/").pop()).join(", ")}.</p>}
          </div>
        );
      const step = stepState(nodeId);
      if (step)
        return (
          <div className="item-info">
            <ul className="item-tasks">
              {step.tasks.map((t) => (
                <li key={t.n} className={t.done ? "is-done" : ""}><strong>Task {t.n}{t.done ? ", done" : ", open"}:</strong> {t.title}</li>
              ))}
            </ul>
          </div>
        );
      const item = boxItem(nodeId);
      return item ? <ItemInfo item={item} criteria={status!.criteria.filter((c) => (item.keys ?? [item.key]).some((k) => c.items.includes(k)))} /> : null;
    },
    [boxItem, status, stepState, unplannedNodes, aroundNodes],
  );

  const step = useCallback(
    (dir: -1 | 1) => {
      if (!d || !rev) return;
      const n = clampN(rev.n + dir, d.revisions[0].n, latest!.n);
      setViewN(n === latest!.n ? null : n);
    },
    [d, rev, latest],
  );

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
      if (e.key === "[") step(-1);
      if (e.key === "]") step(1);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [step]);

  const toggleHighlight = () => {
    setHighlight((h) => (localStorage.setItem("flow.highlight", h ? "off" : "on"), !h));
  };

  const copyMarkdown = async () => {
    if (!rev) return;
    await navigator.clipboard.writeText("```mermaid\n" + rev.source.trimEnd() + "\n```\n");
    say("Copied as a Markdown code block");
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportAs = async (kind: "svg" | "png" | "svg-copy") => {
    const s = svgEl.current;
    if (!s || !d || !rev) return say("Switch to the Diagram tab to export");
    const name = `${d.id}-r${rev.n}`;
    try {
      if (kind === "svg") download(new Blob([exportSvg(s).text], { type: "image/svg+xml" }), `${name}.svg`);
      if (kind === "png") download(await svgToPng(s), `${name}.png`);
      if (kind === "svg-copy") (await navigator.clipboard.writeText(exportSvg(s).text), say("SVG markup copied"));
    } catch (e: any) {
      say(`Export failed: ${e.message}`);
    }
  };

  const mutateFeedback = async (fn: () => Promise<unknown>, msg?: string) => {
    try {
      await fn();
      if (msg) say(msg);
      if (id) await loadDiagram(id);
      loadList();
    } catch (e: any) {
      say(e.message);
      throw e;
    }
  };

  const comment = (nodeId: string | null, nodeLabel: string | undefined, text: string) =>
    mutateFeedback(() => api.addDraft(d!.id, { nodeId, nodeLabel, text, revision: rev!.n }), "Added to your review. Send it when you're done.");

  // Like submitting a PR review: drafts (plus an optional overall note) reach the agent in one batch.
  const sendReview = (text: string) => {
    const n = d!.feedback.filter((f) => f.status === "draft").length + (text ? 1 : 0);
    return mutateFeedback(async () => {
      if (text) await api.addDraft(d!.id, { nodeId: null, text, revision: rev!.n });
      await api.submit(d!.id);
    }, `Sent ${n} comment${n === 1 ? "" : "s"} to the agent`);
  };

  return (
    <div className={`app${d && rev ? "" : " no-panel"}${railOpen ? "" : " rail-closed"}${panelOpen ? "" : " panel-closed"}`}>
      <Rail list={list} current={id} conn={conn} />

      <main className="main">
        {!list ? null : !list.length ? (
          <Onboarding />
        ) : missing ? (
          <NotFound id={id!} />
        ) : !d || !rev ? (
          <div className="canvas-loading">Loading…</div>
        ) : (
          <>
            <header className="bar">
              <div className="bar-title">
                <button className="icon-btn side-toggle" onClick={toggleRail} aria-pressed={railOpen} title={railOpen ? "Hide diagram list" : "Show diagram list"}>
                  <span aria-hidden="true">{railOpen ? "\u2039" : "\u203A"}</span>
                </button>
                <h1>{d.title}</h1>
                {viewN !== null ? (
                  <span className="chip chip-old">
                    Viewing r{rev.n} of {latest!.n}
                    <button onClick={() => setViewN(null)}>Back to latest</button>
                  </span>
                ) : (
                  <span className="chip">r{rev.n}</span>
                )}
              </div>
              <nav className="seg" aria-label="View">
                {(["diagram", "source", "changes"] as Tab[]).map((t) => (
                  <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)} disabled={t === "changes" && !prev}>
                    {t === "source" ? "Edit" : t[0].toUpperCase() + t.slice(1)}
                    {t === "source" && Object.keys(drafts).some((k) => k.startsWith(`${d.id}:`) && drafts[k] !== latest!.source) && <span className="dot" aria-label="unsaved changes" />}
                  </button>
                ))}
              </nav>
              <div className="bar-actions">
                <button className="btn" onClick={copyMarkdown}>
                  <Icon.copy /> Copy Markdown
                </button>
                <ExportMenu onPick={exportAs} disabled={tab !== "diagram"} />
                <button className="icon-btn side-toggle" onClick={togglePanel} aria-pressed={panelOpen} title={panelOpen ? "Hide feedback panel" : "Show feedback panel"}>
                  <span aria-hidden="true">{panelOpen ? "\u203A" : "\u2039"}</span>
                  {!panelOpen && d.feedback.some((f) => f.status !== "resolved") && <span className="dot" aria-label="feedback waiting" />}
                </button>
              </div>
            </header>

            {tab === "diagram" && (
              <Canvas
                fitKey={d.id}
                source={shownSource}
                baseSource={highlight && prev ? prev.source : null}
                feedback={d.feedback}
                focusNode={focusNode}
                lit={litNodes}
                boxStyles={boxStyles}
                infoFor={status ? infoFor : undefined}
                onFocusPin={(fid) => (setSide("feedback"), setPanelOpen(true), setFocusFid((f) => (f === fid ? null : fid)))}
                onComment={(nodeId, label, text) => comment(nodeId, label, text)}
                onSvg={onSvg}
                head={(c) => (
                  <FigureHead title={d.title} rev={rev} prev={prev} changes={c} highlight={highlight} onToggle={toggleHighlight} note={rev.note} statusLegend={status ? statusLegend : null}>
                    {status && <TaskChips status={status} lit={lit} onLight={setLit} />}
                    {!!status?.neighbours?.shown.length && !!nodeItems.size && (
                      <label className="switch switch-row">
                        <input type="checkbox" checked={around} onChange={() => setAround((a) => (localStorage.setItem("flow.around", a ? "off" : "on"), !a))} />
                        <span className="switch-track" aria-hidden="true" />
                        Show unchanged code around the change ({status.neighbours.shown.length} most connected of {status.neighbours.total})
                      </label>
                    )}
                  </FigureHead>
                )}
              />
            )}
            {tab === "source" && (
              <Editor
                key={draftKey}
                d={d}
                viewed={rev}
                draft={drafts[draftKey] ?? rev.source}
                setDraft={(v) => setDrafts((x) => ({ ...x, [draftKey]: v }))}
                onSaved={(next) => {
                  setDrafts((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith(`${d.id}:`))));
                  setD(next);
                  setViewN(null);
                  loadList();
                }}
                say={say}
              />
            )}
            {tab === "changes" && prev && <ChangesView revisions={d.revisions} rev={rev} />}
          </>
        )}
      </main>

      {d && rev && (
        <aside className="panel" aria-label="Diagram details">
          <div className="panel-tabs" role="tablist">
            <button role="tab" aria-selected={side === "feedback"} onClick={() => setSide("feedback")}>
              Feedback {d.feedback.some((f) => f.status === "open") && <span className="count">{d.feedback.filter((f) => f.status === "open").length}</span>}
            </button>
            <button role="tab" aria-selected={side === "history"} onClick={() => setSide("history")}>
              History <span className="count count-quiet">{d.revisions.length}</span>
            </button>
            {status && (
              <button role="tab" aria-selected={side === "criteria"} onClick={() => setSide("criteria")}>
                Criteria <span className="count count-quiet">{status.criteria.filter((c) => c.state === "passing").length}/{status.criteria.length}</span>
              </button>
            )}
          </div>
          {side === "criteria" && status ? (
            <CriteriaPanel status={status} title={d.title} lit={lit} onLight={setLit} />
          ) : side === "feedback" ? (
            <FeedbackPanel
              items={d.feedback}
              focusFid={focusFid}
              onFocus={(fid) => {
                setFocusFid(fid);
                if (fid) setTab("diagram");
              }}
              onResolve={(f) => mutateFeedback(() => api.setFeedback(d.id, f.id, f.status === "open" ? "resolved" : "open"), f.status === "open" ? "Marked resolved" : "Reopened")}
              onDelete={(f) => mutateFeedback(() => api.deleteFeedback(d.id, f.id), "Feedback deleted")}
              onComment={sendReview}
              approved={(d.approved ?? 0) >= latest!.n}
              onApprove={() => mutateFeedback(() => api.approve(d.id, latest!.n), `Approved r${latest!.n}. The agent carries on.`)}
            />
          ) : (
            <HistoryPanel revisions={d.revisions} current={rev.n} latest={latest!.n} onPick={(n) => setViewN(n === latest!.n ? null : n)} />
          )}
        </aside>
      )}

      <div className="toast-region" aria-live="polite">
        {toast && (
          <div className="toast" key={toast.text}>
            {toast.text}
            {toast.action && (
              <button onClick={() => (toast.action!.run(), setToast(null))}>{toast.action.label}</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Trailing-newline differences would otherwise show the last line as changed.
const nl = (s: string) => (s.endsWith("\n") ? s : s + "\n");
const clampN = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function Rail({ list, current, conn }: { list: DiagramSummary[] | null; current: string | null; conn: "live" | "down" }) {
  return (
    <nav className="rail" aria-label="Diagrams">
      <div className="brand">
        <span className="brand-mark"><Icon.logo /></span>Flow
      </div>
      <div className="rail-label">Diagrams</div>
      <ul className="rail-list">
        {list?.map((x) => (
          <li key={x.id}>
            <a href={`#/d/${x.id}`} aria-current={x.id === current ? "page" : undefined}>
              <span className="rail-name">{x.title}</span>
              {x.openFeedback > 0 && <span className="rail-fb" title={`${x.openFeedback} open feedback`}>{x.openFeedback}</span>}
              <span className="rail-rev">r{x.revision}</span>
              <span className="rail-sub">{ago(x.updatedAt)}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className={`conn conn-${conn}`}>
        <span className="conn-dot" />
        {conn === "live" ? "Live · watching for agent changes" : "Disconnected · retrying"}
      </div>
    </nav>
  );
}

type LegendItem = { name: string; label: string; fill?: string; stroke?: string; dashed: boolean };
const LEGEND_LABELS: Record<string, string> = { new: "New", changed: "Changed", removed: "Removed", decision: "Decision", existing: "Existing" };

/** Legend from the diagram's own classDefs: every class that is used, with its fill and border.
 *  A "%% legend <class>: <text>" line in the source overrides the default label; "%% legend <colour>: <text>"
 *  adds a swatch for a colour used without a classDef. */
export function legendOf(source: string): LegendItem[] {
  const defs = new Map<string, Record<string, string>>();
  const used = new Set<string>();
  const labels = new Map<string, string>();
  const swatches: LegendItem[] = []; // "%% legend <css colour>: <text>", for colours outside classDefs (sequence-diagram rect blocks)
  for (const line of source.split("\n").map((l) => l.trim())) {
    let m;
    if ((m = /^%%\s*legend\s+(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))\s*:\s*(.+)$/.exec(line)))
      swatches.push({ name: m[1], label: m[2].trim(), fill: m[1], stroke: m[1], dashed: false });
    else if ((m = /^%%\s*legend\s+([\w-]+)\s*:\s*(.+)$/.exec(line))) labels.set(m[1], m[2].trim());
    else if ((m = /^classDef\s+([\w-]+(?:\s*,\s*[\w-]+)*)\s+(.+?);?$/.exec(line))) {
      const props = Object.fromEntries(m[2].split(",").map((kv) => kv.split(":").map((x) => x.trim())).filter((kv) => kv.length === 2));
      m[1].split(",").forEach((n) => defs.set(n.trim(), props));
    } else if ((m = /^class\s+\S+\s+([\w-]+);?$/.exec(line))) used.add(m[1]);
  }
  for (const m of source.matchAll(/:::([\w-]+)/g)) used.add(m[1]);
  return [...swatches, ...[...defs].filter(([n]) => used.has(n) && n !== "default").map(([name, p]) => ({
    name,
    label: labels.get(name) ?? LEGEND_LABELS[name] ?? name,
    fill: p.fill,
    stroke: p.stroke,
    dashed: !!p["stroke-dasharray"],
  }))];
}

function Legend({ items, highlightNote }: { items: LegendItem[]; highlightNote: string | null }) {
  if (!items.length && !highlightNote) return null;
  return (
    <ul className="legend" aria-label="Legend">
      {items.map((i) => (
        <li key={i.name}>
          <span className="swatch" style={{ background: i.fill, borderColor: i.stroke, borderStyle: i.dashed ? "dashed" : "solid" }} />
          {i.label}
        </li>
      ))}
      {highlightNote && (
        <li>
          <span className="swatch swatch-flow" />
          {highlightNote}
        </li>
      )}
    </ul>
  );
}

/** The diagram's own description, from Mermaid's accDescr (single line, or a { ... } block). */
export function aboutOf(source: string): string | null {
  const block = /^\s*accDescr\s*\{([\s\S]*?)\}/m.exec(source);
  if (block) return block[1].split("\n").map((l) => l.trim()).join("\n").trim() || null;
  const line = /^\s*accDescr\s*:\s*(.+)$/m.exec(source);
  return line ? line[1].trim() : null;
}

// Box colours from the spec status: hue is the kind of change, fill and border are progress.
const HUE = { new: ["#143d1f", "#5cd67a"], changed: ["#4a3a0c", "#f0c040"], removed: ["#3d1414", "#e05555"] } as const;
const CHANGE_LABEL = { new: "New", changed: "Changed", removed: "Removed" } as const;
const PROGRESS = {
  built: { label: "built", filled: true, dash: null, width: 2 },
  unconfirmed: { label: "done by the task list, not confirmed by tests", filled: true, dash: "2 3", width: 2.5 },
  partial: { label: "partly built", filled: true, dash: "6 4", width: 3 },
  planned: { label: "planned", filled: false, dash: "6 4", width: 2 },
} as const;
export function styleFor(change: ItemStatus["change"], state: ItemStatus["state"]): BoxStyle {
  const [fill, stroke] = HUE[change], p = PROGRESS[state];
  return { fill: p.filled ? fill : "#0f0f11", stroke, dash: p.dash, width: p.width };
}

const AROUND_STYLE: BoxStyle = { fill: "#1a1a1d", stroke: "#55555c", dash: "3 3", width: 1 };
const UNPLANNED_STYLE: BoxStyle = { fill: "#0f2e38", stroke: "#4fc3d9", dash: null, width: 2 };

const STATE_LABEL: Record<string, string> = { built: "built", unconfirmed: "done, not confirmed by tests", partial: "partly built", planned: "planned", passing: "passing", failing: "failing", "not run": "tests not run", untested: "no citing test" };
/** CSS class for a state or test status: "not run" becomes state-not-run. */
const stateClass = (s: string) => `state state-${s.replace(/ /g, "-")}`;

/** What the spec says and the code shows about one item, for the hover card and the comment box. */
function ItemInfo({ item, criteria }: { item: ItemStatus; criteria: Criterion[] }) {
  return (
    <div className="item-info">
      <div className="item-head">
        <code>{item.keys ? item.keys.join(", ") : item.files[0] ?? item.key}</code>
        <span className={`state state-${item.state}`}>{STATE_LABEL[item.state]}</span>
      </div>
      {item.plan && <p className="item-plan">{item.plan}</p>}
      <ul className="item-tasks">
        {item.tasks.map((t, i) => (
          <li key={i} className={t.done ? "is-done" : ""}>
            <strong>Task {t.n}{t.done ? ", done" : ", open"}:</strong> {t.says}
          </li>
        ))}
      </ul>
      {item.outside_repo && <p className="item-note">Outside the repository: its existence isn't checked.</p>}
      {item.flags.map((f) => <p key={f} className="item-flag">{f}</p>)}
      {criteria.length > 0 && (
        <>
          <p className="item-crit-head">Acceptance criteria that concern it</p>
          <ul className="item-crits">
            {[...criteria]
              .sort((a, b) => Number(!(a.why?.[item.key] ?? []).some((w) => w.startsWith("named"))) - Number(!(b.why?.[item.key] ?? []).some((w) => w.startsWith("named"))))
              .map((c) => (
                <li key={c.id}>
                  <span className={stateClass(c.state)}>{STATE_LABEL[c.state]}</span> {c.text}
                  {c.why?.[item.key] && <span className="crit-why">{c.why[item.key].join("; ")}</span>}
                </li>
              ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** How this diagram's committed copy matches the tasks: boxes naming an item no task lists, and items no box shows. */
function DiagramCheck({ status, title }: { status: SpecStatus; title: string }) {
  if (!status.diagrams) return null;
  const mine = status.diagrams.find((x) => x.title === title);
  const unknown = mine?.unknown_boxes ?? [];
  const unshown = status.unshown ?? [];
  if (!mine) return <p className="criteria-note">This diagram isn't committed with its spec yet ({status.spec}/diagrams.md).</p>;
  if (!unknown.length && !unshown.length) return null;
  return (
    <p className="criteria-note item-flag">
      {unknown.length > 0 && `Boxes naming an item no task lists: ${unknown.map((u) => `${u.box} (${u.item})`).join(", ")}. `}
      {unshown.length > 0 && `Items the tasks list that no diagram of this spec shows: ${unshown.join(", ")}.`}
    </p>
  );
}

/** Item states from least to most finished; a box covering several items shows the first that occurs. */
const STATE_ORDER: ItemStatus["state"][] = ["planned", "partial", "unconfirmed", "built"];

const MODEL_LINES = 8;

/** Shown when the project's architecture model and its code differ, or the model could not be checked. */
function ModelNotice({ status }: { status: SpecStatus }) {
  const model = status.architecture;
  if (!model || model.state === "agree") return null;
  if (model.state === "not checked") return <p className="stale-notice">Architecture model not checked: {model.why}</p>;
  if (model.state === "invalid")
    return <p className="stale-notice">Architecture model invalid, so nothing was compared: {(model.errors ?? []).map((e) => `${e.file ? `${e.file}${e.line ? `:${e.line}` : ""} ` : ""}${e.message}`).join("; ")}</p>;
  const all = model.differences ?? [];
  const ordered = [...all.filter((d) => d.caused), ...all.filter((d) => !d.caused)];
  const caused = model.caused ?? 0;
  return (
    <div className="stale-notice">
      Architecture model and code differ: {caused} caused by this spec's tasks, {all.length - caused} elsewhere.
      <ul className="model-differences">
        {ordered.slice(0, MODEL_LINES).map((d, i) => (
          <li key={i}>{d.caused ? "This spec: " : "Elsewhere: "}{d.text}</li>
        ))}
        {ordered.length > MODEL_LINES && <li>and {ordered.length - MODEL_LINES} more</li>}
      </ul>
    </div>
  );
}

/** Shown when code or tests changed after the test results were written, so the colours may be out of date. */
function StaleNotice({ status }: { status: SpecStatus }) {
  const stale = status.results?.stale;
  if (!stale) return null;
  const more = stale.count - stale.newer.length;
  return (
    <p className="stale-notice">
      Test results are older than {stale.newer.join(", ")}{more > 0 ? ` and ${more} more file${more > 1 ? "s" : ""}` : ""}: the colours may be out of date until the tests run again.
    </p>
  );
}

function TaskChips({ status, lit, onLight }: { status: SpecStatus; lit: { kind: string; key: string } | null; onLight: (l: { kind: "task"; key: string } | null) => void }) {
  return (
    <div className="task-chips">
      <ModelNotice status={status} />
      <StaleNotice status={status} />
      <span className="task-chips-label">
        Status of {status.spec} at commit {status.commit}, {ago(status.generated)}; tests {status.tests}. Show what a task delivers:
      </span>
      {status.tasks.map((t) => {
        const on = lit?.kind === "task" && lit.key === String(t.n);
        return (
          <button key={t.n} className={`chip-task${on ? " is-on" : ""}${t.done ? " is-done" : ""}`} onClick={() => onLight(on ? null : { kind: "task", key: String(t.n) })} title={t.title}>
            Task {t.n} {t.done ? "done" : "open"}
          </button>
        );
      })}
    </div>
  );
}

function CriteriaPanel({ status, title, lit, onLight }: { status: SpecStatus; title: string; lit: { kind: string; key: string } | null; onLight: (l: { kind: "criterion"; key: string } | null) => void }) {
  return (
    <div className="criteria">
      <p className="criteria-note">
        Acceptance criteria from <code>{status.spec}</code>, each with the tests citing it and their results ({status.tests}). Click a criterion to light up its parts.
      </p>
      <StaleNotice status={status} />
      <DiagramCheck status={status} title={title} />
      {status.note && <p className="criteria-note">{status.note}</p>}
      {!!status.results?.unmatched.length && (
        <p className="criteria-note">
          {status.results.unmatched.length} citing test(s) have no single result: {status.results.unmatched.map((u) => `${u.name ?? `${u.file}:${u.line}`} (${u.reason})`).join("; ")}.
        </p>
      )}
      <ol>
        {status.criteria.map((c) => {
          const on = lit?.kind === "criterion" && lit.key === c.id;
          return (
            <li key={c.id} className={on ? "is-on" : ""}>
              <button className="crit-head" onClick={() => onLight(on ? null : { kind: "criterion", key: c.id })}>
                <span className={stateClass(c.state)}>{STATE_LABEL[c.state]}</span>
              </button>
              <p className="crit-text">{c.text}</p>
              {!!c.tasks?.length && <p className="crit-tag">Delivered by {c.tasks.map((t) => `task ${t.n} (${t.done ? "done" : "open"})`).join(", ")}</p>}
              {c.tests.length > 0 && (
                <ul className="crit-tests">
                  {c.tests.map((t) => (
                    <li key={`${t.file}:${t.line ?? t.name}`}>
                      <span className={stateClass(t.status)}>{t.status}</span> <code>{t.name}</code>
                      <span className="crit-tag">{t.file}{t.line ? `:${t.line}` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      <p className="criteria-note">Unplanned changes: {status.unplanned.checked ? `${Object.keys(status.unplanned.files).length}: ${status.unplanned.note}.` : status.unplanned.note}</p>
      {status.unplanned.checked && (
        <ul className="crit-tests">
          {Object.entries(status.unplanned.files).map(([f, commits]) => <li key={f}><code>{f}</code> <span className="crit-tag">{commits[0]}</span></li>)}
        </ul>
      )}
    </div>
  );
}

/** The diagram's description, folded to its first paragraph by default so the diagram keeps the screen. */
function About({ text }: { text: string }) {
  const [open, setOpen] = useState(() => localStorage.getItem("flow.about") === "open");
  const paras = text.split(/\n\s*\n/).map((p) => p.replace(/\n/g, " "));
  const toggle = () => setOpen((o) => (localStorage.setItem("flow.about", o ? "folded" : "open"), !o));
  return (
    <div className="about">
      {(open ? paras : paras.slice(0, 1)).map((para, i) => <p key={i}>{para}</p>)}
      {paras.length > 1 && (
        <button className="about-toggle" onClick={toggle}>{open ? "Show less" : `Show more (${paras.length - 1} more paragraph${paras.length > 2 ? "s" : ""})`}</button>
      )}
    </div>
  );
}

function FigureHead({ title, rev, prev, changes, highlight, onToggle, note, statusLegend, children }: { title: string; rev: Revision; prev: Revision | null; changes: Changes; highlight: boolean; onToggle: () => void; note?: string; statusLegend?: LegendItem[] | null; children?: React.ReactNode }) {
  const parts: string[] = [];
  if (changes) {
    if (changes.added) parts.push(`${changes.added} node${changes.added > 1 ? "s" : ""}`);
    if (changes.edges) parts.push(`${changes.edges} connection${changes.edges > 1 ? "s" : ""}`);
    if (changes.changed) parts.push(`${changes.changed} relabelled`);
  }
  const caption = !prev
    ? "First revision."
    : !highlight
      ? `Revision ${rev.n}. Change highlighting is off.`
      : changes && !parts.length
        ? `No new parts since r${prev.n}; layout or styling only.`
        : `Highlighted parts are new since r${prev.n}${parts.length ? ` (${parts.join(", ")})` : ""}.`;
  const about = aboutOf(rev.source);
  return (
    <>
      <h2>{title}</h2>
      {about && <About text={about} />}
      <p>
        {note && <><span className="figure-note">{note}</span><span className="sep" aria-hidden="true">·</span></>}
        {caption}
      </p>
      <Legend items={[...(statusLegend ?? []), ...legendOf(rev.source)]} highlightNote={prev && highlight && parts.length ? `Blue outline: changed since r${prev.n}` : null} />
      {children}
      {prev && (
        <label className="switch">
          <input type="checkbox" checked={highlight} onChange={onToggle} />
          <span className="switch-track" aria-hidden="true" />
          Highlight changes
        </label>
      )}
    </>
  );
}

function ExportMenu({ onPick, disabled }: { onPick: (k: "svg" | "png" | "svg-copy") => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", close);
    addEventListener("keydown", esc);
    return () => (removeEventListener("pointerdown", close), removeEventListener("keydown", esc));
  }, [open]);
  const pick = (k: "svg" | "png" | "svg-copy") => (setOpen(false), onPick(k));
  return (
    <div className="menu" ref={ref}>
      <button className="btn btn-primary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} disabled={disabled} title={disabled ? "Switch to the Diagram tab to export" : undefined}>
        <Icon.download /> Export <Icon.chevron />
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          <button role="menuitem" onClick={() => pick("svg")}>Download SVG<span>Vector, keeps text</span></button>
          <button role="menuitem" onClick={() => pick("png")}>Download PNG<span>2× resolution</span></button>
          <button role="menuitem" onClick={() => pick("svg-copy")}>Copy SVG markup<span>Paste into Figma or docs</span></button>
        </div>
      )}
    </div>
  );
}

function ChangesView({ revisions, rev }: { revisions: Revision[]; rev: Revision }) {
  const earlier = revisions.filter((r) => r.n < rev.n);
  const [baseN, setBaseN] = useState(earlier.at(-1)!.n);
  useEffect(() => setBaseN(revisions.filter((r) => r.n < rev.n).at(-1)!.n), [rev.n, revisions]);
  const base = revisions.find((r) => r.n === baseN) ?? earlier.at(-1)!;
  const parts = useMemo(() => diffLines(nl(base.source), nl(rev.source)), [base.source, rev.source]);
  const added = parts.filter((p) => p.added).reduce((s, p) => s + (p.count ?? 0), 0);
  const removed = parts.filter((p) => p.removed).reduce((s, p) => s + (p.count ?? 0), 0);
  let a = 0, b = 0;
  return (
    <div className="code-view">
      <div className="code-head">
        <label className="compare">
          Compare
          <select value={base.n} onChange={(e) => setBaseN(Number(e.target.value))}>
            {earlier.map((r) => <option key={r.n} value={r.n}>r{r.n}</option>)}
          </select>
          → r{rev.n}
        </label>
        <span><span className="add">+{added}</span> <span className="del">−{removed}</span></span>
      </div>
      <pre className="code">
        {parts.flatMap((p, pi) =>
          p.value.replace(/\n$/, "").split("\n").map((l, i) => {
            const kind = p.added ? "add" : p.removed ? "del" : "same";
            const la = p.added ? "" : ++a, lb = p.removed ? "" : ++b;
            return (
              <div className={`code-line diff-${kind}`} key={`${pi}-${i}`}>
                <span className="ln">{la}</span>
                <span className="ln">{lb}</span>
                <span className="sign">{p.added ? "+" : p.removed ? "−" : ""}</span>
                <span>{l || " "}</span>
              </div>
            );
          }),
        )}
      </pre>
    </div>
  );
}

function FeedbackPanel({ items, focusFid, onFocus, onResolve, onDelete, onComment, approved, onApprove }: { items: Feedback[]; focusFid: string | null; onFocus: (fid: string | null) => void; onResolve: (f: Feedback) => Promise<void>; onDelete: (f: Feedback) => Promise<void>; onComment: (text: string) => Promise<void>; approved: boolean; onApprove: () => Promise<void> }) {
  const open = items.filter((f) => f.status !== "resolved");
  const drafts = open.filter((f) => f.status === "draft").length;
  const done = items.filter((f) => f.status === "resolved").reverse();
  const [showDone, setShowDone] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if ((!text.trim() && !drafts) || busy) return;
    setBusy(true);
    try {
      await onComment(text.trim());
      setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel-body">
      <div className="panel-scroll">
        {!open.length && (
          <div className="empty">
            <Icon.comment />
            <p><strong>No open feedback.</strong> Click any node to comment, then send your comments to the agent together.</p>
          </div>
        )}
        <ol className="fb-list">
          {open.map((f, i) => (
            <FeedbackItem key={f.id} f={f} n={i + 1} active={focusFid === f.id} onFocus={onFocus} onResolve={onResolve} onDelete={onDelete} />
          ))}
        </ol>
        {done.length > 0 && (
          <>
            <button className="fb-toggle" aria-expanded={showDone} onClick={() => setShowDone((s) => !s)}>
              <Icon.chevron style={{ transform: showDone ? "none" : "rotate(-90deg)" }} /> Resolved <span className="count count-quiet">{done.length}</span>
            </button>
            {showDone && (
              <ol className="fb-list">
                {done.map((f) => <FeedbackItem key={f.id} f={f} active={focusFid === f.id} onFocus={onFocus} onResolve={onResolve} onDelete={onDelete} />)}
              </ol>
            )}
          </>
        )}
      </div>
      <form className="general" onSubmit={(e) => (e.preventDefault(), send())}>
        <textarea
          value={text}
          rows={2}
          placeholder={drafts ? "Overall note (optional)…" : "Feedback on the whole diagram…"}
          aria-label="Feedback on the whole diagram"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), send())}
        />
        {!drafts && !text.trim() && (
          <button type="button" className="btn" disabled={approved || busy} onClick={() => onApprove().catch(() => {})} title="Tell the agent this revision is good">
            <Icon.check /> {approved ? "Approved" : "Looks good"}
          </button>
        )}
        <button className="btn btn-coral" disabled={(!text.trim() && !drafts) || busy}>
          <Icon.send /> Send{drafts ? ` ${drafts + (text.trim() ? 1 : 0)}` : ""} to agent
        </button>
      </form>
    </div>
  );
}

function FeedbackItem({ f, n, active, onFocus, onResolve, onDelete }: { f: Feedback; n?: number; active: boolean; onFocus: (fid: string | null) => void; onResolve: (f: Feedback) => Promise<void>; onDelete: (f: Feedback) => Promise<void> }) {
  const resolved = f.status === "resolved";
  return (
    <li
      className={`fb${active ? " is-active" : ""}${resolved ? " is-resolved" : ""}`}
      onMouseEnter={() => f.nodeId && onFocus(f.id)}
      onMouseLeave={() => !active && onFocus(null)}
    >
      <button className="fb-main" onClick={() => onFocus(active ? null : f.id)} aria-pressed={active}>
        <span className="fb-head">
          <span className={`fb-pin${resolved ? " is-done" : ""}`}>{resolved ? <Icon.check /> : n}</span>
          <span className="fb-node">{f.nodeLabel ?? (f.nodeId ? f.nodeId : "Whole diagram")}</span>
          {f.status === "draft" && <span className="tag">Draft</span>}
          <span className="fb-time">{ago(f.createdAt)} · r{f.revision}</span>
        </span>
        <span className="fb-text">{f.text}</span>
        {resolved && (
          <span className="fb-reply">
            <span className="fb-resolved">Resolved in r{f.resolvedIn}</span>
            {f.reply && <span>{f.reply}</span>}
          </span>
        )}
      </button>
      <span className="fb-actions">
        {f.status !== "draft" && (
          <button className="btn btn-quiet btn-sm" onClick={() => onResolve(f).catch(() => {})}>
            {resolved ? <><Icon.undo /> Reopen</> : <><Icon.check /> Resolve</>}
          </button>
        )}
        <button className="icon-btn icon-btn-danger" onClick={() => onDelete(f).catch(() => {})} aria-label="Delete feedback"><Icon.trash /></button>
      </span>
    </li>
  );
}

function HistoryPanel({ revisions, current, latest, onPick }: { revisions: Revision[]; current: number; latest: number; onPick: (n: number) => void }) {
  const rows = useMemo(
    () =>
      revisions
        .map((r, i) => {
          const p = revisions[i - 1];
          let add = 0, del = 0;
          if (p) for (const c of diffLines(nl(p.source), nl(r.source))) c.added ? (add += c.count ?? 0) : c.removed && (del += c.count ?? 0);
          return { r, add, del, first: !p };
        })
        .reverse(),
    [revisions],
  );
  return (
    <div className="panel-body">
      <ol className="panel-scroll hist" aria-label="Revisions">
        {rows.map(({ r, add, del, first }) => (
          <li key={r.n}>
            <button className="hist-row" aria-current={r.n === current ? "true" : undefined} onClick={() => onPick(r.n)}>
              <span className="hist-n">r{r.n}</span>
              <span className="hist-body">
                <span className="hist-note">{r.note || (first ? "Created" : "No description")}</span>
                <span className="hist-meta">
                  {r.author} · {ago(r.createdAt)}
                  {r.n === latest && <span className="tag">Latest</span>}
                </span>
              </span>
              <span className="hist-delta">
                {first ? <span className="muted">new</span> : <><span className="add">+{add}</span> <span className="del">−{del}</span></>}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="panel-hint"><kbd>[</kbd> <kbd>]</kbd> step through revisions</p>
    </div>
  );
}

function NotFound({ id }: { id: string }) {
  const [dir, setDir] = useState<string | null>(null);
  useEffect(() => void fetch("/api/info").then((r) => r.json()).then((i) => setDir(i.dir ?? null)).catch(() => {}), []);
  return (
    <div className="onboarding">
      <h2>This viewer doesn’t have “{id}”</h2>
      <p>
        Each project has its own viewer, and this one serves <code className="inline">{dir ?? "another project"}</code>. The diagram was probably
        created in a different project: open the viewer link the agent printed for it, or run <code className="inline">/flow {id}</code> in that
        project’s pi session.
      </p>
    </div>
  );
}

function Onboarding() {
  const [path, setPath] = useState("<path-to-flow>/dist/server/mcp.js");
  useEffect(() => void fetch("/api/info").then((r) => r.json()).then((i) => i.mcpPath && setPath(i.mcpPath)).catch(() => {}), []);
  const cmd = `claude mcp add flow -- node ${path}`;
  return (
    <div className="onboarding">
      <h2>Give your agent a canvas</h2>
      <p>Flow shows Mermaid diagrams your agent creates over MCP, live, with every revision kept. Connect an agent, then ask it to draw something.</p>
      <ol>
        <li>
          <strong>Add the MCP server</strong>
          <code>{cmd}</code>
          <span>Any MCP client works: it is a stdio server. The first one started also serves this viewer.</span>
        </li>
        <li>
          <strong>Ask for a diagram</strong>
          <span>“Draw our checkout architecture as a Flow diagram.”</span>
        </li>
        <li>
          <strong>Watch it here</strong>
          <span>Click nodes to leave feedback; the agent reads it with <code className="inline">get_feedback</code>.</span>
        </li>
      </ol>
    </div>
  );
}
