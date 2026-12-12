import { diagramsDir, getDiagram, listDiagrams, type Diagram } from "./store.js";
import { stat, readdir } from "node:fs/promises";
import { join } from "node:path";

export const sourceBlock = (source: string) => "```mermaid\n" + source.trimEnd() + "\n```";

export const openFeedback = (d: Diagram) => d.feedback.filter((f) => f.status === "open");

export const formatFeedback = (items: Diagram["feedback"]) =>
  items
    .map(
      (f) =>
        `- [${f.id}] ${f.status === "open" ? "OPEN" : `resolved in r${f.resolvedIn}`} · ${
          f.kind === "edit"
            ? `the user edited the diagram themselves in r${f.revision} and asks you to adjust around it`
            : f.nodeId
              ? `node "${f.nodeId}"${f.nodeLabel ? ` (${f.nodeLabel})` : ""}`
              : "whole diagram"
        } · on r${f.revision}\n  ${f.text.replace(/\n/g, "\n  ")}`,
    )
    .join("\n");

/** Open feedback across diagrams (or one), formatted for an agent. Null when there is none. */
export async function pendingFeedbackReport(onlyId?: string): Promise<string | null> {
  const diagrams = (await listDiagrams()).filter((d) => (onlyId ? d.id === onlyId : true));
  const parts: string[] = [];
  for (const d of diagrams) {
    const open = openFeedback(d);
    if (!open.length) continue;
    const latest = d.revisions.at(-1)!;
    let block = `Diagram "${d.title}" (id: ${d.id}), latest r${latest.n}:\n${formatFeedback(open)}`;
    if (open.some((f) => f.kind === "edit"))
      block += `\n\nCurrent source (r${latest.n}, by ${latest.author}; keep the user's edits):\n${sourceBlock(latest.source)}`;
    parts.push(block);
  }
  return parts.length ? parts.join("\n\n") : null;
}

/** Cheap change detector: newest mtime of any diagram file. Viewer and other MCP processes write the same files. */
async function stamp(): Promise<number> {
  try {
    const names = (await readdir(diagramsDir())).filter((n) => n.endsWith(".json"));
    const times = await Promise.all(names.map((n) => stat(join(diagramsDir(), n)).then((s) => s.mtimeMs, () => 0)));
    return Math.max(0, ...times);
  } catch {
    return 0;
  }
}

export type Review = { kind: "feedback"; report: string } | { kind: "approved"; revision: number } | { kind: "gone" };

/**
 * Waits, with no time limit, for the user to finish reviewing diagram `id` at revision `rev`: either they send
 * new feedback (items that weren't open when we started) or press "Looks good" on rev or later.
 */
export async function waitForReview(id: string, rev: number, signal?: AbortSignal): Promise<Review> {
  const start = await getDiagram(id);
  if (!start) return { kind: "gone" };
  const known = new Set(openFeedback(start).map((f) => f.id));
  let last = -1;
  while (!signal?.aborted) {
    const s = await stamp();
    if (s !== last) {
      last = s;
      const d = await getDiagram(id);
      if (!d) return { kind: "gone" };
      const fresh = openFeedback(d).filter((f) => !known.has(f.id));
      if (fresh.length) {
        const latest = d.revisions.at(-1)!;
        let report = `The user reviewed "${d.title}" (id: ${d.id}) in the Flow viewer, latest r${latest.n}:\n${formatFeedback(fresh)}`;
        if (fresh.some((f) => f.kind === "edit")) report += `\n\nCurrent source (r${latest.n}, by ${latest.author}; keep the user's edits):\n${sourceBlock(latest.source)}`;
        return { kind: "feedback", report };
      }
      if ((d.approved ?? 0) >= rev) return { kind: "approved", revision: d.approved! };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { kind: "gone" };
}

export type Wait = { kind: "feedback" | "approved"; report: string } | { kind: "timeout" } | { kind: "aborted" };

/** Approved revision per diagram (or one), to tell a new "Looks good" from an old one. */
async function approvals(onlyId?: string): Promise<Map<string, number>> {
  const diagrams = (await listDiagrams()).filter((d) => (onlyId ? d.id === onlyId : true));
  return new Map(diagrams.map((d) => [d.id, d.approved ?? 0]));
}

/**
 * Waits until open feedback exists, the user presses "Looks good" on a diagram (one approved after the wait
 * began), `timeoutMs` passes, or `signal` aborts. Aborting ends the wait within one poll, so the agent's user
 * can interrupt it.
 */
export async function waitForFeedback(timeoutMs: number, onlyId?: string, signal?: AbortSignal): Promise<Wait> {
  const deadline = Date.now() + timeoutMs;
  const before = await approvals(onlyId);
  let last = -1;
  while (!signal?.aborted) {
    const s = await stamp();
    if (s !== last) {
      last = s;
      const report = await pendingFeedbackReport(onlyId);
      if (report) return { kind: "feedback", report };
      for (const d of (await listDiagrams()).filter((x) => (onlyId ? x.id === onlyId : true))) {
        if ((d.approved ?? 0) > (before.get(d.id) ?? 0))
          return { kind: "approved", report: `The user approved "${d.title}" (id: ${d.id}) r${d.approved} in the Flow viewer ("Looks good"). Carry on.` };
      }
    }
    if (Date.now() >= deadline) return { kind: "timeout" };
    await new Promise<void>((r) => {
      const t = setTimeout(r, 500);
      signal?.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
    });
  }
  return { kind: "aborted" };
}
