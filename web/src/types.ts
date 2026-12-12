export type Revision = { n: number; source: string; note?: string; author: string; createdAt: string };
export type Feedback = {
  id: string;
  nodeId: string | null;
  nodeLabel?: string;
  text: string;
  revision: number;
  status: "draft" | "open" | "resolved";
  createdAt: string;
  resolvedIn?: number;
  reply?: string;
};
export type Diagram = { id: string; title: string; createdAt: string; updatedAt: string; revisions: Revision[]; feedback: Feedback[]; approved?: number };
export type DiagramSummary = { id: string; title: string; updatedAt: string; revision: number; openFeedback: number };

/** Status of the spec a diagram shows, written by an external tool (WhittleSpec's status script). */
export type ItemStatus = {
  key: string;
  state: "built" | "partial" | "planned" | "unconfirmed";
  change: "new" | "changed" | "removed";
  tasks: { n: number; done: boolean; says: string }[];
  plan: string | null;
  files: string[];
  outside_repo: boolean;
  flags: string[];
  /** Every item a box covers, when it covers more than one; key is then the first. */
  keys?: string[];
};
/** A test citing a criterion; status: passed, failed, skipped, pending (a placeholder), no result, ambiguous. */
export type TestStatus = { file: string; line?: number; name: string; tag: string; status: string };
export type Criterion = { id: string; text: string; state: "passing" | "failing" | "not run" | "untested"; demo?: boolean; tests: TestStatus[]; items: string[]; why?: Record<string, string[]>; tasks?: { n: number; done: boolean }[] };
export type SpecStatus = {
  version: number;
  commit: string;
  tests: string;
  spec: string;
  generated: string;
  tasks: { n: number; title: string; done: boolean; items: string[] }[];
  items: Record<string, ItemStatus>;
  criteria: Criterion[];
  neighbours?: { shown: { file: string; uses: string[]; used_by: string[] }[]; total: number };
  results?: { files: string[]; written: string | null; unmatched: { file: string; line: number; name: string | null; reason: string }[]; stale?: { newer: string[]; count: number } | null };
  note?: string;
  diagrams?: { title: string; asked_for: string | null; boxes: number; unknown_boxes: { box: string; item: string }[] }[];
  unshown?: string[];
  unplanned: { checked: boolean; commits: number; files: Record<string, string[]>; code?: string[]; note: string };
  architecture?: {
    state: "agree" | "differ" | "invalid" | "not checked";
    caused?: number;
    differences?: { kind: string; text: string; caused?: boolean }[];
    errors?: { message: string; file: string | null; line: number | null }[];
    why?: string;
  };
};

/** One legend entry: a colour swatch and what it means. */
export type LegendItem = { name: string; label: string; fill?: string; stroke?: string; dashed: boolean };
