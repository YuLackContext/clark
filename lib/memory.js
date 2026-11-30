"use strict";

const fs = require("node:fs");
const { loadConfig } = require("./config");
const { ageHours, fail, normalizeSpace, nowIso, parseJson, sha1, transaction } = require("./db");

// ---------------------------------------------------------------------------
// Labels. Kinds and topics are a small fixed vocabulary; agents left alone
// invent a new label for nearly every fact, which quietly disables topic
// routing. Writes are normalized and the original label kept in *_raw.

const FACT_KINDS = ["status", "decision", "scope", "risk", "task", "metric", "plan", "summary", "preference", "fact"];
const KIND_ALIASES = {
  artifact: "status", current_state: "status", result: "status", delivery: "status", progress: "status",
  evaluation_result: "metric", finding: "fact", research: "fact", context: "fact", definition: "decision",
  clarification: "decision", requirement: "scope", principle: "preference", schedule: "plan", commitment: "task",
  action: "task", todo: "task", pending: "task", objective: "plan", goal: "plan", blocker: "risk", issue: "risk",
};
const THOUGHT_KINDS = new Set(["goal", "question", "hypothesis", "principle", "decision_rule", "solution", "reflection", "opportunity", "growth_gap"]);
const THOUGHT_STATUSES = new Set(["open", "active", "validated", "refuted", "superseded", "archived"]);
const THOUGHT_RELATIONS = new Set(["answers", "refines", "contradicts", "depends_on", "related_to"]);

function inferTopic(text) {
  const value = String(text || "").toLowerCase();
  return loadConfig().topics.find((topic) => topic.pattern && !topic.labelOnly && topic.pattern.test(value))?.id || "general";
}

function inferKind(text) {
  const value = String(text || "");
  if (/(风险|阻塞|依赖|可能延期|不确定|待确认|未决|risk|blocked)/i.test(value)) return "risk";
  if (/(决定|决策|确认|口径|主方案|不再|本期做|decided|agreed)/i.test(value)) return "decision";
  if (/(todo|待办|下一步|需要跟|负责人|owner|next step)/i.test(value)) return "task";
  if (/(目标|指标|通过率|渗透率|dau|p\d{2}|成功率|metric)/i.test(value)) return "metric";
  if (/(已完成|已上线|进展|开发中|上线|shipped|done|in progress)/i.test(value)) return "status";
  return "fact";
}

function normalizeKind(kind, text = "") {
  const value = String(kind || "").trim().toLowerCase();
  if (FACT_KINDS.includes(value)) return value;
  if (KIND_ALIASES[value]) return KIND_ALIASES[value];
  return inferKind(`${value} ${text}`);
}

function normalizeTopic(topic, text = "") {
  const config = loadConfig();
  const value = String(topic || "").trim();
  if (!value) return inferTopic(text);
  if (config.topicIds.has(value)) return value;
  const label = value.replace(/[_-]+/g, " ").toLowerCase();
  const byLabel = config.topics.find((item) => item.pattern && item.pattern.test(label));
  return byLabel ? byLabel.id : inferTopic(`${label} ${text}`);
}

function extractDate(text) {
  return String(text || "").match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] || "";
}

// "2026-11-22 用户决定…" repeats valid_from; keep the date in one place.
function stripLeadingDate(text, date) {
  if (!date) return text;
  const day = String(date).slice(0, 10);
  return text.startsWith(day) ? text.slice(day.length).replace(/^[\s，,：:]+/, "") : text;
}

