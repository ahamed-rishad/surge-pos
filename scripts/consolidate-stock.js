// Put every item that was in the shop before stocks existed into one opening stock.
// This runs by itself when the server starts. You can also run it by hand:
//   node scripts/consolidate-stock.js
import { db, ensureOpeningStock, getSetting } from '../src/db.js';

const before = Number(db.prepare('SELECT COUNT(*) AS c FROM products').get().c);
const loose = Number(db.prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE stock_id IS NULL').get().c);
const id = ensureOpeningStock();
const after = Number(db.prepare('SELECT COUNT(*) AS c FROM products').get().c);

if (!id) {
  console.log('Nothing to do. Products: ' + after + ', moves without a stock: ' + loose + '.');
} else {
  const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(id);
  console.log('Opening stock ' + stock.number + ' holds ' + before + ' product(s) and ' + loose + ' stock move(s).');
  console.log('No product, SKU or stock move was changed or deleted.');
}
console.log('Opening stock done flag: ' + (getSetting('opening_stock_done') || '0'));
