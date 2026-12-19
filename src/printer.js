// Direct printing to a thermal receipt printer with ESC/POS commands.
// The printer can be a network printer (IP:9100), a Windows printer queue name,
// a CUPS queue name (macOS / Linux) or a device path such as /dev/usb/lp0.
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ESC = 0x1b;
const GS = 0x1d;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function money(cents, cur) {
  const n = (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (cur || 'Rs.') + ' ' + n;
}

function stamp(iso) {
  return String(iso || '').replace('T', ' ').slice(0, 16);
}

function chars(settings) {
  const n = Math.round(Number(settings.printer_chars) || 32);
  return Math.min(64, Math.max(24, n));
}

function clip(text, width) {
  const s = String(text === null || text === undefined ? '' : text);
  return s.length > width ? s.slice(0, width) : s;
}

function row(left, right, width) {
  const l = clip(left, width);
  const r = clip(right, width);
  const gap = Math.max(1, width - l.length - r.length);
  return l + ' '.repeat(gap) + r;
}

function fillPlaceholders(line, ctx) {
  const s = ctx.settings || {};
  const bill = ctx.bill || {};
  return String(line || '').replace(/\{(\w+)\}/g, (m, key) => {
    const k = key.toLowerCase();
    if (k === 'business_name') return s.business_name || '';
    if (k === 'address') return s.address || '';
    if (k === 'phone') return s.phone || '';
    if (k === 'bill_number') return bill.number || '';
    if (k === 'date') return ctx.stamp || '';
    if (k === 'cashier') return bill.cashier || '';
    if (k === 'total') return money(bill.total, s.currency);
    return '';
  });
}

// Each line is { text, align: 'left'|'center'|'right'|'row', bold, big, right, cut, feed }.
function escposLines(lines) {
  const parts = [];
  const put = (s) => parts.push(Buffer.from(String(s).replace(/[^\x00-\xff]/g, '?'), 'latin1'));
  // Init, code page, line spacing
  parts.push(Buffer.from([ESC, 0x40]));
  for (const line of lines) {
    if (line.feed !== undefined) {
      put('\n'.repeat(Math.max(0, line.feed)));
      continue;
    }
    if (line.cut) {
      parts.push(Buffer.from([ESC, 0x64, 0x03]));
      parts.push(Buffer.from([GS, 0x56, 0x42, 0x00]));
      continue;
    }
    if (line.big) parts.push(Buffer.from([GS, 0x21, 0x11]));
    else if (line.bold) parts.push(Buffer.from([ESC, 0x45, 0x01]));
    const align = line.align === 'center' ? 1 : line.align === 'right' ? 2 : 0;
    parts.push(Buffer.from([ESC, 0x61, align]));
    put(clip(line.text || '', line.width || 48) + '\n');
    parts.push(Buffer.from([ESC, 0x45, 0x00]));
    if (line.big) parts.push(Buffer.from([GS, 0x21, 0x00]));
  }
  parts.push(Buffer.from([ESC, 0x61, 0x00]));
  return Buffer.concat(parts);
}

export function buildTestEscpos(settings) {
  const width = chars(settings || {});
  const lines = [
    { text: 'Surge POS test page', align: 'center', bold: true },
    { text: 'The receipt printer works.', align: 'center' },
    { text: '-' .repeat(width), align: 'left' },
    { text: row('Paper width', width + ' characters', width) },
    { text: '', align: 'left' },
    { text: 'Test complete.', align: 'center' },
    { feed: 3 },
    { cut: true },
  ];
  return escposLines(lines);
}

// A voucher copy. The same code cannot be used twice; a second paper copy is only a copy.
export function buildVoucherEscpos(voucher, settings, opts = {}) {
  const s = settings || {};
  const width = chars(s);
  let design = {};
  try {
    design = JSON.parse(s.receipt_design || '{}') || {};
  } catch {
    design = {};
  }
  const cur = s.currency;
  const ctx = { settings: s, bill: {}, stamp: stamp(voucher.created_at), voucher, shopLine: s.business_name || '' };
  const headerLines = (Array.isArray(design.header_lines) ? design.header_lines : ['{business_name}', '{address}', '{phone}'])
    .map((l) => fillPlaceholders(l, ctx).trim())
    .filter(Boolean);
  const voucherLines = (Array.isArray(design.voucher_lines) ? design.voucher_lines : [])
    .map((l) => fillPlaceholders(l, ctx).trim())
    .filter(Boolean);
  const lines = [];
  const add = (text, extra = {}) => lines.push({ text: clip(text, width), width, ...extra });
  for (const line of headerLines) add(line, { align: 'center', bold: true });
  add('-'.repeat(width));
  add(opts.duplicate ? 'VOUCHER DUPLICATE' : 'VOUCHER', { align: 'center', big: true });
  add('No: ' + voucher.code, { align: 'center', bold: true });
  add('Value: ' + money(voucher.amount, cur), { align: 'center' });
  if (opts.sourceNumber) add('Original bill: ' + opts.sourceNumber, { align: 'center' });
  add(ctx.stamp, { align: 'center' });
  add('Status: ' + voucher.status, { align: 'center' });
  if (voucher.expires_at) add('Use by: ' + String(voucher.expires_at).slice(0, 10), { align: 'center' });
  add('-'.repeat(width));
  for (const line of voucherLines) add(line, { align: 'center' });
  add(' ', {});
  add(' ', {});
  lines.push({ feed: 2 });
  lines.push({ cut: true });
  return escposLines(lines);
}

export function buildBillEscpos(bill, settings, opts = {}) {
  const s = settings || {};
  const width = chars(s);
  let design = {};
  try {
    design = JSON.parse(s.receipt_design || '{}') || {};
  } catch {
    design = {};
  }
  const cur = s.currency;
  const ctx = { settings: s, bill, stamp: stamp(bill.closed_at || bill.created_at) };
  const headerLines = (Array.isArray(design.header_lines) ? design.header_lines : ['{business_name}', '{address}', '{phone}'])
    .map((l) => fillPlaceholders(l, ctx).trim())
    .filter(Boolean);
  const footerLines = (
    Array.isArray(design.footer_lines) ? design.footer_lines : [s.receipt_footer || 'Thank you.']
  )
    .map((l) => fillPlaceholders(l, ctx).trim())
    .filter(Boolean);
  const show = design.show || {};
  const lines = [];
  const add = (text, extra = {}) => lines.push({ text: clip(text, width), width, ...extra });
  const addRow = (left, right, extra = {}) => add(row(left, right, width), extra);

  for (const line of headerLines) add(line, { align: 'center', bold: true });
  add('-'.repeat(width));

  const dup = opts.duplicate ? ' DUPLICATE' : '';
  addRow('Bill: ' + (bill.number || '-'), (bill.status === 'void' ? 'VOIDED' : '') + dup);
  add(ctx.stamp);
  if (show.cashier !== false) add('Cashier: ' + (bill.cashier || ''));
  if (bill.customer) add('Customer: ' + [bill.customer.name, bill.customer.phone].filter(Boolean).join(' / '));
  if (bill.kind === 'return') add('Exchange / return');
  add('-'.repeat(width));

  const isReturn = bill.kind === 'return';
  for (const l of bill.lines || []) {
    if (l.kind === 'credit') {
      addRow(l.description, money(l.selling_price * l.qty, cur));
      continue;
    }
    const unit = l.kind === 'return' ? Math.abs(l.selling_price) : l.selling_price;
    const off =
      l.kind === 'sale' && l.marked_price && l.selling_price < l.marked_price
        ? Math.round(((l.marked_price - l.selling_price) / l.marked_price) * 100)
        : 0;
    add(clip(l.description, width));
    addRow('  ' + l.qty + ' x ' + money(unit, cur) + (off > 0 ? '  ' + off + '% off' : ''), money(unit * l.qty, cur));
  }
  add('-'.repeat(width));

  if (isReturn) {
    const returned = (bill.lines || [])
      .filter((l) => l.kind === 'return')
      .reduce((sum, l) => sum + Math.abs(l.selling_price) * l.qty, 0);
    const fresh = (bill.lines || []).filter((l) => l.kind !== 'return').reduce((sum, l) => sum + l.selling_price * l.qty, 0);
    addRow('Returned pieces', money(returned, cur));
    if (fresh) addRow('New pieces', money(fresh, cur));
    if (bill.total < 0) addRow('Refunded to customer', money(-bill.total, cur), { bold: true });
    else addRow('Payable', money(bill.total, cur), { bold: true });
  } else {
    addRow('Total', money(bill.subtotal, cur));
    addRow('Discount', money(bill.discount_total, cur));
    addRow('Payable', money(bill.total, cur), { bold: true });
  }

  const paid = (bill.payments || []).reduce((sum, p) => sum + p.amount, 0);
  for (const p of bill.payments || []) {
    const name = p.method === 'card' ? 'Card' : 'Cash';
    addRow(p.amount < 0 ? name + ' refunded' : name, money(Math.abs(p.amount), cur));
  }
  const change = paid - bill.total;
  if (bill.total >= 0 && change > 0) addRow('Change', money(change, cur));
  const cashOut = (bill.payments || []).some((p) => p.amount < 0);
  if (bill.total < 0 && cashOut) add('Money was refunded to the customer.', { align: 'center' });
  if (bill.total < 0 && !cashOut && bill.kind === 'return') add('Voucher issued for the difference.', { align: 'center' });

  const loyalty = bill.loyalty && bill.loyalty.status !== 'void' ? bill.loyalty : null;
  if (loyalty && loyalty.amount > 0) {
    add('-'.repeat(width));
    add('Loyalty credit ' + money(loyalty.amount, cur), { align: 'center', bold: true });
    add('Code: ' + loyalty.code, { align: 'center' });
    add('Bring this bill back to use it.', { align: 'center' });
  }
  for (const v of bill.vouchers || []) {
    add('-'.repeat(width));
    add('VOUCHER ' + money(v.amount, cur), { align: 'center', bold: true });
    add('Code: ' + v.code, { align: 'center' });
    add('Single use. ' + (v.expires_at ? 'Use by ' + String(v.expires_at).slice(0, 10) : 'No expiry.'), { align: 'center' });
  }

  add('-'.repeat(width));
  for (const line of footerLines) add(line, { align: 'center' });
  if (s.tax_note) add(s.tax_note, { align: 'center' });
  add(' ', {});
  add(' ', {});
  lines.push({ feed: 2 });
  lines.push({ cut: true });
  return escposLines(lines);
}

function sendTcp(buffer, host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('The printer at ' + host + ':' + port + ' did not answer in time.')), 6000);
    socket.on('connect', () => socket.end(buffer));
    socket.on('close', () => finish());
    socket.on('error', (err) => finish(new Error('The printer at ' + host + ':' + port + ' refused the connection. ' + err.message)));
  });
}

