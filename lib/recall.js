"use strict";

const { VERSION, loadConfig } = require("./config");
const { ageHours, normalizeSpace, parseJson, truncate } = require("./db");
const { inferTopic } = require("./memory");

const STOP_WORDS = new Set([
  "一个", "一些", "这个", "那个", "这些", "那些", "我们", "你们", "他们", "怎么", "什么", "一下", "现在", "当前",
  "需要", "可以", "可能", "信息", "问题", "方案", "记录", "帮我", "给我", "进行", "里面",
  "the", "and", "for", "with", "this", "that", "from", "into", "what", "how", "please",
]);

// Latin words plus every 2–4 character slice of CJK runs. Crude, but at
// personal-memory scale it beats an FTS index on size and is easy to reason about.
function tokenize(value) {
  const text = String(value || "").toLowerCase();
  const tokens = new Set();
  for (const token of text.match(/[a-z0-9_.-]+/g) || []) if (token.length >= 2 && !STOP_WORDS.has(token)) tokens.add(token);
  for (const chunk of text.match(/[㐀-鿿]+/g) || []) {
    if (chunk.length >= 2 && chunk.length <= 8 && !STOP_WORDS.has(chunk)) tokens.add(chunk);
    for (let size = 2; size <= Math.min(4, chunk.length); size += 1) {
      for (let i = 0; i <= chunk.length - size; i += 1) {
        const token = chunk.slice(i, i + size);
        if (!STOP_WORDS.has(token)) tokens.add(token);
      }
    }
  }
  return [...tokens];
}

function parseIntent(query) {
  const config = loadConfig();
  const q = String(query || "").toLowerCase();
  const test = (name) => Boolean(config.intents[name]?.test(q));
  const intent = {
    evidence: test("evidence"),
    freshness: test("freshness"),
    strict_freshness: test("strict_freshness"),
    depth: test("deep") ? "deep" : "standard",
    growth: config.growth.enabled && test("growth"),
    focus_kind: config.focusKinds.find((item) => item.pattern.test(q))?.kind || "",
  };
  intent.task = test("memory_system") ? "memory_system"
    : intent.growth ? "growth"
      : test("capture") ? "capture"
        : test("project_work") ? "project_work"
          : test("meeting") ? "meeting"
            : test("people") ? "people"
              : intent.evidence ? "source_trace" : "light_question";
  const deep = intent.depth === "deep";
  intent.max_facts = deep ? 12 : intent.task === "project_work" ? 8 : intent.task === "capture" ? 4 : 5;
  intent.max_thoughts = deep ? 6 : intent.growth || intent.task === "memory_system" ? 4 : 3;
  return intent;
}

function fieldScore(query, tokens, fields) {
  const q = String(query || "").toLowerCase().trim();
  let score = 0;
  const matched = new Set();
  for (const [value, weight] of fields) {
    const text = String(value || "").toLowerCase();
    if (!text) continue;
    if (q.length >= 2 && text.includes(q)) score += 80 * weight;
    for (const token of tokens) {
      if (!text.includes(token)) continue;
      score += weight * (token.length >= 4 ? 2.2 : token.length === 3 ? 1.5 : 0.7);
      matched.add(token);
    }
  }
  return { score, matched: [...matched].sort((a, b) => b.length - a.length).slice(0, 8) };
}

function exactNameScore(query, names, base) {
  const q = String(query || "").toLowerCase();
  let best = { score: 0, exact: "" };
  for (const raw of names) {
    const name = String(raw || "").toLowerCase().trim();
    if (name.length < 2 || !q.includes(name)) continue;
    const score = base + Math.min(50, name.length * 4);
    if (score > best.score) best = { score, exact: raw };
  }
  return best;
}

function recencyBonus(date) {
  const days = ageHours(date) / 24;
  return days <= 2 ? 12 : days <= 14 ? 5 : 0;
}

function scoreFact(query, tokens, fact, topic) {
  const scored = fieldScore(query, tokens, [[fact.topic, 10], [fact.kind, 5], [fact.text, 3], [fact.project_title, 5]]);
  let score = scored.score + Number(fact.importance) * 0.08 + recencyBonus(fact.valid_from);
  if (topic !== "general" && (fact.topic === topic || inferTopic(fact.text) === topic)) score += 55;
  return { score, matched: scored.matched };
}

