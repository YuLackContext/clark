"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "clark-test-"));
process.env.CLARK_HOME = home;

const { openDatabase, dbPath } = require("../lib/db");
const memory = require("../lib/memory");
const { recall, formatRecall } = require("../lib/recall");
const { runEval } = require("../lib/eval");

function freshDb() {
  fs.rmSync(dbPath(), { force: true });
  return openDatabase(dbPath(), { create: true });
}

function seed(db) {
  memory.addProject(db, { id: "p1", title: "示例项目", aliases: ["示例"] });
  memory.addSource(db, { id: "s1", locator: "https://example.com/a", title: "纪要 A" });
  memory.addSource(db, { id: "s2", locator: "https://example.com/b", title: "纪要 B" });
}

test("facts require a source and keep history through supersedes", () => {
  const db = freshDb();
  seed(db);
  assert.throws(() => memory.addFact(db, { text: "没有来源的事实", project_id: "p1" }), /source/);
  const oldId = memory.addFact(db, { text: "上线时间定在 12 月 1 日", project_id: "p1", source_ids: "s1", kind: "plan" });
  const newId = memory.addFact(db, { text: "上线时间改到 12 月 8 日", project_id: "p1", source_ids: "s2", kind: "plan", supersedes_id: oldId });
  const rows = Object.fromEntries(db.prepare("SELECT id,status FROM facts").all().map((r) => [r.id, r.status]));
  assert.equal(rows[oldId], "superseded");
  assert.equal(rows[newId], "active");
  db.close();
});

test("invented kinds and topics are normalized and the original kept", () => {
  const db = freshDb();
  seed(db);
  const id = memory.addFact(db, { text: "2026-11-02 灰度推迟一周", project_id: "p1", source_ids: "s1", kind: "blocker", topic: "release_plan_1102" });
  const row = db.prepare("SELECT * FROM facts WHERE id=?").get(id);
  assert.equal(row.kind, "risk");
  assert.equal(row.kind_raw, "blocker");
  assert.equal(row.topic, "schedule");
  assert.equal(row.topic_raw, "release_plan_1102");
  assert.equal(row.valid_from, "2026-11-02");
  assert.equal(row.text, "灰度推迟一周", "leading date moves to valid_from");
  db.close();
});

test("thoughts need evidence, and validation needs new evidence", () => {
  const db = freshDb();
  seed(db);
  const factId = memory.addFact(db, { text: "首期用第三方服务", project_id: "p1", source_ids: "s1", kind: "decision" });
  assert.throws(() => memory.addThought(db, { kind: "decision_rule", text: "没有依据的判断" }), /linked fact or source/);
  const thoughtId = memory.addThought(db, { kind: "hypothesis", text: "第三方服务够用", fact_ids: factId });
  assert.throws(() => memory.updateThought(db, thoughtId, "validated", { fact_ids: factId }), /new evidence/);
  const resultId = memory.addFact(db, { text: "实测成功率 95%", project_id: "p1", source_ids: "s2", kind: "metric" });
  assert.equal(memory.updateThought(db, thoughtId, "validated", { fact_ids: resultId }).evidence_state, "validated");
  db.close();
});

test("a thought citing a superseded fact is flagged for review", () => {
  const db = freshDb();
  seed(db);
  const factId = memory.addFact(db, { text: "接口下周可用", project_id: "p1", source_ids: "s1" });
  const thoughtId = memory.addThought(db, { kind: "decision_rule", text: "接口可用后再排联调", fact_ids: factId });
  memory.addFact(db, { text: "接口推迟到月底", project_id: "p1", source_ids: "s2", supersedes_id: factId });
  assert.equal(db.prepare("SELECT evidence_state FROM thoughts WHERE id=?").get(thoughtId).evidence_state, "needs_review");
  assert.ok(memory.doctor(db).issues.some((issue) => issue.code === "thought_needs_review"));
  db.close();
});

test("turn receipts never store the message", () => {
  const db = freshDb();
  seed(db);
  const factId = memory.addFact(db, { text: "确定首期范围", project_id: "p1", source_ids: "s1" });
  const receipt = memory.recordTurn(db, { message: "这段对话内容不应落库", action: "keep", reason: "新决策", fact_ids: factId });
  assert.equal(receipt.message_stored, false);
  const dump = JSON.stringify(db.prepare("SELECT * FROM turn_reviews").all());
  assert.ok(!dump.includes("不应落库"));
  assert.throws(() => memory.recordTurn(db, { message: "x", action: "keep", reason: "r" }), /--fact or --thought/);
  db.close();
});

test("demo data passes the bundled recall eval within budget", () => {
  const db = freshDb();
  const result = memory.importRecords(db, path.join(root, "examples", "demo.jsonl"));
  assert.equal(result.imported.thought, 1, "fact_refs resolve inside one import");
  const report = runEval(db, path.join(root, "examples", "eval_cases.json"));
  assert.equal(report.passed, report.total, JSON.stringify(report.results.filter((r) => !r.pass), null, 2));
  const packet = formatRecall(recall(db, "报销 App 现在最大的风险是什么？"));
  assert.match(packet, /审批接口/);
  assert.ok(Buffer.byteLength(packet) < 3000);
  db.close();
});

test("CLI parses boolean flags before the query", () => {
  const out = execFileSync(path.join(root, "bin", "clark"), ["recall", "--json", "报销风险"], { env: { ...process.env, CLARK_HOME: home }, encoding: "utf8" });
  assert.equal(JSON.parse(out).query, "报销风险");
});

test.after(() => fs.rmSync(home, { recursive: true, force: true }));
