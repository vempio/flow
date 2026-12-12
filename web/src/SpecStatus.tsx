// A spec's status on its diagram: box colours, hover cards, task chips and the criteria panel.
// The status itself is computed outside Flow (WhittleSpec's status script) and only displayed here;
// everything that knows the status format lives in this file, so the general viewer in App.tsx doesn't.
import { useCallback, useMemo } from "react";
import { ago } from "./api";
import type { BoxStyle } from "./Canvas";
import { itemsOf, stepsOf, type BoxItem } from "./render";
import type { Criterion, ItemStatus, LegendItem, Revision, SpecStatus } from "./types";

/** What is lit up on the canvas: one task's items, or one criterion's items. */
export type Lit = { kind: "task" | "criterion"; key: string };

/** Everything the canvas needs from the status: the source to draw (with added boxes), box colours,
 *  legend entries, lit boxes and hover cards. */
export function useSpecStatus(rev: Revision | null, status: SpecStatus | null, around: boolean, lit: Lit | null) {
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
  }, [rev, unplannedNodes, aroundNodes]);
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
  const nodesFor = useCallback((lit: Lit): Set<string> => {
    if (!status) return new Set();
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
  }, [status, nodeItems, boxItem, nodeSteps]);
  const litNodes = useMemo(() => (lit && status ? nodesFor(lit) : null), [lit, status, nodesFor]);
  // Tasks no box of this diagram shows: every task should light something up.
  const darkTasks = useMemo(() => (status?.tasks ?? []).filter((t) => !nodesFor({ kind: "task", key: String(t.n) }).size).map((t) => t.n), [status, nodesFor]);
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
    if (!status) return null;
    const seen = new Map<string, LegendItem>();
    const add = (it: { change: ItemStatus["change"]; state: ItemStatus["state"] }) => {
      const st = styleFor(it.change, it.state);
      seen.set(`${it.change}-${it.state}`, { name: `${it.change}-${it.state}`, label: `${CHANGE_LABEL[it.change]}, ${PROGRESS[it.state].label}`, fill: st.fill, stroke: st.stroke, dashed: !!st.dash });
    };
    for (const node of nodeItems.keys()) {
      const it = boxItem(node);
      if (it) add(it);
    }
    for (const node of nodeSteps.keys()) {
      const it = stepState(node);
      if (it) add(it);
    }
    if (aroundNodes.size) seen.set("around", { name: "around", label: "Unchanged, uses or is used by the change", fill: AROUND_STYLE.fill, stroke: AROUND_STYLE.stroke, dashed: true });
    if (unplannedNodes.size) seen.set("unplanned", { name: "unplanned", label: "Built, but no task names it", fill: UNPLANNED_STYLE.fill, stroke: UNPLANNED_STYLE.stroke, dashed: false });
    return [...seen.values()];
  }, [status, nodeItems, boxItem, nodeSteps, stepState, unplannedNodes, aroundNodes]);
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
  // Whether any box names an item or a task at all; without that, nothing on the diagram can light up.
  const linked = nodeItems.size + nodeSteps.size > 0;
  return { shownSource, nodeItems, linked, litNodes, darkTasks, boxStyles, statusLegend, infoFor: status ? infoFor : undefined };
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

/** Item states from least to most finished; a box covering several items shows the first that occurs. */
const STATE_ORDER: ItemStatus["state"][] = ["planned", "partial", "unconfirmed", "built"];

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

/** Notices above the diagram, and one chip per task that lights up what the task delivers. `linked`: some box
 *  names an item or a task; `dark`: tasks no box of this diagram shows. */
export function TaskChips({ status, lit, onLight, linked, dark }: { status: SpecStatus; lit: Lit | null; onLight: (l: Lit | null) => void; linked: boolean; dark: number[] }) {
  const head = `Status of ${status.spec} at commit ${status.commit}, ${ago(status.generated)}; tests ${status.tests}.`;
  if (!linked)
    return (
      <div className="task-chips">
        <ModelNotice status={status} />
        <StaleNotice status={status} />
        <span className="task-chips-label">
          {head} No box on this diagram names an item or a task (a <code>%% item</code> or <code>%% step</code> line), so it can't show what a task delivers, and its colours are the diagram's own, not the spec's status.
        </span>
      </div>
    );
  return (
    <div className="task-chips">
      <ModelNotice status={status} />
      <StaleNotice status={status} />
      <span className="task-chips-label">{head} Show what a task delivers:</span>
      {status.tasks.map((t) => {
        const on = lit?.kind === "task" && lit.key === String(t.n);
        const none = dark.includes(t.n);
        return (
          <button key={t.n} className={`chip-task${on ? " is-on" : ""}${t.done ? " is-done" : ""}${none ? " is-dark" : ""}`} onClick={() => onLight(on ? null : { kind: "task", key: String(t.n) })} title={none ? `${t.title} (no box on this diagram shows it)` : t.title}>
            Task {t.n} {t.done ? "done" : "open"}
          </button>
        );
      })}
      {dark.length > 0 && (
        <p className="stale-notice">
          No box on this diagram shows {dark.length === 1 ? `task ${dark[0]}` : `tasks ${dark.slice(0, -1).join(", ")} and ${dark.at(-1)}`}, so it misses part of the change: a box for an item the task changes needs a <code>%% item</code> line, a step it delivers a <code>%% step</code> line.
        </p>
      )}
    </div>
  );
}

/** The side panel listing the spec's acceptance criteria with their citing tests and results. */
export function CriteriaPanel({ status, title, lit, onLight }: { status: SpecStatus; title: string; lit: Lit | null; onLight: (l: Lit | null) => void }) {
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
