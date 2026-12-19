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
  'customers',
  'supplier_credits',
  'day_closes',
  'day_sessions',
  'stocktakes',
  'stocktake_lines',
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
  const out = { file, at: nowIso(), reason, bytes: fs.statSync(dest).size };
  // Copy to the extra folder (USB drive or network folder) when the owner set one.
  const copyDir = String(getSetting('backup_copy_dir') || '').trim();
  if (copyDir) {
    try {
      fs.mkdirSync(copyDir, { recursive: true });
      const target = path.join(copyDir, file);
      fs.copyFileSync(dest, target);
      setSetting('backup_last_copy_file', target);
      setSetting('backup_last_copy_at', nowIso());
      setSetting('backup_last_copy_error', '');
      out.copied_to = target;
    } catch (err) {
      setSetting('backup_last_copy_error', err.message);
      out.copy_error = err.message;
    }
  }
  return out;
}

// Copy the newest backup to the extra folder now.
export function copyLatestBackup() {
  const copyDir = String(getSetting('backup_copy_dir') || '').trim();
  if (!copyDir) throw new Error('Set the extra backup folder first.');
  const latest = listBackups()[0];
  if (!latest) throw new Error('There is no backup to copy yet.');
  fs.mkdirSync(copyDir, { recursive: true });
  const target = path.join(copyDir, latest.file);
  fs.copyFileSync(path.join(BACKUP_DIR, latest.file), target);
  setSetting('backup_last_copy_file', target);
  setSetting('backup_last_copy_at', nowIso());
  setSetting('backup_last_copy_error', '');
  return { file: latest.file, to: target };
}

// The server calls this on start and every few minutes. It copies once a day, or
// once an hour when the owner picks the hourly mode.
export function ensureDailyBackup() {
  const mode = String(getSetting('backup_mode') || 'daily') === 'hourly' ? 'hourly' : 'daily';
  if (mode === 'hourly') {
    const hour = nowIso().slice(0, 13);
    if (getSetting('backup_last_hour') === hour) return null;
    const made = makeBackup('auto-hourly');
    setSetting('backup_last_hour', hour);
    setSetting('backup_last_day', nowIso().slice(0, 10));
    return made;
  }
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
    mode: String(getSetting('backup_mode') || 'daily'),
    copy_dir: getSetting('backup_copy_dir', '') || '',
    copy_at: getSetting('backup_last_copy_at', '') || '',
    copy_file: getSetting('backup_last_copy_file', '') || '',
    copy_error: getSetting('backup_last_copy_error', '') || '',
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
      db.exec('DELETE FROM ' + table);
      if (!rows || !rows.length) continue;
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
