// Copy the database to backups/ and keep the newest 30 files.
// Usage: npm run backup   (or: node scripts/backup.js D:\Backups)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(process.env.POS_DATA_DIR || path.join(ROOT, 'data'), 'pos.db');
const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'backups');
const KEEP = Number(process.env.POS_BACKUP_KEEP || 30);

if (!fs.existsSync(source)) {
  console.error('No database at ' + source);
  process.exit(1);
}
fs.mkdirSync(targetDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(targetDir, 'pos-' + stamp + '.db');
fs.copyFileSync(source, dest);
console.log('Backup saved: ' + dest);

const files = fs
  .readdirSync(targetDir)
  .filter((f) => /^pos-.*\.db$/.test(f))
  .map((f) => ({ f, t: fs.statSync(path.join(targetDir, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);

for (const old of files.slice(KEEP)) {
  fs.unlinkSync(path.join(targetDir, old.f));
  console.log('Removed old backup: ' + old.f);
}