function buildRoutes(db, query, intent, tokens, facts, topic) {
  const factScores = facts.map((fact) => ({ fact, ...scoreFact(query, tokens, fact, topic) }));
  const projects = db.prepare("SELECT * FROM projects").all().map((project) => {
    const aliases = [project.title, project.id, ...parseJson(project.aliases_json, [])];
    const exact = exactNameScore(query, aliases, 150);
    const own = fieldScore(query, tokens, [[project.title, 12], [aliases.join(" "), 14], [project.stage, 4]]);
    const support = factScores.filter((item) => item.fact.project_id === project.id).sort((a, b) => b.score - a.score).slice(0, 5)
      .reduce((sum, item, index) => sum + Math.max(0, item.score) * (index === 0 ? 0.22 : 0.08), 0);
    return { type: "project", id: project.id, title: project.title, score: exact.score + own.score + support, exact: exact.exact };
  });
  const people = db.prepare("SELECT * FROM people").all().map((person) => {
    const aliases = [person.name, ...parseJson(person.aliases_json, [])];
    const exact = exactNameScore(query, aliases, 190);
    const own = fieldScore(query, tokens, [[aliases.join(" "), 15], [person.role, 5]]);
    return { type: "person", id: person.id, title: person.name, score: exact.score + own.score, exact: exact.exact, project_ids: parseJson(person.project_ids_json, []) };
  });
  let routes = [...projects, ...people].filter((item) => item.score > 0).sort((a, b) => b.score - a.score);
  const top = routes[0]?.score || 0;
  routes = routes.filter((item, index) => index === 0 || item.score >= Math.max(20, top * 0.18));
  // Questions about Clark itself only pull in entities the user named;
  // loose token overlap otherwise drags unrelated projects in.
  if (intent.task === "memory_system") routes = [{ type: "system", id: "clark", title: "Clark", score: 999, exact: "clark" }, ...routes.filter((item) => item.exact)];
  return { routes: routes.slice(0, 3), factScores };
}

function selectedProjects(routes, intent) {
  const ids = routes.filter((item) => item.type === "project" && item.score >= 25).map((item) => item.id);
  // A weak but unopposed project match still scopes the answer; without this,
  // project-level thoughts vanish whenever the question omits the project name.
  if (!ids.length && routes[0]?.type === "project") ids.push(routes[0].id);
  for (const person of routes.filter((item) => item.type === "person")) for (const id of person.project_ids) if (!ids.includes(id)) ids.push(id);
  return ids.slice(0, intent.depth === "deep" ? 2 : 1);
}

function applyViewBoosts(db, factScores, projectIds, intent, topic) {
  const scopes = intent.task === "memory_system" ? ["_global", ...projectIds] : projectIds.length ? projectIds : ["_global"];
  const exactTopic = intent.task === "memory_system" ? "clark" : topic;
  const rows = db.prepare(`SELECT * FROM context_views WHERE project_id IN (${scopes.map(() => "?").join(",")})`).all(...scopes)
    .filter((row) => row.topic === exactTopic || row.topic === "__all__");
  const boosts = new Map();
  for (const row of rows) {
    const base = row.topic === exactTopic ? 42 : 10;
    parseJson(row.fact_ids_json, []).forEach((id, index) => boosts.set(id, Math.max(boosts.get(id) || 0, base + Math.max(0, 12 - index))));
  }
  for (const item of factScores) item.score += boosts.get(item.fact.id) || 0;
  return rows.map((row) => `${row.project_id}/${row.topic}`);
}

function desiredKinds(intent) {
  if (intent.focus_kind && intent.task === "light_question") return [intent.focus_kind];
  return {
    project_work: ["summary", "status", "decision", "risk", "task", "metric"],
    meeting: ["decision", "task", "status", "risk"],
    capture: ["summary", "status"],
    people: ["decision", "task", "status"],
  }[intent.task] || ["summary", "status", "decision", "risk"];
}

function selectFacts(db, factScores, routes, projectIds, intent, topic) {
  let candidates;
  if (intent.task === "memory_system") {
    candidates = factScores.filter((item) => item.fact.topic === "clark");
  } else {
    const people = routes.filter((item) => item.type === "person");
    const names = people.flatMap((item) => [item.title, item.exact]).filter(Boolean);
    const personFacts = new Set(people.flatMap((item) => db.prepare("SELECT fact_id FROM fact_people WHERE person_id=?").all(item.id).map((row) => row.fact_id)));
    const aboutPerson = (fact) => personFacts.has(fact.id) || names.some((name) => fact.text.includes(name));
    if (projectIds.length || people.length) {
      candidates = factScores.filter((item) => projectIds.includes(item.fact.project_id) || aboutPerson(item.fact));
    } else {
      // Nothing routed: fall back to a plain search over everything.
      candidates = factScores.filter((item) => item.matched.length);
    }
    if (topic !== "general") {
      const onTopic = candidates.filter((item) => item.fact.topic === topic || inferTopic(item.fact.text) === topic);
      if (onTopic.length >= 2) candidates = onTopic;
    }
  }
  if (intent.focus_kind) for (const item of candidates) if (item.fact.kind === intent.focus_kind) item.score += 75;
  candidates.sort((a, b) => b.score - a.score || b.fact.importance - a.fact.importance || String(b.fact.valid_from).localeCompare(String(a.fact.valid_from)));
  // Best answer first, then fill kind slots for coverage, but only with facts
  // at least half as relevant; a weak "summary" must not push the answer out.
  const selected = candidates.slice(0, 1);
  const floor = (candidates[0]?.score || 0) * 0.5;
  for (const kind of desiredKinds(intent)) {
    const item = candidates.find((c) => c.fact.kind === kind && !selected.includes(c) && c.score >= floor && c.score >= 12);
    if (item) selected.push(item);
  }
  for (const item of candidates) {
    if (selected.length >= intent.max_facts) break;
    if (selected.includes(item) || (item.score < 8 && selected.length)) continue;
    selected.push(item);
  }
  return selected.slice(0, intent.max_facts).sort((a, b) => b.score - a.score);
}

