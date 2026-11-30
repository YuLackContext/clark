"use strict";

const fs = require("node:fs");
const { fail } = require("./db");
const { formatRecall, recall } = require("./recall");

// Regression cases for recall. Budgets are measured on the text packet the
// agent actually reads, not on the JSON.
function runCase(db, testCase) {
  const result = recall(db, testCase.query, { deep: Boolean(testCase.deep) });
  const bytes = Buffer.byteLength(formatRecall(result));
  const factText = result.facts.map((fact) => fact.text).join("\n");
  const thoughtText = result.thoughts.map((thought) => `${thought.text}\n${thought.rationale}`).join("\n");
  const checks = [];
  const check = (name, pass, detail = "") => checks.push({ name, pass, detail });
  if (testCase.expected_task) check("task", result.intent.task === testCase.expected_task, `got ${result.intent.task}`);
  if (testCase.expected_project) check("project", result.routes.some((r) => r.type === "project" && r.id === testCase.expected_project), `got ${result.routes.map((r) => r.id).join(",")}`);
  for (const pattern of testCase.required_patterns || []) check(`fact ~ ${pattern}`, new RegExp(pattern, "i").test(factText));
  for (const pattern of testCase.required_thought_patterns || []) check(`thought ~ ${pattern}`, new RegExp(pattern, "i").test(thoughtText));
  for (const pattern of testCase.forbidden_patterns || []) check(`no ${pattern}`, !new RegExp(pattern, "i").test(factText));
  if (testCase.max_bytes) check("size", bytes <= testCase.max_bytes, `${bytes} > ${testCase.max_bytes}`);
  return { id: testCase.id, pass: checks.every((c) => c.pass), bytes, facts: result.facts.length, checks };
}

function runEval(db, file) {
  if (!fs.existsSync(file)) fail(`eval cases not found: ${file}`);
  const cases = JSON.parse(fs.readFileSync(file, "utf8")).cases || [];
  if (!cases.length) fail("eval file has no cases");
  const results = cases.map((testCase) => runCase(db, testCase));
  const required = results.flatMap((r) => r.checks).filter((c) => c.name.startsWith("fact ~") || c.name.startsWith("thought ~"));
  return {
    passed: results.filter((r) => r.pass).length,
    total: results.length,
    hit_rate: required.length ? required.filter((c) => c.pass).length / required.length : 1,
    avg_bytes: Math.round(results.reduce((sum, r) => sum + r.bytes, 0) / results.length),
    results,
  };
}

module.exports = { runEval };
