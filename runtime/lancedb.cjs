'use strict';

const fs = require('node:fs');
const path = require('node:path');

function createFallbackModule() {
  class FallbackTable {
    constructor(db, name) { this.db = db; this.name = name; }
    get rows() { return this.db.tables[this.name] || []; }
    async add(rows) { this.db.tables[this.name] = [...this.rows, ...rows]; await this.db.save(); }
    async countRows(filter) { return this.rows.filter((row) => matchesFilter(row, filter)).length; }
    async delete(filter) { this.db.tables[this.name] = this.rows.filter((row) => !matchesFilter(row, filter)); await this.db.save(); }
    query() { return new FallbackQuery(this.rows); }
    vectorSearch(vector) { return new FallbackQuery(this.rows, vector); }
    async version() { return this.db.version; }
  }

  class FallbackQuery {
    constructor(rows, vector) { this.rows = rows; this.filter = null; this.start = 0; this.size = Infinity; this.vector = vector; }
    where(filter) { this.filter = filter; return this; }
    offset(value) { this.start = value; return this; }
    limit(value) { this.size = value; return this; }
    async toArray() {
      let rows = this.rows.filter((row) => !this.filter || matchesFilter(row, this.filter));
      if (this.vector) rows = rows.map((row) => ({ ...row, _distance: cosineDistance(this.vector, row.vector || []) })).sort((a, b) => a._distance - b._distance);
      return rows.slice(this.start, this.start + this.size);
    }
  }

  class FallbackDb {
    constructor(uri) { this.uri = uri; this.file = path.join(uri, '__aceharness-fallback.json'); this.version = 1; this.tables = {}; this.load(); }
    load() { try { const data = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.tables = data.tables || {}; this.version = data.version || 1; } catch {} }
    async save() { fs.mkdirSync(this.uri, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ version: this.version, tables: this.tables })); this.version += 1; }
    async tableNames() { return Object.keys(this.tables); }
    async createTable(name, rows) { this.tables[name] = rows || []; await this.save(); return new FallbackTable(this, name); }
    async openTable(name) { if (!this.tables[name]) throw new Error(`Table not found: ${name}`); return new FallbackTable(this, name); }
    async dropTable(name) { delete this.tables[name]; await this.save(); }
  }

  const databases = new Map();
  return { connect: async (uri) => { const key = String(uri); if (!databases.has(key)) databases.set(key, new FallbackDb(key)); return databases.get(key); } };
}

function matchesFilter(row, filter) {
  if (!filter) return true;
  const clauses = String(filter).replace(/[()]/g, '').split(/\s+AND\s+/i);
  return clauses.every((clause) => clause.split(/\s+OR\s+/i).some((part) => {
    const match = part.trim().match(/^([A-Za-z0-9_]+)\s*=\s*'((?:''|[^'])*)'$/);
    if (!match) return true;
    return String(row[match[1]] ?? '').replace(/'/g, "''") === match[2];
  }));
}
function cosineDistance(left, right) {
  if (!left.length || left.length !== right.length) return 1;
  let dot = 0; let leftNorm = 0; let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) { dot += left[index] * right[index]; leftNorm += left[index] ** 2; rightNorm += right[index] ** 2; }
  return 1 - dot / ((Math.sqrt(leftNorm) * Math.sqrt(rightNorm)) || 1);
}

function loadLanceDb() {
  try { return require('@lancedb/lancedb'); } catch { return createFallbackModule(); }
}

module.exports = { loadLanceDb };