function selectThoughts(db, query, tokens, intent, projectIds, topic) {
  const scopes = ["_global", ...projectIds];
  const boosts = new Map();
  for (const row of db.prepare(`SELECT * FROM thinking_views WHERE project_id IN (${scopes.map(() => "?").join(",")})`).all(...scopes)) {
    const base = topic !== "general" && row.topic === topic ? 28 : row.topic === "__all__" ? 8 : 0;
    parseJson(row.thought_ids_json, []).forEach((id, index) => boosts.set(id, Math.max(boosts.get(id) || 0, base + Math.max(0, 8 - index))));
  }
  const wantsThinking = intent.growth || ["memory_system", "project_work"].includes(intent.task)
    || /(怎么做|为什么|怎么判断|取舍|复盘|以后|经验|原则|解法|建议|why|should|how to)/i.test(query);
  if (!wantsThinking) return [];
  const rows = db.prepare(`
    SELECT t.*, GROUP_CONCAT(DISTINCT tf.fact_id) AS fact_ids, GROUP_CONCAT(DISTINCT ts.source_id) AS source_ids
    FROM thoughts t LEFT JOIN thought_facts tf ON tf.thought_id=t.id LEFT JOIN thought_sources ts ON ts.thought_id=t.id
    WHERE t.status IN ('open','active','validated') AND t.evidence_state!='ungrounded'
    GROUP BY t.id
  `).all().filter((t) => t.project_id === null || projectIds.includes(t.project_id));
  const candidates = rows.map((thought) => {
    const scored = fieldScore(query, tokens, [[thought.topic, 9], [thought.kind, 7], [thought.text, 4], [thought.rationale, 2]]);
    let score = scored.score + Number(thought.importance) * 0.1 + Number(thought.confidence) * 8 + (boosts.get(thought.id) || 0);
    if (topic !== "general" && thought.topic === topic) score += 48;
    score += { validated: 16, active: 10, open: 6 }[thought.status] || 0;
    score += { validated: 12, fact_grounded: 8, source_linked: 4 }[thought.evidence_state] || 0;
    return { thought, score };
  });
  const byId = new Map(candidates.map((item) => [item.thought.id, item]));
  for (const link of db.prepare("SELECT * FROM thought_links").all()) {
    const from = byId.get(link.from_thought_id);
    const to = byId.get(link.to_thought_id);
    if (!from || !to) continue;
    const bonus = link.relation === "answers" ? 42 : 24;
    if (from.score >= 35) to.score += bonus;
    if (to.score >= 35) from.score += bonus;
  }
  const ranked = candidates.filter((item) => item.thought.project_id || item.score >= 55 || intent.task === "memory_system" || intent.growth)
    .sort((a, b) => b.score - a.score);
  const selected = [];
  const add = (item) => { if (item && !selected.includes(item)) selected.push(item); };
  if (intent.task === "memory_system" || intent.growth) add(ranked.find((item) => item.thought.kind === "goal"));
  if (intent.growth) add(ranked.find((item) => item.thought.kind === "growth_gap"));
  for (const item of ranked) { if (selected.length >= intent.max_thoughts) break; add(item); }
  return selected.slice(0, intent.max_thoughts);
}

function freshness(db, intent, facts) {
  if (intent.evidence) return { required: true, reason: "问题要原文、引用或出处" };
  if (!intent.freshness) return { required: false, reason: "不要求最新" };
  const config = loadConfig();
  const threshold = intent.strict_freshness ? config.freshnessHours.strict : config.freshnessHours.normal;
  const newest = Math.min(...facts.map((fact) => ageHours(fact.valid_from || fact.updated_at)), Infinity);
  return newest > threshold
    ? { required: true, reason: `问题要最新信息，但最近一条相关事实已超过 ${threshold} 小时` }
    : { required: false, reason: `相关事实在 ${threshold} 小时内` };
}

