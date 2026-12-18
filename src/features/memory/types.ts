// Normalized model for the Memory & Learning screen (#182): Hermes REST `agent.learning_graph`
// nodes/edges/clusters (GET /api/learning/graph?profile=) plus node detail and mutations.
// No UI / navigation imports here so the bun tests can import these types directly.

/** `memory` = MEMORY.md / USER.md entries; `skill` = learned/profile skills. */
export type MemoryKind = 'memory' | 'skill';

/** Which built-in store a memory entry lives in: `memory` = MEMORY.md, `profile` = USER.md. */
export type MemorySource = 'memory' | 'profile';

/** A list row in the Memory & Learning screen (memory entry or learned skill). */
export interface MemoryItem {
  /** Server node id: skill name for skills, `memory:<source>:<index>:<fingerprint>` for memories. */
  id: string;
  kind: MemoryKind;
  /** Only for `kind: 'memory'`; null for skills. */
  source: MemorySource | null;
  /** Node label: skill name, or the memory's first line (server-truncated to 80 chars). */
  title: string;
  /** Short single-line plain-text preview for list rows. Memories: collapsed body without the title,
   *  max 100 chars (may be '' when the server's `memory` cards are absent). Skills: '' (the graph
   *  has no description). */
  preview: string;
  /** Skill category (or 'memory' for memory nodes); null when absent. */
  category: string | null;
  /** Epoch milliseconds for skills (server epoch seconds → ms). Always null for memories: the
   *  server's memory timestamp is the MEMORY.md/USER.md file mtime + index, not the entry's
   *  update time, so the UI must not label it as "updated". */
  timestamp: number | null;
  /** Skill use count (>= 0); null for memories (the server always reports 0 there). */
  useCount: number | null;
  /** Whether the skill is pinned (pinned skills cannot be deleted; server refuses). Memories: false. */
  pinned: boolean;
  /** `createdBy` from the server (e.g. 'agent', 'learn', 'memory'); null when absent. */
  createdBy: string | null;
  /** Skill lifecycle state (e.g. 'active'); null when absent. */
  state: string | null;
  /** Original index in the server's `nodes` array; preserves file order as a stable sort tiebreaker. */
  order: number;
}

/** One undirected relation between two present items (skill related_skills or memory→skill overlap). */
export interface MemoryEdge {
  source: string;
  target: string;
  /** Optional weight (the current REST payload omits it; reserved for future/other servers). */
  weight?: number;
}

/** A category count in the graph (server `clusters` / `stats.top_categories`). */
export interface MemoryCluster {
  category: string;
  count: number;
}

/** Normalized counts for the graph header/summary. `totalNodes`/`totalEdges` are always derived
 *  from the normalized `items`/`edges`; the others prefer server `stats` when present. */
export interface MemoryGraphStats {
  /** Learned skill nodes (`stats.learned_skills`, falling back to skill item count). */
  skills: number;
  /** Memory entries across MEMORY.md and USER.md (`stats.memory_nodes`). */
  memories: number;
  totalNodes: number;
  /** Skill–skill related_skills edges (`stats.related_edges`). */
  relatedEdges: number;
  /** Memory→skill overlap edges (`stats.memory_skill_edges`). */
  memorySkillEdges: number;
  totalEdges: number;
  /** Distinct categories including `memory` when memories exist (`stats.categories`). */
  categories: number;
  /** Nodes touched by at least one edge (`stats.linked_nodes`). */
  linkedNodes: number;
  /** Percent of skill nodes with no related_skills edge (`stats.isolated_pct`). */
  isolatedPct: number;
  /** Skills created by the agent (`stats.agent_created`). */
  agentCreated: number;
  /** Skills used at least once (`stats.used`). */
  used: number;
  /** Up to 8 most frequent categories, descending. */
  topCategories: MemoryCluster[];
}

/** Normalized `GET /api/learning/graph` payload. */
export interface MemoryGraph {
  /** All memory entries and learned skills, in server node order (use sortMemoryItems for display). */
  items: MemoryItem[];
  /** Undirected edges restricted to ids present in `items`, deduped, self-loops removed. */
  edges: MemoryEdge[];
  /** Server clusters (fallback derived from items when absent). */
  clusters: MemoryCluster[];
  stats: MemoryGraphStats;
}

/** Full content for the detail sheet (`GET /api/learning/node?id=&profile=`). Never persisted locally. */
export interface MemoryDetail {
  id: string;
  kind: MemoryKind;
  title: string;
  /** Full SKILL.md text for skills, raw memory entry for memories (no truncation). */
  content: string;
}

/** Tab filter values for the list. */
export type MemoryFilter = 'all' | 'memory' | 'user' | 'skill';

/** Counts per filter tab (always derived from the full item list, ignoring the search query). */
export interface MemoryFilterCounts {
  all: number;
  memory: number;
  user: number;
  skill: number;
}
