"use strict";

// Runs clark-lark against a stand-in lark-cli, so no Feishu account is needed.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "clark-lark-test-"));
const fake = path.join(home, "fake-lark-cli");
const log = path.join(home, "calls.log");

fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
if (args[0] === "im") {
  const chat = args[args.indexOf("--chat-id") + 1];
  if (chat === "oc_denied") { console.log(JSON.stringify({ ok: false, error: { message: "no permission" } })); process.exit(1); }
  console.log(JSON.stringify({ ok: true, data: { has_more: false, messages: [
    { message_id: "om_1", chat_id: chat, create_time: "2026-11-24 10:00", update_time: "2026-11-24 10:00", msg_type: "text",
      content: "<at user_id=\\"ou_x\\">李四</at> 联调推迟到下周三", sender: { name: "张三" }, message_app_link: "https://example.com/msg/om_1" },
    { message_id: "om_2", chat_id: chat, create_time: "2026-11-24 10:05", msg_type: "post",
      content: JSON.stringify({ title: "", content: [[{ tag: "text", text: "收到" }]] }), sender: { name: "李四" } },
    { message_id: "om_3", chat_id: chat, create_time: "2026-11-24 10:06", deleted: true, content: "撤回", sender: { name: "李四" } }
  ] }, meta: { pagination: { complete: true } } }));
} else if (args[0] === "api") {
  console.log(JSON.stringify({ ok: true, data: { document: { document_id: "doc123", title: "报销 PRD v3" } } }));
} else if (args[0] === "docs") {
  console.log(JSON.stringify({ ok: true, data: { document: { document_id: "doc123", revision_id: 7, content: "# 报销 PRD\\n\\n首期只做差旅和餐饮。" } } }));
}
`);
fs.chmodSync(fake, 0o755);

function run(...args) {
  return spawnSync(path.join(root, "connectors/lark/clark-lark"), args, {
    encoding: "utf8",
    env: { ...process.env, CLARK_HOME: home, CLARK_LARK_CLI: fake },
  });
}

const readJsonl = (file) => fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));

test("chat messages become source records and the cursor advances only with --out", () => {
  const stdout = run("chat", "--chat-id", "oc_a", "--since", "2026-11-20");
  assert.equal(stdout.status, 0, stdout.stderr);
  assert.equal(fs.existsSync(path.join(home, "connectors/lark-cursors.json")), false);

  const out = path.join(home, "batch.jsonl");
  const result = run("chat", "--chat-id", "oc_a", "--out", out);
  assert.equal(result.status, 0, result.stderr);
  const records = readJsonl(out);
  assert.deepEqual(records.map((r) => r.id), ["lark-msg-om_1", "lark-msg-om_2"]);
  assert.equal(records[0].summary, "李四 联调推迟到下周三");
  assert.equal(records[0].locator, "https://example.com/msg/om_1");
  assert.equal(records[1].summary, "收到");
  assert.equal(records[1].locator, "lark:im/oc_a/om_2");

  const cursors = JSON.parse(fs.readFileSync(path.join(home, "connectors/lark-cursors.json"), "utf8"));
  assert.equal(cursors.oc_a, new Date("2026-11-24T10:06").toISOString());
  run("chat", "--chat-id", "oc_a", "--out", out);
  const lastCall = JSON.parse(fs.readFileSync(log, "utf8").trim().split("\n").pop());
  assert.equal(lastCall[lastCall.indexOf("--start") + 1], cursors.oc_a);
});

test("lark-cli errors are reported, not swallowed", () => {
  const result = run("chat", "--chat-id", "oc_denied");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /oc_denied: no permission/);
});

test("docs become one source with title and revision, and import cleanly", () => {
  const out = path.join(home, "doc.jsonl");
  const result = run("doc", "--doc", "https://example.com/docx/doc123", "--out", out);
  assert.equal(result.status, 0, result.stderr);
  const [record] = readJsonl(out);
  assert.equal(record.id, "lark-doc-doc123");
  assert.equal(record.title, "报销 PRD v3");
  assert.equal(record.revision, "7");

  const clark = (...args) => spawnSync(path.join(root, "bin/clark"), args, { encoding: "utf8", env: { ...process.env, CLARK_HOME: home } });
  assert.equal(clark("init").status, 0);
  const imported = clark("import", out);
  assert.equal(imported.status, 0, imported.stderr);
  const fact = clark("add-fact", "--source", "lark-doc-doc123", "--kind", "scope", "--text", "报销改版首期只覆盖差旅和餐饮两类");
  assert.equal(fact.status, 0, fact.stderr);
});
