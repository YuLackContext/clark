"use strict";

// Everything workspace-specific (topic vocabulary, intent keywords, review
// checklists) is data in config.json, so the retrieval code stays generic.

const fs = require("node:fs");
const path = require("node:path");

const VERSION = "0.1.0";
const PACKAGE_ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(PACKAGE_ROOT, "config", "default.json");

function clarkHome() {
  return path.resolve(process.env.CLARK_HOME || path.join(PACKAGE_ROOT, "memory"));
}

function configPath() {
  if (process.env.CLARK_CONFIG) return path.resolve(process.env.CLARK_CONFIG);
  const local = path.join(clarkHome(), "config.json");
  return fs.existsSync(local) ? local : DEFAULT_CONFIG;
}

function toRegExp(value, name) {
  if (typeof value !== "string" || !value) throw new Error(`config: ${name} must be a non-empty pattern string`);
  try {
    return new RegExp(value, "i");
  } catch (error) {
    throw new Error(`config: ${name} is not a valid pattern: ${error.message}`);
  }
}

function compile(raw, file) {
  const topics = (raw.topics || []).map((topic, index) => {
    if (!topic.id) throw new Error(`config: topics[${index}].id is required`);
    return {
      id: topic.id,
      label: topic.label || topic.id,
      pattern: topic.pattern ? toRegExp(topic.pattern, `topics.${topic.id}`) : null,
      // Match only the label an agent wrote, never the fact text. Use it for
      // words that appear incidentally everywhere (e.g. the tool's own name).
      labelOnly: Boolean(topic.label_only),
    };
  });
  if (!topics.some((topic) => topic.id === "general")) topics.push({ id: "general", label: "general", pattern: null, labelOnly: false });
  const intents = {};
  for (const [key, value] of Object.entries(raw.intents || {})) intents[key] = toRegExp(value, `intents.${key}`);
  return {
    file,
    topics,
    topicIds: new Set(topics.map((topic) => topic.id)),
    topicLabels: Object.fromEntries(topics.map((topic) => [topic.id, topic.label])),
    intents,
    focusKinds: (raw.focus_kinds || []).map((item) => ({ kind: item.kind, pattern: toRegExp(item.pattern, `focus_kinds.${item.kind}`) })),
    checklists: (raw.quality_checklists || []).map((item, index) => ({
      pattern: item.pattern ? toRegExp(item.pattern, `quality_checklists[${index}]`) : null,
      items: item.items || [],
    })),
    growth: { enabled: Boolean(raw.growth?.enabled) },
    freshnessHours: { normal: raw.freshness_hours?.normal ?? 72, strict: raw.freshness_hours?.strict ?? 24 },
  };
}

const cache = new Map();

function loadConfig() {
  const file = configPath();
  if (!cache.has(file)) {
    if (!fs.existsSync(file)) throw new Error(`config not found: ${file}`);
    cache.set(file, compile(JSON.parse(fs.readFileSync(file, "utf8")), file));
  }
  return cache.get(file);
}

module.exports = { DEFAULT_CONFIG, PACKAGE_ROOT, VERSION, clarkHome, configPath, loadConfig };
