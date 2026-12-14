// One backup a day, a manual backup on demand, and a restore that works while the app runs.
// No extra packages: SQLite copies itself with VACUUM INTO.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { db, tx, getSetting, setSetting } from './db.js';
import { nowIso } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BACKUP_DIR = process.env.POS_BACKUP_DIR
  ? path.resolve(process.env.POS_BACKUP_DIR)
  : path.join(ROOT, 'backups');
const KEEP = 30;

// Every shop table. A restore replaces all of them, so nothing from the old data stays.
const TABLES = [
  'settings',
  'users',
  'sessions',
  'item_types',
  'stocks',
  'goods_receipts',
  'products',
  'skus',
  'stock_moves',
  'bills',
  'bill_lines',
  'payments',
  'vouchers',
  'loyalty_credits',
  'approvals',
  'audit_log',
  'platform_users',
  'platform_sessions',
  'tenants',
  'tenant_apps',
  'tenant_fields',
  'op_log',
];

export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { file: f, bytes: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

export function makeBackup(reason = 'manual') {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  let file = 'pos-' + stamp + '.db';
  for (let n = 2; fs.existsSync(path.join(BACKUP_DIR, file)); n++) {
    file = 'pos-' + stamp + '-' + n + '.db';
  }
  const dest = path.join(BACKUP_DIR, file);
  db.exec("VACUUM INTO '" + dest.replace(/'/g, "''") + "'");
  for (const old of listBackups().slice(KEEP)) fs.unlinkSync(path.join(BACKUP_DIR, old.file));
  setSetting('backup_last_at', nowIso());
  setSetting('backup_last_file', file);
  setSetting('backup_last_reason', reason);
  return { file, at: nowIso(), reason, bytes: fs.statSync(dest).size };
}

// The server calls this on start and every half hour. It copies once a day.
export function ensureDailyBackup() {
  const today = nowIso().slice(0, 10);
  if (getSetting('backup_last_day') === today) return null;
  const made = makeBackup('auto');
  setSetting('backup_last_day', today);
  return made;
}

export function backupInfo() {
  return {
    dir: BACKUP_DIR,
    keep: KEEP,
    last_at: getSetting('backup_last_at', ''),
    last_file: getSetting('backup_last_file', ''),
    last_reason: getSetting('backup_last_reason', ''),
    files: listBackups(),
  };
}

// Put every record back from one backup file. The live database is copied first.
export function restoreBackup(file) {
  const name = path.basename(String(file || ''));
  const src = path.join(BACKUP_DIR, name);
  if (!name.endsWith('.db') || !fs.existsSync(src)) throw new Error('That backup file is not in the backup folder.');

  const data = {};
  const probe = new DatabaseSync(src, { readOnly: true });
  try {
    const have = new Set(probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    for (const need of ['bills', 'users', 'settings', 'skus']) {
      if (!have.has(need)) throw new Error('That file is not a shop backup.');
    }
    for (const table of TABLES) {
      if (have.has(table)) data[table] = probe.prepare('SELECT * FROM ' + table).all();
    }
  } finally {
    probe.close();
  }

  const safety = makeBackup('before-restore');
  tx(() => {
    for (const table of TABLES) {
      const rows = data[table];
      if (!rows) continue;
      db.exec('DELETE FROM ' + table);
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const stmt = db.prepare(
        'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')'
      );
      for (const row of rows) stmt.run(...cols.map((c) => row[c] ?? null));
    }
    // The safety copy is today's backup, so the daily job does not run again now.
    setSetting('backup_last_day', nowIso().slice(0, 10));
    setSetting('backup_last_at', nowIso());
    setSetting('backup_last_file', safety.file);
    setSetting('backup_last_reason', 'before-restore');
  });
  return { restored: name, safety: safety.file };
}
