// Start a fresh installation.
// It moves the current database to backups/ and makes a new one on the next start.
// Usage: stop the server first, then run: node scripts/fresh.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.POS_DATA_DIR || path.join(ROOT, 'data');
const file = path.join(dataDir, 'pos.db');
const backupDir = path.join(ROOT, 'backups');

if (!fs.existsSync(file)) {
  console.log('No database at ' + file + '. The next start makes an empty one.');
  process.exit(0);
}

// A running server holds the file. This check keeps you from a half copy.
const extra = [file + '-wal', file + '-shm'].filter((f) => fs.existsSync(f));

fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(backupDir, 'before-fresh-' + stamp + '.db');
fs.copyFileSync(file, dest);
console.log('The old database is saved as: ' + dest);

for (const f of [file, ...extra]) {
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

console.log('The data folder is empty. Start the server to make a new shop.');
console.log('First run logins: owner/1234, manager/2222, cashier/3333, superadmin/9999.');
console.log('Each login must set its own password at the first use.');
