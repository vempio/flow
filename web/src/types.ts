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
};
export type TestStatus = { file: string; name: string; tag: string; match: number; confident: boolean; status: string };
export type Criterion = { id: string; text: string; state: "passing" | "failing" | "possible" | "untested"; tests: TestStatus[]; items: string[]; why?: Record<string, string[]>; tasks?: { n: number; done: boolean }[] };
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
  unplanned: { checked: boolean; commits: number; files: Record<string, string[]>; code?: string[]; note: string };
};