function list(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Entities

function addProject(db, input) {
  if (!input.id || !input.title) fail("project needs id and title");
  db.prepare(`
    INSERT INTO projects(id,title,aliases_json,stage,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title,aliases_json=excluded.aliases_json,stage=excluded.stage,updated_at=excluded.updated_at
  `).run(input.id, input.title, JSON.stringify(list(input.aliases)), input.stage || "", nowIso());
  return input.id;
}

function addPerson(db, input) {
  if (!input.id || !input.name) fail("person needs id and name");
  const projectIds = list(input.project_ids);
  for (const id of projectIds) requireRow(db, "projects", id, "project");
  db.prepare(`
    INSERT INTO people(id,name,aliases_json,role,project_ids_json,updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,aliases_json=excluded.aliases_json,role=excluded.role,project_ids_json=excluded.project_ids_json,updated_at=excluded.updated_at
  `).run(input.id, input.name, JSON.stringify(list(input.aliases)), input.role || "", JSON.stringify(projectIds), nowIso());
  return input.id;
}

function addSource(db, input) {
  if (!input.id || !input.locator) fail("source needs id and locator");
  if (input.project_id) requireRow(db, "projects", input.project_id, "project");
  const now = nowIso();
  db.prepare(`
    INSERT INTO sources(id,type,title,locator,project_id,revision,summary,local_path,first_seen_at,last_seen_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET type=excluded.type,title=excluded.title,locator=excluded.locator,project_id=excluded.project_id,
      revision=excluded.revision,summary=excluded.summary,local_path=excluded.local_path,last_seen_at=excluded.last_seen_at
  `).run(input.id, input.source_type || "", input.title || input.id, input.locator, input.project_id || null, input.revision || "", input.summary || "", input.local_path || "", now, now);
  return input.id;
}

function requireRow(db, table, id, label) {
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id)) fail(`${label} does not exist: ${id}`);
}

// ---------------------------------------------------------------------------
// Facts