function chooseSources(db, facts, thoughts, limit) {
  const ids = [...new Set([...facts, ...thoughts].flatMap((row) => String(row.source_ids || "").split(",")).filter(Boolean))];
  return ids.slice(0, limit).map((id) => db.prepare("SELECT id,type,title,locator,local_path,revision FROM sources WHERE id=?").get(id)).filter(Boolean);
}

function recall(db, query, options = {}) {
  const q = normalizeSpace(query);
  if (!q) throw new Error("query is required");
  const config = loadConfig();
  const intent = parseIntent(q);
  if (options.deep) Object.assign(intent, { depth: "deep", max_facts: 12, max_thoughts: 6 });
  const tokens = tokenize(q);
  const topic = inferTopic(q);
  const facts = db.prepare(`
    SELECT f.*, p.title AS project_title, GROUP_CONCAT(fs.source_id) AS source_ids
    FROM facts f LEFT JOIN projects p ON p.id=f.project_id LEFT JOIN fact_sources fs ON fs.fact_id=f.id
    WHERE f.status='active' GROUP BY f.id
  `).all();
  const { routes, factScores } = buildRoutes(db, q, intent, tokens, facts, topic);
  const projectIds = selectedProjects(routes, intent);
  const views = applyViewBoosts(db, factScores, projectIds, intent, topic);
  const selectedFacts = selectFacts(db, factScores, routes, projectIds, intent, topic).map((item) => item.fact);
  const selectedThoughts = selectThoughts(db, q, tokens, intent, projectIds, topic).map((item) => item.thought);
  const fresh = freshness(db, intent, selectedFacts);
  const kinds = desiredKinds(intent);
  const present = new Set(selectedFacts.map((fact) => fact.kind));
  const checklist = intent.task === "project_work" || intent.depth === "deep"
    ? config.checklists.find((item) => !item.pattern || item.pattern.test(q.toLowerCase()))?.items || [] : [];
  const width = intent.depth === "deep" ? 220 : 150;
  return {
    version: VERSION,
    query: q,
    intent,
    topic,
    routes: routes.map(({ type, id, title, score }) => ({ type, id, title, score: Math.round(score) })),
    facts: selectedFacts.map((fact) => ({
      id: fact.id, project_id: fact.project_id, topic: fact.topic, kind: fact.kind, text: truncate(fact.text, width),
      valid_from: fact.valid_from, source_ids: String(fact.source_ids || "").split(",").filter(Boolean).slice(0, 3),
    })),
    thoughts: selectedThoughts.map((thought) => ({
      id: thought.id, kind: thought.kind, status: thought.status, evidence_state: thought.evidence_state,
      text: truncate(thought.text, width), rationale: truncate(thought.rationale, 120),
      fact_ids: String(thought.fact_ids || "").split(",").filter(Boolean).slice(0, 3),
      source_ids: String(thought.source_ids || "").split(",").filter(Boolean).slice(0, 3),
    })),
    missing_kinds: kinds.filter((kind) => !present.has(kind)),
    checklist,
    freshness: fresh,
    sources: fresh.required || intent.depth === "deep" ? chooseSources(db, selectedFacts, selectedThoughts, 3) : [],
    context_views: views,
  };
}

function formatRecall(result) {
  const labels = loadConfig().topicLabels;
  const lines = [`Clark recall | ${result.intent.task}${result.intent.depth === "deep" ? " | deep" : ""}`];
  lines.push(result.routes.length ? `Scope: ${result.routes.map((r) => `${r.type}:${r.title}`).join(" · ")}` : "Scope: none（没有匹配的项目或人，先确认范围，别猜）");
  if (result.facts.length) {
    lines.push("Facts:");
    for (const fact of result.facts) {
      const source = fact.source_ids[0] ? ` ← ${fact.source_ids[0]}` : "";
      lines.push(`- [${fact.kind}/${labels[fact.topic] || fact.topic} ${fact.valid_from}] ${truncate(fact.text, 100)}${source}`);
    }
  } else {
    lines.push("Facts: none");
  }
  if (result.thoughts.length) {
    lines.push("Thinking（历史判断，不是事实）:");
    for (const thought of result.thoughts) {
      const basis = thought.fact_ids[0] || thought.source_ids[0] || "";
      lines.push(`- [${thought.kind}/${thought.status}] ${truncate(thought.text, 100)}${basis ? ` ← ${basis}` : ""}`);
    }
  }
  if (result.missing_kinds.length) lines.push(`Missing: ${result.missing_kinds.join(" ")}`);
  if (result.checklist.length) lines.push(`Check: ${result.checklist.join(" / ")}`);
  if (result.freshness.required) {
    lines.push(`Source required: ${result.freshness.reason}`);
    for (const source of result.sources) lines.push(`- ${source.title}: ${source.locator}`);
  }
  return `${lines.join("\n")}\n`;
}

module.exports = { formatRecall, parseIntent, recall, tokenize };
