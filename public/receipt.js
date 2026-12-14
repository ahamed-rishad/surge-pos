const params = new URLSearchParams(location.search);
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

function header(s) {
  return `<div class="center">
    <div class="shop">${esc(s.business_name || 'Shop')}</div>
    <div>${esc(s.address || '')}</div>
    <div>${esc(s.phone || '')}</div>
  </div>`;
}

function footer(s, extra = '') {
  return `<hr>
    <div class="center small">${esc(s.receipt_footer || '')}</div>
    ${extra}
    <div class="center small">${esc(s.tax_note || 'Prices include all taxes.')}</div>`;
}

function stamp(iso) {
  if (!iso) return '';
  return iso.replace('T', ' ').slice(0, 16);
}

function barcodeBlock(value, caption) {
  return `<div class="bar"></div>
    <div class="center barcode">${esc(value)}</div>
    ${caption ? `<div class="center small">${esc(caption)}</div>` : ''}`;
}

async function renderBill(id) {
  const [bill, boot] = await Promise.all([get('/bills/' + encodeURIComponent(id)), get('/bootstrap')]);
  const s = boot.settings || {};
  const isReturn = bill.kind === 'return';
  // The receipt shows the discounted value, not the discount percent.
  const rows = bill.lines
    .map((l) => {
      if (l.kind === 'credit') {
        return `<tr><td>${esc(l.description)}</td><td class="num">${money(l.selling_price * l.qty, s.currency)}</td></tr>`;
      }
      // A returned piece is money back, so the receipt shows it as a plain value.
      const unit = l.kind === 'return' ? Math.abs(l.selling_price) : l.selling_price;
      const was =
        l.kind === 'sale' && l.marked_price && l.marked_price !== l.selling_price
          ? `<br><span class="small muted">Was ${money(l.marked_price, s.currency)}</span>`
          : '';
      return `<tr><td>${esc(l.description)}<br><span class="small">${esc(l.qty)} × ${money(
        unit,
        s.currency
      )}</span>${was}</td><td class="num">${money(unit * l.qty, s.currency)}</td></tr>`;
    })
    .join('');

  const paid = bill.payments.reduce((sum, p) => sum + p.amount, 0);
  const change = paid - bill.total;
  // An exchange that gives money back prints the refund, never a negative payable.
  const refunded = bill.total < 0;
  const returnedValue = bill.lines
    .filter((l) => l.kind === 'return')
    .reduce((sum, l) => sum + Math.abs(l.selling_price) * l.qty, 0);
  const newValue = bill.lines
    .filter((l) => l.kind !== 'return')
    .reduce((sum, l) => sum + l.selling_price * l.qty, 0);
  const paymentRows = bill.payments
    .map((p) => {
      const name = p.method === 'card' ? 'Card' : 'Cash';
      const label = p.amount < 0 ? name + ' refunded' : name;
      return `<tr><td>${esc(label)}</td><td class="num">${money(Math.abs(p.amount), s.currency)}</td></tr>`;
    })
    .join('');
  const totalRows = isReturn
    ? `<tr><td>Returned pieces</td><td class="num">${money(returnedValue, s.currency)}</td></tr>
      ${newValue ? `<tr><td>New pieces</td><td class="num">${money(newValue, s.currency)}</td></tr>` : ''}
      ${
        refunded
          ? `<tr><td class="total">Refunded to customer</td><td class="num total">${money(-bill.total, s.currency)}</td></tr>`
          : `<tr><td class="total">Payable</td><td class="num total">${money(bill.total, s.currency)}</td></tr>`
      }`
    : `<tr><td>Marked total</td><td class="num">${money(bill.subtotal, s.currency)}</td></tr>
      <tr><td>Discount</td><td class="num">${money(bill.discount_total, s.currency)}</td></tr>
      <tr><td class="total">Payable</td><td class="num total">${money(bill.total, s.currency)}</td></tr>`;
  const loyalty = bill.loyalty && bill.loyalty.status !== 'void' ? bill.loyalty : null;

  let credits = '';
  if (bill.vouchers && bill.vouchers.length) {
    credits = bill.vouchers
      .map((v) => `<hr>${barcodeBlock(v.code, 'VOUCHER ' + money(v.amount, s.currency))}
        <div class="center small">Single use, no expiry. Usable on a bill of equal or greater value.</div>`)
      .join('');
  }
  let loyaltyBlock = '';
  if (loyalty && loyalty.amount > 0) {
    loyaltyBlock = `<hr>
      <div class="center"><strong>Loyalty credit ${money(loyalty.amount, s.currency)}</strong></div>
      ${barcodeBlock(loyalty.code, 'Bring this bill back for ' + money(loyalty.amount, s.currency) + ' off your next purchase of ' + money(Number(s.loyalty_min) * 100 || 300000, s.currency) + ' or more.')}
    `;
  }

  document.getElementById('receipt').innerHTML = `
    ${header(s)}
    <hr>
    <div>Bill: <strong>${esc(bill.number || '—')}</strong>${bill.status === 'void' ? ' <span class="dup">VOIDED</span>' : ''}${params.get('copy') ? ' <span class="dup">DUPLICATE</span>' : ''}</div>
    <div>${esc(stamp(bill.closed_at || bill.created_at))}</div>
    <div>Cashier: ${esc(bill.cashier || '')}</div>
    ${isReturn ? '<div>Exchange / return</div>' : ''}
    <hr>
    <table>${rows}</table>
    <hr>
    <table>
      ${totalRows}
      ${paymentRows}
      ${change > 0 ? `<tr><td>Change</td><td class="num">${money(change, s.currency)}</td></tr>` : ''}
    </table>
    ${refunded ? '<div class="center"><strong>Money was refunded to the customer.</strong></div>' : ''}
    ${bill.number ? barcodeBlock(bill.number, '') : ''}
    ${loyaltyBlock}
    ${credits}
    ${footer(s)}
  `;

  if (params.get('print')) {
    setTimeout(() => window.print(), 350);
  }
}

async function renderVoucher(code) {
  const [data, boot] = await Promise.all([get('/voucher?code=' + encodeURIComponent(code)), get('/bootstrap')]);
  const s = boot.settings || {};
  const v = data.voucher;
  document.getElementById('receipt').innerHTML = `
    ${header(s)}
    <hr>
    <div class="center"><strong>VOUCHER</strong></div>
    <div>No: ${esc(v.code)}</div>
    <div>Value: <strong>${money(v.amount, s.currency)}</strong></div>
    <div>Original bill: ${esc(data.source ? data.source.number : '—')}</div>
    <div>${esc(stamp(v.created_at))}</div>
    <div>Status: ${esc(v.status)}</div>
    <hr>
    ${barcodeBlock(v.code, '')}
    <div class="center small">Single use, no expiry. Only on a bill of equal or greater value.</div>
    ${footer(s)}
  `;
  if (params.get('print')) setTimeout(() => window.print(), 350);
}

(async () => {
  try {
    if (params.get('code')) await renderVoucher(params.get('code'));
    else if (params.get('id')) await renderBill(params.get('id'));
    else document.getElementById('receipt').textContent = 'No bill given.';
  } catch (err) {
    document.getElementById('receipt').textContent = err.message;
  }
})();