function addFact(db, input) {
  const sourceIds = list(input.source_ids);
  if (!sourceIds.length) fail("every fact needs at least one source");
  for (const id of sourceIds) requireRow(db, "sources", id, "source");
  if (input.project_id) requireRow(db, "projects", input.project_id, "project");
  if (input.supersedes_id) requireRow(db, "facts", input.supersedes_id, "superseded fact");
  const rawText = normalizeSpace(input.text);
  if (!rawText) fail("fact text is required");
  const validFrom = input.valid_from || extractDate(rawText) || nowIso().slice(0, 10);
  const text = stripLeadingDate(rawText, validFrom);
  const topic = normalizeTopic(input.topic, text);
  const kind = normalizeKind(input.kind || inferKind(text), text);
  const contentHash = sha1(`${input.project_id || ""}\n${text}`);
  const id = `fact_${contentHash.slice(0, 16)}`;
  const existing = db.prepare("SELECT id FROM facts WHERE content_hash=?").get(contentHash);
  if (!existing) {
    db.prepare(`
      INSERT INTO facts(id,project_id,topic,kind,topic_raw,kind_raw,text,confidence,importance,valid_from,supersedes_id,content_hash,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(id, input.project_id || null, topic, kind, input.topic || "", input.kind || "", text,
      Number(input.confidence ?? 0.8), Number(input.importance ?? 50), validFrom, input.supersedes_id || null, contentHash, nowIso());
  }
  const factId = existing?.id || id;
  for (const sourceId of sourceIds) db.prepare("INSERT OR IGNORE INTO fact_sources(fact_id,source_id) VALUES(?,?)").run(factId, sourceId);
  for (const personId of list(input.person_ids)) {
    requireRow(db, "people", personId, "person");
    db.prepare("INSERT OR IGNORE INTO fact_people(fact_id,person_id) VALUES(?,?)").run(factId, personId);
  }
  if (input.supersedes_id && input.supersedes_id !== factId) {
    db.prepare("UPDATE facts SET status='superseded',valid_to=? WHERE id=? AND status='active'").run(validFrom, input.supersedes_id);
    for (const row of db.prepare("SELECT DISTINCT thought_id FROM thought_facts WHERE fact_id=?").all(input.supersedes_id)) refreshEvidence(db, row.thought_id);
  }
  return factId;
}

// ---------------------------------------------------------------------------
// Thoughts: judgments kept apart from facts, always tied to evidence.

function evidenceState(db, thoughtId, status) {
  const facts = db.prepare("SELECT f.status FROM thought_facts tf JOIN facts f ON f.id=tf.fact_id WHERE tf.thought_id=?").all(thoughtId);
  const sources = db.prepare("SELECT COUNT(*) AS n FROM thought_sources WHERE thought_id=?").get(thoughtId).n;
  if (facts.some((fact) => fact.status !== "active")) return "needs_review";
  if ((status === "validated" || status === "refuted") && (facts.length || sources)) return status;
  if (facts.length) return "fact_grounded";
  if (sources) return "source_linked";
  return "ungrounded";
}

function refreshEvidence(db, thoughtId) {
  const thought = db.prepare("SELECT status FROM thoughts WHERE id=?").get(thoughtId);
  db.prepare("UPDATE thoughts SET evidence_state=? WHERE id=?").run(evidenceState(db, thoughtId, thought.status), thoughtId);
}

function addThought(db, input) {
  const text = normalizeSpace(input.text);
  if (!text) fail("thought text is required");
  const kind = input.kind || "reflection";
  if (!THOUGHT_KINDS.has(kind)) fail(`unknown thought kind: ${kind} (use ${[...THOUGHT_KINDS].join(", ")})`);
  const status = input.status || (kind === "question" || kind === "growth_gap" ? "open" : "active");
  if (!THOUGHT_STATUSES.has(status)) fail(`unknown thought status: ${status}`);
  const factIds = list(input.fact_ids);
  const sourceIds = list(input.source_ids);
  if (!factIds.length && !sourceIds.length) fail("a thought needs at least one linked fact or source");
  for (const id of factIds) requireRow(db, "facts", id, "fact");
  for (const id of sourceIds) requireRow(db, "sources", id, "source");
  // A judgment drawn from a project's fact belongs to that project unless told otherwise.
  const projectId = input.project_id || (factIds.length ? db.prepare("SELECT project_id FROM facts WHERE id=?").get(factIds[0]).project_id : null);
  if (projectId) requireRow(db, "projects", projectId, "project");
  if (input.supersedes_id) requireRow(db, "thoughts", input.supersedes_id, "superseded thought");
  const links = (input.links || []).map((link) => ({ id: link.id, relation: link.relation || "related_to" }));
  for (const link of links) {
    if (!THOUGHT_RELATIONS.has(link.relation)) fail(`unknown relation: ${link.relation}`);
    requireRow(db, "thoughts", link.id, "linked thought");
  }
  const rationale = normalizeSpace(input.rationale);
  const topic = normalizeTopic(input.topic, `${text} ${rationale}`);
  const contentHash = sha1(`${projectId || ""}\n${kind}\n${text}`);
  const id = `thought_${contentHash.slice(0, 16)}`;
  if (input.supersedes_id === id) fail("a thought cannot supersede itself");
  const now = nowIso();
  db.prepare(`
    INSERT INTO thoughts(id,project_id,topic,kind,text,rationale,status,confidence,importance,supersedes_id,content_hash,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(content_hash) DO UPDATE SET rationale=excluded.rationale,updated_at=excluded.updated_at
  `).run(id, projectId, topic, kind, text, rationale, status, Number(input.confidence ?? 0.6), Number(input.importance ?? 60), input.supersedes_id || null, contentHash, now, now);
  for (const factId of factIds) db.prepare("INSERT OR IGNORE INTO thought_facts(thought_id,fact_id) VALUES(?,?)").run(id, factId);
  for (const sourceId of sourceIds) db.prepare("INSERT OR IGNORE INTO thought_sources(thought_id,source_id) VALUES(?,?)").run(id, sourceId);
  for (const link of links) db.prepare("INSERT OR IGNORE INTO thought_links(from_thought_id,to_thought_id,relation) VALUES(?,?,?)").run(id, link.id, link.relation);
  if (input.supersedes_id) db.prepare("UPDATE thoughts SET status='superseded',updated_at=? WHERE id=?").run(now, input.supersedes_id);
  refreshEvidence(db, id);
  return id;
}

// validated / refuted must bring evidence the thought did not already cite.
function updateThought(db, thoughtId, status, evidence = {}) {
  if (!THOUGHT_STATUSES.has(status)) fail(`unknown thought status: ${status}`);
  requireRow(db, "thoughts", thoughtId, "thought");
  const factIds = list(evidence.fact_ids);
  const sourceIds = list(evidence.source_ids);
  for (const id of factIds) requireRow(db, "facts", id, "fact");
  for (const id of sourceIds) requireRow(db, "sources", id, "source");
  if (status === "validated" || status === "refuted") {
    const isNew = factIds.some((id) => !db.prepare("SELECT 1 FROM thought_facts WHERE thought_id=? AND fact_id=?").get(thoughtId, id))
      || sourceIds.some((id) => !db.prepare("SELECT 1 FROM thought_sources WHERE thought_id=? AND source_id=?").get(thoughtId, id));
    if (!isNew) fail(`${status} requires new evidence (--fact or --source not already linked)`);
  }
  const relation = status === "refuted" ? "contradicted_by" : status === "validated" ? "validated_by" : "derived_from";
  for (const id of factIds) db.prepare("INSERT OR IGNORE INTO thought_facts(thought_id,fact_id,relation) VALUES(?,?,?)").run(thoughtId, id, relation);
  for (const id of sourceIds) db.prepare("INSERT OR IGNORE INTO thought_sources(thought_id,source_id,relation) VALUES(?,?,?)").run(thoughtId, id, relation);
  db.prepare("UPDATE thoughts SET status=?,updated_at=? WHERE id=?").run(status, nowIso(), thoughtId);
  refreshEvidence(db, thoughtId);
  return db.prepare("SELECT * FROM thoughts WHERE id=?").get(thoughtId);
}

// ---------------------------------------------------------------------------
// Organizer: dedupe and rebuild the bounded per-project/topic views.

const VIEW_MAX_FACTS = 12;
const VIEW_MAX_CHARS = 2400;
const VIEW_MAX_THOUGHTS = 8;
const KIND_WEIGHT = { decision: 18, scope: 17, status: 16, risk: 16, task: 13, metric: 12, plan: 11, summary: 10, preference: 8, fact: 4 };

function factRank(fact) {
  let score = Number(fact.importance) * 2 + Number(fact.confidence) * 20 + (KIND_WEIGHT[fact.kind] || 6);
  const age = ageHours(fact.valid_from || fact.updated_at);
  score += age <= 72 ? 24 : age <= 24 * 14 ? 14 : age <= 24 * 60 ? 6 : 0;
  return score;
}

function dedupeFacts(db) {
  let removed = 0;
  const groups = db.prepare(`
    SELECT COALESCE(project_id,'') AS project_key, lower(trim(text)) AS normalized
    FROM facts WHERE status='active' GROUP BY project_key, normalized HAVING COUNT(*)>1
  `).all();
  for (const group of groups) {
    const rows = db.prepare(`
      SELECT id FROM facts WHERE COALESCE(project_id,'')=? AND lower(trim(text))=? AND status='active'
      ORDER BY importance DESC, confidence DESC, updated_at DESC
    `).all(group.project_key, group.normalized);
    for (const duplicate of rows.slice(1)) {
      db.prepare("INSERT OR IGNORE INTO fact_sources(fact_id,source_id) SELECT ?,source_id FROM fact_sources WHERE fact_id=?").run(rows[0].id, duplicate.id);
      db.prepare("DELETE FROM facts WHERE id=?").run(duplicate.id);
      removed += 1;
    }
  }
  return removed;
}

function buildViews(db) {
  const generatedAt = nowIso();
  db.exec("DELETE FROM context_views; DELETE FROM thinking_views;");
  const facts = db.prepare("SELECT * FROM facts WHERE status='active'").all();
  const groups = new Map();
  for (const fact of facts) {
    const project = fact.project_id || "_global";
    for (const topic of [fact.topic, "__all__"]) {
      const key = `${project}\u0000${topic}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(fact);
    }
  }
  const insertView = db.prepare("INSERT INTO context_views(project_id,topic,fact_ids_json,generated_at) VALUES(?,?,?,?)");
  for (const [key, rows] of groups) {
    const [project, topic] = key.split("\u0000");
    const selected = [];
    let chars = 0;
    for (const fact of rows.sort((a, b) => factRank(b) - factRank(a))) {
      if (selected.length >= VIEW_MAX_FACTS) break;
      if (selected.length && chars + fact.text.length > VIEW_MAX_CHARS) continue;
      selected.push(fact.id);
      chars += fact.text.length;
    }
    insertView.run(project, topic, JSON.stringify(selected), generatedAt);
  }
  const thoughts = db.prepare("SELECT * FROM thoughts WHERE status IN ('open','active','validated') AND evidence_state!='ungrounded'").all();
  const thoughtGroups = new Map();
  for (const thought of thoughts) {
    const project = thought.project_id || "_global";
    for (const topic of [thought.topic, "__all__"]) {
      const key = `${project}\u0000${topic}`;
      if (!thoughtGroups.has(key)) thoughtGroups.set(key, []);
      thoughtGroups.get(key).push(thought);
    }
  }
  const insertThinking = db.prepare("INSERT INTO thinking_views(project_id,topic,thought_ids_json,generated_at) VALUES(?,?,?,?)");
  const thoughtRank = (t) => Number(t.importance) + Number(t.confidence) * 20 + ({ validated: 16, active: 10, open: 6 }[t.status] || 0);
  for (const [key, rows] of thoughtGroups) {
    const [project, topic] = key.split("\u0000");
    insertThinking.run(project, topic, JSON.stringify(rows.sort((a, b) => thoughtRank(b) - thoughtRank(a)).slice(0, VIEW_MAX_THOUGHTS).map((t) => t.id)), generatedAt);
  }
  return { context_views: groups.size, thinking_views: thoughtGroups.size };
}

function organize(db) {
  const deduped = dedupeFacts(db);
  return { deduped_facts: deduped, ...buildViews(db) };
}

function normalizeLabels(db) {
  const counts = { facts: 0, thoughts: 0 };
  for (const row of db.prepare("SELECT id,topic,kind,topic_raw,kind_raw,text FROM facts").all()) {
    const topic = normalizeTopic(row.topic_raw || row.topic, row.text);
    const kind = normalizeKind(row.kind_raw || row.kind, row.text);
    if (topic === row.topic && kind === row.kind) continue;
    db.prepare("UPDATE facts SET topic=?,kind=?,topic_raw=COALESCE(NULLIF(topic_raw,''),?),kind_raw=COALESCE(NULLIF(kind_raw,''),?) WHERE id=?").run(topic, kind, row.topic, row.kind, row.id);
    counts.facts += 1;
  }
  for (const row of db.prepare("SELECT id,topic,text,rationale FROM thoughts").all()) {
    const topic = normalizeTopic(row.topic, `${row.text} ${row.rationale}`);
    if (topic === row.topic) continue;
    db.prepare("UPDATE thoughts SET topic=? WHERE id=?").run(topic, row.id);
    counts.thoughts += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Turn receipts: prove a write happened without storing the conversation.

function recordTurn(db, input) {
  if (!["keep", "ignore"].includes(input.action)) fail("action must be keep or ignore");
  if (!normalizeSpace(input.message)) fail("message is required");
  if (!normalizeSpace(input.reason)) fail("reason is required");
  const factIds = list(input.fact_ids);
  const thoughtIds = list(input.thought_ids);
  if (input.action === "keep" && !factIds.length && !thoughtIds.length) fail("keep needs at least one --fact or --thought");
  for (const id of factIds) requireRow(db, "facts", id, "fact");
  for (const id of thoughtIds) requireRow(db, "thoughts", id, "thought");
  const row = {
    turn_hash: sha1(normalizeSpace(input.message)),
    action: input.action,
    reason: normalizeSpace(input.reason),
    fact_ids_json: JSON.stringify(factIds),
    thought_ids_json: JSON.stringify(thoughtIds),
    message_chars: normalizeSpace(input.message).length,
    reviewed_at: nowIso(),
  };
  db.prepare(`
    INSERT OR REPLACE INTO turn_reviews(turn_hash,action,reason,fact_ids_json,thought_ids_json,message_chars,reviewed_at)
    VALUES(:turn_hash,:action,:reason,:fact_ids_json,:thought_ids_json,:message_chars,:reviewed_at)
  `).run(row);
  return { ...row, message_stored: false };
}

// ---------------------------------------------------------------------------
// Batch import: the connector interface. Any script that can emit JSON Lines
// of {type: project|person|source|fact|thought, ...} can feed Clark.

function importRecords(db, file) {
  if (!fs.existsSync(file)) fail(`import file not found: ${file}`);
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter((line) => line.trim());
  const counts = { project: 0, person: 0, source: 0, fact: 0, thought: 0 };
  const ids = [];
  const refs = new Map();
  transaction(db, () => {
    lines.forEach((line, index) => {
      let record;
      try {
        record = JSON.parse(line);
      } catch (error) {
        fail(`${file}:${index + 1} is not valid JSON: ${error.message}`);
      }
      const { type, ...data } = record;
      record = data;
      const handler = { project: addProject, person: addPerson, source: addSource, fact: addFact, thought: addThought }[type];
      if (!handler) fail(`${file}:${index + 1} has unknown type: ${type}`);
      // Records can point at facts/thoughts earlier in the same file by "ref",
      // since their real IDs are content hashes not known in advance.
      const resolve = (key) => {
        if (!refs.has(key)) fail(`${file}:${index + 1}: unknown ref ${key}`);
        return refs.get(key);
      };
      if (record.fact_refs) record.fact_ids = [...list(record.fact_ids), ...list(record.fact_refs).map(resolve)];
      if (record.supersedes_ref) record.supersedes_id = resolve(record.supersedes_ref);
      if (record.link_refs) record.links = [...(record.links || []), ...record.link_refs.map((link) => ({ id: resolve(link.ref), relation: link.relation }))];
      let id;
      try {
        id = handler(db, record);
      } catch (error) {
        fail(`${file}:${index + 1}: ${error.message}`);
      }
      if (record.ref) refs.set(record.ref, id);
      ids.push(id);
      counts[type] += 1;
    });
    organize(db);
  });
  return { imported: counts, ids };
}

// ---------------------------------------------------------------------------
// Health

function stats(db) {
  const one = (sql) => db.prepare(sql).get().n;
  return {
    projects: one("SELECT COUNT(*) AS n FROM projects"),
    people: one("SELECT COUNT(*) AS n FROM people"),
    sources: one("SELECT COUNT(*) AS n FROM sources"),
    active_facts: one("SELECT COUNT(*) AS n FROM facts WHERE status='active'"),
    superseded_facts: one("SELECT COUNT(*) AS n FROM facts WHERE status='superseded'"),
    thoughts: one("SELECT COUNT(*) AS n FROM thoughts WHERE status IN ('open','active','validated')"),
    turn_reviews: one("SELECT COUNT(*) AS n FROM turn_reviews"),
  };
}

function doctor(db) {
  const issues = [];
  const add = (level, code, message, ids = []) => issues.push({ level, code, message, ids: ids.slice(0, 10), count: ids.length });
  const ids = (sql) => db.prepare(sql).all().map((row) => row.id);
  const orphanFacts = ids("SELECT f.id FROM facts f WHERE f.status='active' AND NOT EXISTS (SELECT 1 FROM fact_sources s WHERE s.fact_id=f.id)");
  if (orphanFacts.length) add("error", "fact_without_source", "active facts with no source", orphanFacts);
  const ungrounded = ids("SELECT id FROM thoughts WHERE status IN ('open','active','validated') AND evidence_state='ungrounded'");
  if (ungrounded.length) add("error", "thought_without_evidence", "active thoughts with no linked fact or source", ungrounded);
  const needsReview = ids("SELECT id FROM thoughts WHERE status IN ('open','active','validated') AND evidence_state='needs_review'");
  if (needsReview.length) add("warning", "thought_needs_review", "thoughts that cite superseded facts", needsReview);
  const known = loadConfig().topicIds;
  const offVocab = db.prepare("SELECT id,topic FROM facts WHERE status='active'").all().filter((row) => !known.has(row.topic)).map((row) => row.id);
  if (offVocab.length) add("warning", "topic_not_in_config", "facts whose topic is not in config; run `clark normalize-labels`", offVocab);
  const lastView = db.prepare("SELECT MAX(generated_at) AS t FROM context_views").get().t || "";
  const lastFact = db.prepare("SELECT MAX(updated_at) AS t FROM facts").get().t || "";
  if (lastFact && lastFact > lastView) add("warning", "views_stale", "facts changed after the last organize; run `clark organize`");
  return { ok: !issues.some((issue) => issue.level === "error"), stats: stats(db), issues };
}

module.exports = {
  FACT_KINDS,
  addFact,
  addPerson,
  addProject,
  addSource,
  addThought,
  doctor,
  importRecords,
  inferTopic,
  list,
  normalizeKind,
  normalizeLabels,
  normalizeTopic,
  organize,
  parseJson,
  recordTurn,
  stats,
  updateThought,
};
