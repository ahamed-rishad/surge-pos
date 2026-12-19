import { barcodeSvg } from './code39.js';

const params = new URLSearchParams(location.search);
const STANDARD_FOOTER = 'Thank you. Exchange within 4 days with the receipt. Innerwear cannot be exchanged.';

const money = (cents, cur) =>
  (cur || 'Rs.') + ' ' + (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (v) =>
  String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function get(path) {
  const res = await fetch('/api' + path, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load the bill');
  return data;
}

const DEFAULT_SHOW = {
  bill_number: true,
  date: true,
  cashier: true,
  return_tag: true,
  items: true,
  unit_price: true,
  was_price: true,
  totals: true,
  subtotal: true,
  discount: true,
  payable: true,
  payments: true,
  change: true,
  bill_barcode: true,
  loyalty: true,
  vouchers: true,
  tax_note: true,
  footer: true,
};

const DEFAULT_LABELS = {
  bill: 'Bill',
  cashier: 'Cashier',
  subtotal: 'Total',
  discount: 'Discount',
  payable: 'Payable',
  change: 'Change',
  returned: 'Returned pieces',
  new_pieces: 'New pieces',
  refunded: 'Refunded to customer',
};

function defaultDesign(s) {
  const footerText = s.receipt_footer || STANDARD_FOOTER;
  return {
    width_mm: 60,
    font_px: 12,
    header_lines: ['{business_name}', '{address}', '{phone}'],
    footer_lines: [footerText],
    voucher_lines: ['Single use. Vouchers can be stacked. Unspent value becomes a new voucher.'],
    show: { ...DEFAULT_SHOW },
    labels: { ...DEFAULT_LABELS },
  };
}

function designFor(s) {
  const settings = s || {};
  const base = defaultDesign(settings);
  let saved = {};
  try {
    saved = JSON.parse(settings.receipt_design || '{}') || {};
  } catch {
    saved = {};
  }
  const d = { ...base, ...saved };
  d.width_mm = Math.min(200, Math.max(25, Number(d.width_mm) || 60));
  d.font_px = Math.min(30, Math.max(7, Number(d.font_px) || 12));
  d.show = { ...DEFAULT_SHOW, ...(saved.show || {}) };
  d.labels = { ...DEFAULT_LABELS, ...(saved.labels || {}) };
  if (!Array.isArray(d.header_lines)) d.header_lines = base.header_lines;
  if (!Array.isArray(d.footer_lines)) d.footer_lines = base.footer_lines;
  if (!Array.isArray(d.voucher_lines)) d.voucher_lines = base.voucher_lines;
  return d;
}

function applyDesign(d) {
  let styleEl = document.getElementById('design-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'design-style';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent =
    `@page { size: ${d.width_mm}mm auto; margin: 2mm; }\n` +
    `body { width: ${Math.max(20, d.width_mm - 4)}mm; font-size: ${d.font_px}px; }\n` +
    `.barcode-wrap svg { height: ${Math.max(26, Math.round(d.font_px * 3))}px; }`;
}

function stamp(iso) {
  if (!iso) return '';
  return iso.replace('T', ' ').slice(0, 16);
}

function fillPlaceholders(line, ctx) {
  const s = ctx.settings || {};
  const bill = ctx.bill || {};
  return String(line || '').replace(/\{(\w+)\}/g, (m, key) => {
    const k = key.toLowerCase();
    if (k === 'business_name') return s.business_name || '';
    if (k === 'address') return s.address || '';
    if (k === 'phone') return s.phone || '';
    if (k === 'bill_number') return bill.number || ctx.voucher?.code || '';
    if (k === 'date') return ctx.stamp || stamp(bill.closed_at || bill.created_at);
    if (k === 'cashier') return bill.cashier || '';
    if (k === 'total') return money(bill.total, s.currency);
    if (k === 'voucher_code') return ctx.voucher?.code || '';
    if (k === 'voucher_amount') return money(ctx.voucher?.amount, s.currency);
    return '';
  });
}

function renderHeader(s, d, ctx) {
  if (!d.header_lines || !d.header_lines.length) return '';
  const lines = d.header_lines
    .map((line) => fillPlaceholders(line, ctx).trim())
    .filter(Boolean)
    .map((text) => {
      const isShop = ctx.shopLine && text === ctx.shopLine;
      return `<div class="${isShop ? 'shop' : ''}">${esc(text)}</div>`;
    });
  if (!lines.length) return '';
  return `<div class="center">${lines.join('')}</div>`;
}

function renderFooter(s, d, ctx, extra = '') {
  const show = d.show || {};
  const lines = show.footer
    ? (d.footer_lines || []).map((line) => fillPlaceholders(line, ctx).trim()).filter(Boolean)
    : [];
  const tax = show.tax_note && s.tax_note ? s.tax_note : '';
  if (!lines.length && !tax && !extra) return '';
  const parts = [];
  if (lines.length) parts.push(`<div class="center small">${lines.map(esc).join('<br>')}</div>`);
  parts.push(extra || '');
  if (tax) parts.push(`<div class="center small">${esc(tax)}</div>`);
  return `<hr>${parts.join('')}`;
}

function barcodeBlock(value, caption) {
  const svg = barcodeSvg(value);
  if (!svg) return '';
  return `<div class="barcode-wrap">${svg}</div>
    ${value ? `<div class="barcode-text">${esc(value)}</div>` : ''}
    ${caption ? `<div class="center small">${esc(caption)}</div>` : ''}`;
}

function billHtml(bill, s, d, opts = {}) {
  const isReturn = bill.kind === 'return';
  const show = d.show || {};
  const labels = d.labels || DEFAULT_LABELS;
  const cur = s.currency;
  const ctx = {
    settings: s,
    bill,
    stamp: stamp(bill.closed_at || bill.created_at),
    shopLine: s.business_name || '',
    voucher: opts.voucher,
  };

  const rows = show.items
    ? bill.lines
        .map((l) => {
          if (l.kind === 'credit') {
            return `<tr><td>${esc(l.description)}</td><td class="num">${money(l.selling_price * l.qty, cur)}</td></tr>`;
          }
          const unit = l.kind === 'return' ? Math.abs(l.selling_price) : l.selling_price;
          const unitLine = show.unit_price
            ? `<br><span class="small">${esc(l.qty)} × ${money(unit, cur)}</span>`
            : '';
          const off =
            show.was_price && l.kind === 'sale' && l.marked_price && l.selling_price < l.marked_price
              ? Math.round(((l.marked_price - l.selling_price) / l.marked_price) * 100)
              : 0;
          const was = off > 0 ? `<br><span class="small muted">${off}% off</span>` : '';
          return `<tr><td>${esc(l.description)}${unitLine}${was}</td><td class="num">${money(unit * l.qty, cur)}</td></tr>`;
        })
        .join('')
    : '';

  const paid = bill.payments.reduce((sum, p) => sum + p.amount, 0);
  const change = paid - bill.total;
  const cashOut = bill.payments.some((p) => p.amount < 0);
  const refunded = bill.total < 0 && cashOut;
  const voucherDiff = bill.total < 0 && !cashOut && isReturn;
  const returnedValue = bill.lines
    .filter((l) => l.kind === 'return')
    .reduce((sum, l) => sum + Math.abs(l.selling_price) * l.qty, 0);
  const newValue = bill.lines
    .filter((l) => l.kind !== 'return')
    .reduce((sum, l) => sum + l.selling_price * l.qty, 0);
  const paymentRows = show.payments
    ? bill.payments
        .map((p) => {
          const name = p.method === 'card' ? 'Card' : 'Cash';
          const label = p.amount < 0 ? name + ' refunded' : name;
          return `<tr><td>${esc(label)}</td><td class="num">${money(Math.abs(p.amount), cur)}</td></tr>`;
        })
        .join('')
    : '';

  let totalRows = '';
  if (show.totals) {
    if (isReturn) {
      totalRows = `${show.subtotal ? `<tr><td>${esc(labels.returned)}</td><td class="num">${money(returnedValue, cur)}</td></tr>` : ''}
        ${newValue && show.payable ? `<tr><td>${esc(labels.new_pieces)}</td><td class="num">${money(newValue, cur)}</td></tr>` : ''}
        ${
          show.payable
            ? voucherDiff
              ? `<tr><td class="total">Voucher for the difference</td><td class="num total">${money(-bill.total, cur)}</td></tr>`
              : refunded
                ? `<tr><td class="total">${esc(labels.refunded)}</td><td class="num total">${money(-bill.total, cur)}</td></tr>`
                : `<tr><td class="total">${esc(labels.payable)}</td><td class="num total">${money(bill.total, cur)}</td></tr>`
            : ''
        }`;
    } else {
      totalRows = `${show.subtotal ? `<tr><td>${esc(labels.subtotal)}</td><td class="num">${money(bill.subtotal, cur)}</td></tr>` : ''}
        ${show.discount ? `<tr><td>${esc(labels.discount)}</td><td class="num">${money(bill.discount_total, cur)}</td></tr>` : ''}
        ${show.payable ? `<tr><td class="total">${esc(labels.payable)}</td><td class="num total">${money(bill.total, cur)}</td></tr>` : ''}`;
    }
  }

  const metaLines = [];
  if (show.bill_number) {
    metaLines.push(
      `<div>${esc(labels.bill)}: <strong>${esc(bill.number || '—')}</strong>${bill.status === 'void' ? ' <span class="dup">VOIDED</span>' : ''}${params.get('copy') ? ' <span class="dup">DUPLICATE</span>' : ''}</div>`
    );
  }
  if (show.date) metaLines.push(`<div>${esc(ctx.stamp)}</div>`);
  if (show.cashier) metaLines.push(`<div>${esc(labels.cashier)}: ${esc(bill.cashier || '')}</div>`);
  if (bill.customer) {
    const who = [bill.customer.name, bill.customer.phone].filter(Boolean).join(' · ');
    if (who) metaLines.push(`<div>Customer: ${esc(who)}</div>`);
  }
  if (isReturn && show.return_tag) metaLines.push('<div>Exchange / return</div>');

  const loyalty = show.loyalty && bill.loyalty && bill.loyalty.status !== 'void' ? bill.loyalty : null;
  let credits = '';
  if (show.vouchers && bill.vouchers && bill.vouchers.length) {
    credits = bill.vouchers
      .map(
        (v) =>
          `<hr>${barcodeBlock(v.code, 'VOUCHER ' + money(v.amount, cur))}
        <div class="center small">Single use. ${v.expires_at ? 'Use by ' + esc(String(v.expires_at).slice(0, 10)) + '.' : 'No expiry.'} Cannot be exchanged for cash.</div>`
      )
      .join('');
  }
  let loyaltyBlock = '';
  if (loyalty && loyalty.amount > 0) {
    loyaltyBlock = `<hr>
      <div class="center"><strong>Loyalty credit ${money(loyalty.amount, cur)}</strong></div>
      ${barcodeBlock(loyalty.code, 'Bring this bill back for ' + money(loyalty.amount, cur) + ' off your next purchase of ' + money(Number(s.loyalty_min) * 100 || 300000, cur) + ' or more.')}
    `;
  }

  const barcode =
    show.bill_barcode && bill.number
      ? `<hr>${barcodeBlock(bill.number, '')}`
      : '';

  const footer = renderFooter(s, d, ctx, '');
  const header = renderHeader(s, d, ctx);

  return `
    ${header}
    ${metaLines.length ? `<hr>${metaLines.join('')}` : ''}
    ${show.items ? `<hr><table>${rows}</table>` : ''}
    ${show.totals || show.payments || (show.change && change > 0) ? `<hr>` : ''}
    ${
      show.totals || show.payments || (show.change && change > 0)
        ? `<table>
      ${totalRows}
      ${paymentRows}
      ${show.change && change > 0 ? `<tr><td>${esc(labels.change)}</td><td class="num">${money(change, cur)}</td></tr>` : ''}
    </table>`
        : ''
    }
    ${refunded ? '<div class="center"><strong>Money was refunded to the customer.</strong></div>' : ''}
    ${voucherDiff ? '<div class="center"><strong>A voucher for the difference is printed below.</strong></div>' : ''}
    ${barcode}
    ${loyaltyBlock}
    ${credits}
    ${footer}
  `;
}

function sampleBill() {
  return {
    id: 'sample',
    number: 'A000001',
    kind: 'sale',
    status: 'closed',
    closed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    cashier: 'Cashier',
    customer: { id: 'c1', name: 'Nimal', phone: '0771234567' },
    discount_pct: 10,
    subtotal: 500000,
    discount_total: 50000,
    total: 450000,
    loyalty_amount: 20000,
    lines: [
      {
        id: 'l1',
        kind: 'sale',
        description: 'Slim fit chino · Acme · 32',
        qty: 2,
        marked_price: 250000,
        selling_price: 225000,
      },
    ],
    payments: [{ id: 'p1', method: 'cash', amount: 500000 }],
    loyalty: { code: 'ABCD2345', amount: 20000, status: 'issued' },
    vouchers: [],
  };
}

async function renderBill(id) {
  const [bill, boot] = await Promise.all([get('/bills/' + encodeURIComponent(id)), get('/bootstrap')]);
  const s = boot.settings || {};
  const d = designFor(s);
  applyDesign(d);
  document.getElementById('receipt').innerHTML = billHtml(bill, s, d);

  if (params.get('print')) {
    setTimeout(() => window.print(), 350);
  }
}

async function renderVoucher(code) {
  const [data, boot] = await Promise.all([get('/voucher?code=' + encodeURIComponent(code)), get('/bootstrap')]);
  const s = boot.settings || {};
  const d = designFor(s);
  applyDesign(d);
  const v = data.voucher;
  const ctx = { settings: s, bill: data.source || {}, voucher: v, stamp: stamp(v.created_at), shopLine: s.business_name || '' };
  const header = renderHeader(s, d, ctx);
  const lines = (d.voucher_lines || []).map((line) => fillPlaceholders(line, ctx).trim()).filter(Boolean);
  // The voucher has its own footer lines, not the receipt footer.
  document.getElementById('receipt').innerHTML = `
    ${header}
    <hr>
    <div class="center"><strong>VOUCHER</strong>${params.get('copy') ? ' <span class="dup">DUPLICATE</span>' : ''}</div>
    <div>No: ${esc(v.code)}</div>
    <div>Value: <strong>${money(v.amount, s.currency)}</strong></div>
    <div>Original bill: ${esc(data.source ? data.source.number : '—')}</div>
    <div>${esc(stamp(v.created_at))}</div>
    <div>Status: ${esc(v.status)}</div>
    <hr>
    ${barcodeBlock(v.code, '')}
    ${lines.length ? `<div class="center small">${lines.map(esc).join('<br>')}</div>` : ''}
  `;
  if (params.get('print')) setTimeout(() => window.print(), 350);
}

async function renderPreview() {
  const boot = await get('/bootstrap');
  const base = boot.settings || {};
  const paint = (settings) => {
    const s = { ...base, ...(settings || {}) };
    const d = designFor(s);
    applyDesign(d);
    document.getElementById('receipt').innerHTML = billHtml(sampleBill(), s, d);
  };
  paint(base);
  // The settings screen calls this to show changes before they are saved.
  window.renderReceiptPreview = paint;
}

(async () => {
  try {
    if (params.get('preview')) {
      await renderPreview();
    } else if (params.get('code')) {
      await renderVoucher(params.get('code'));
    } else if (params.get('id')) {
      await renderBill(params.get('id'));
    } else {
      document.getElementById('receipt').textContent = 'No bill given.';
    }
  } catch (err) {
    document.getElementById('receipt').textContent = err.message;
  }
})();
