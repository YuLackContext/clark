"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { clarkHome } = require("./config");

const SCHEMA_VERSION = "1";

class ClarkError extends Error {}

function fail(message) {
  throw new ClarkError(message);
}

function dbPath() {
  return path.join(clarkHome(), "clark.db");
}

function sha1(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex");
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeSpace(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function truncate(value, maxChars = 180) {
  const text = normalizeSpace(value);
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function ageHours(value) {
  if (!value) return Infinity;
  const text = String(value);
  const time = Date.parse(text.length === 10 ? `${text}T23:59:59` : text);
  return Number.isFinite(time) ? Math.max(0, (Date.now() - time) / 3_600_000) : Infinity;
}

function openDatabase(file = dbPath(), { create = false } = {}) {
  if (!create && !fs.existsSync(file)) fail(`no memory at ${file}; run \`clark init\` first or set CLARK_HOME`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
  initializeSchema(db);
  return db;
}

function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn();
    db.exec("COMMIT;");
    return result;
  } catch (error) {
    db.exec("ROLLBACK;");
    throw error;
  }
}

function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      stage TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      role TEXT NOT NULL DEFAULT '',
      project_ids_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      locator TEXT NOT NULL DEFAULT '',
      project_id TEXT REFERENCES projects(id),
      revision TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      local_path TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS facts (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id),
      topic TEXT NOT NULL DEFAULT 'general',
      kind TEXT NOT NULL DEFAULT 'fact',
      topic_raw TEXT NOT NULL DEFAULT '',
      kind_raw TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      confidence REAL NOT NULL DEFAULT 0.8,
      importance INTEGER NOT NULL DEFAULT 50,
      valid_from TEXT NOT NULL DEFAULT '',
      valid_to TEXT NOT NULL DEFAULT '',
      supersedes_id TEXT REFERENCES facts(id),
      content_hash TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_facts_scope ON facts(project_id, topic, status);
    CREATE TABLE IF NOT EXISTS fact_sources (
      fact_id TEXT NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      PRIMARY KEY(fact_id, source_id)
    );
    CREATE TABLE IF NOT EXISTS fact_people (
      fact_id TEXT NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
      person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      PRIMARY KEY(fact_id, person_id)
    );
    CREATE TABLE IF NOT EXISTS thoughts (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id),
      topic TEXT NOT NULL DEFAULT 'general',
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      evidence_state TEXT NOT NULL DEFAULT 'ungrounded',
      confidence REAL NOT NULL DEFAULT 0.6,
      importance INTEGER NOT NULL DEFAULT 60,
      supersedes_id TEXT REFERENCES thoughts(id),
      content_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thought_facts (
      thought_id TEXT NOT NULL REFERENCES thoughts(id) ON DELETE CASCADE,
      fact_id TEXT NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
      relation TEXT NOT NULL DEFAULT 'derived_from',
      PRIMARY KEY(thought_id, fact_id, relation)
    );
    CREATE TABLE IF NOT EXISTS thought_sources (
      thought_id TEXT NOT NULL REFERENCES thoughts(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      relation TEXT NOT NULL DEFAULT 'derived_from',
      PRIMARY KEY(thought_id, source_id, relation)
    );
    CREATE TABLE IF NOT EXISTS thought_links (
      from_thought_id TEXT NOT NULL REFERENCES thoughts(id) ON DELETE CASCADE,
      to_thought_id TEXT NOT NULL REFERENCES thoughts(id) ON DELETE CASCADE,
      relation TEXT NOT NULL DEFAULT 'related_to',
      PRIMARY KEY(from_thought_id, to_thought_id, relation),
      CHECK(from_thought_id != to_thought_id)
    );
    CREATE TABLE IF NOT EXISTS context_views (
      project_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      fact_ids_json TEXT NOT NULL DEFAULT '[]',
      generated_at TEXT NOT NULL,
      PRIMARY KEY(project_id, topic)
    );
    CREATE TABLE IF NOT EXISTS thinking_views (
      project_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      thought_ids_json TEXT NOT NULL DEFAULT '[]',
      generated_at TEXT NOT NULL,
      PRIMARY KEY(project_id, topic)
    );
    CREATE TABLE IF NOT EXISTS turn_reviews (
      turn_hash TEXT PRIMARY KEY,
      action TEXT NOT NULL CHECK(action IN ('keep', 'ignore')),
      reason TEXT NOT NULL DEFAULT '',
      fact_ids_json TEXT NOT NULL DEFAULT '[]',
      thought_ids_json TEXT NOT NULL DEFAULT '[]',
      message_chars INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT NOT NULL
    );
  `);
  db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version',?)").run(SCHEMA_VERSION);
}

module.exports = { ClarkError, ageHours, dbPath, fail, normalizeSpace, nowIso, openDatabase, parseJson, sha1, transaction, truncate };