function run(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('The printer helper took too long.'));
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error((stderr || stdout || 'The print command failed.').trim().slice(0, 300)));
    });
  });
}

function tempFile(buffer) {
  const file = path.join(os.tmpdir(), 'pos-print-' + process.pid + '-' + Date.now() + '.bin');
  fs.writeFileSync(file, buffer);
  return file;
}

async function sendWindows(buffer, printer) {
  const file = tempFile(buffer);
  try {
    await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'win-raw-print.ps1'), '-Printer', printer, '-File', file],
      25000
    );
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function sendLp(buffer, printer) {
  const file = tempFile(buffer);
  try {
    await run('lp', ['-d', printer, '-o', 'raw', file], 15000);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export async function sendToPrinter(buffer, rawName) {
  const name = String(rawName || '').trim();
  if (!name) throw new Error('No receipt printer is set. Type the printer name in Shop settings.');
  const tcp = /^(?:tcp:\/\/)?([A-Za-z0-9_.-]+):(\d{1,5})$/.exec(name);
  if (tcp) return sendTcp(buffer, tcp[1], Number(tcp[2]));
  if (process.platform === 'win32') return sendWindows(buffer, name);
  if (name.startsWith('/')) {
    fs.writeFileSync(name, buffer);
    return;
  }
  return sendLp(buffer, name);
}
