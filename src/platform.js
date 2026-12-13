// Platform console: the super admin makes and controls tenant instances.
import { db, tx, tenantApps, setTenantApps, tenantFields } from './db.js';
import { hashPin, newId, nowIso, randomCode, verifyPin } from './util.js';

const APP_CATALOG = [
  {
    key: 'inventory',
    name: 'Inventory',
    icon: 'box',
    blurb: 'Products, SKUs, stock and the stock ledger. Works on its own.',
    needs: [],
  },
  {
    key: 'pos',
    name: 'POS',
    icon: 'cart',
    blurb: 'Sell, bills, returns, vouchers and reports. Needs the Inventory app.',
    needs: ['inventory'],
  },
  {
    key: 'labels',
    name: 'Labels',
    icon: 'tag',
    blurb: 'Make label sheets from a CSV and print them on any printer.',
    needs: [],
  },
];

export class PlatformError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new PlatformError(status, message);
}

function needPlatform(user) {
  if (!user) fail(401, 'Please log in.');
  if (user.role !== 'super') fail(403, 'Only a super admin can use the platform console.');
  return user;
}

function publicPlatformUser(user) {
  return { id: user.id, name: user.name, username: user.username, role: 'super', scope: 'platform' };
}

function tenantRow(id) {
  const row = db.prepare('SELECT * FROM tenants WHERE id = ?').get(String(id || ''));
  if (!row) fail(404, 'Tenant not found.');
  return row;
}

function tenantView(row) {
  return {
    ...row,
    settings: safeJson(row.settings, {}),
    apps: tenantApps(row.id),
    fields: tenantFields(row.id),
  };
}

function safeJson(text, fallback) {
  try {
    return JSON.parse(text || '');
  } catch {
    return fallback;
  }
}

function nextTenantCode() {
  for (let n = 1; n < 10000; n++) {
    const code = 'T-' + String(n).padStart(4, '0');
    if (!db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) return code;
  }
  return 'T-' + randomCode(4);
}

function cleanFieldKey(label, fallback = 'field') {
  const key = String(label || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return key || fallback + '_' + randomCode(3).toLowerCase();
}

function fieldView(f) {
  return { ...f, options: safeJson(f.options, []), required: !!f.required, show_on_label: !!f.show_on_label };
}

export async function handlePlatform(req, res, url, body, platformUser) {
  const path = url.pathname.replace(/^\/api\/platform/, '');
  const parts = path.split('/').filter(Boolean);
  const method = req.method;

  /* -------------------------------- auth ---------------------------------- */

  if (path === '/login' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const pin = String(body.pin || '').trim();
    const row = db.prepare('SELECT * FROM platform_users WHERE username = ? AND active = 1').get(username);
    if (!row || !verifyPin(pin, row.pin_hash)) fail(401, 'Wrong username or PIN.');
    const token = newId('pse') + randomCode(12, 'abcdefghijkmnpqrstuvwxyz23456789');
    db.prepare('INSERT INTO platform_sessions (token, user_id, created_at) VALUES (?,?,?)').run(token, row.id, nowIso());
    return { token, user: publicPlatformUser(row) };
  }

  if (path === '/logout' && method === 'POST') {
    if (platformUser) db.prepare('DELETE FROM platform_sessions WHERE token = ?').run(req.platformToken);
    return { ok: true };
  }

  const me = needPlatform(platformUser);

  if (path === '/me' && method === 'GET') {
    return { user: publicPlatformUser(me), apps: APP_CATALOG };
  }

  if (path === '/me/pin' && method === 'POST') {
    const row = db.prepare('SELECT * FROM platform_users WHERE id = ?').get(me.id);
    if (!verifyPin(String(body.current_pin || '').trim(), row.pin_hash)) fail(400, 'The current PIN is wrong.');
    const pin = String(body.pin || '').trim();
    if (pin.length < 4) fail(400, 'The new PIN needs at least 4 digits.');
    db.prepare('UPDATE platform_users SET pin_hash = ?, updated_at = ? WHERE id = ?').run(hashPin(pin), nowIso(), me.id);
    return { ok: true };
  }

  if (path === '/apps' && method === 'GET') {
    return APP_CATALOG;
  }

  /* ------------------------------ tenants -------------------------------- */

  if (path === '/tenants' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all();
    return rows.map(tenantView);
  }

  if (path === '/tenants' && method === 'POST') {
    const name = String(body.name || '').trim();
    if (!name) fail(400, 'A business name is needed.');
    const code = String(body.code || '').trim().toUpperCase() || nextTenantCode();
    if (db.prepare('SELECT id FROM tenants WHERE code = ?').get(code)) fail(400, 'That tenant code is taken.');
    const id = newId('tnt');
    const apps = Array.isArray(body.apps) && body.apps.length ? body.apps : ['inventory'];
    tx(() => {
      db.prepare(
        `INSERT INTO tenants (id, name, code, status, contact_name, contact_email, contact_phone, notes, settings, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        name,
        code,
        'active',
        String(body.contact_name || ''),
        String(body.contact_email || ''),
        String(body.contact_phone || ''),
        String(body.notes || ''),
        JSON.stringify(body.settings || {}),
        nowIso(),
        nowIso()
      );
      setTenantApps(id, apps);
    });
    return tenantView(tenantRow(id));
  }

  if (parts[0] === 'tenants' && parts[1] && parts.length === 2 && method === 'PATCH') {
    const t = tenantRow(parts[1]);
    const next = {
      name: body.name !== undefined ? String(body.name).trim() || t.name : t.name,
      contact_name: body.contact_name !== undefined ? String(body.contact_name) : t.contact_name,
      contact_email: body.contact_email !== undefined ? String(body.contact_email) : t.contact_email,
      contact_phone: body.contact_phone !== undefined ? String(body.contact_phone) : t.contact_phone,
      notes: body.notes !== undefined ? String(body.notes) : t.notes,
      settings: body.settings !== undefined ? JSON.stringify(body.settings) : t.settings,
      updated_at: nowIso(),
    };
    db.prepare(
      'UPDATE tenants SET name = ?, contact_name = ?, contact_email = ?, contact_phone = ?, notes = ?, settings = ?, updated_at = ? WHERE id = ?'
    ).run(
      next.name,
      next.contact_name,
      next.contact_email,
      next.contact_phone,
      next.notes,
      next.settings,
      next.updated_at,
      t.id
    );
    return tenantView(tenantRow(t.id));
  }

  if (parts[0] === 'tenants' && parts[1] && parts[2] === 'status' && method === 'POST') {
    const t = tenantRow(parts[1]);
    const status = String(body.status || '').trim();
    if (!['active', 'suspended'].includes(status)) fail(400, 'Status must be active or suspended.');
    db.prepare('UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), t.id);
    return tenantView(tenantRow(t.id));
  }

  if (parts[0] === 'tenants' && parts[1] && parts[2] === 'apps' && method === 'PUT') {
    const t = tenantRow(parts[1]);
    const wanted = Array.isArray(body.apps) ? body.apps.filter((k) => APP_CATALOG.some((a) => a.key === k)) : [];
    const apps = tx(() => setTenantApps(t.id, wanted));
    db.prepare('UPDATE tenants SET updated_at = ? WHERE id = ?').run(nowIso(), t.id);
    return { apps };
  }

  /* --------------------------- custom fields ------------------------------ */

  if (parts[0] === 'tenants' && parts[1] && parts[2] === 'fields' && method === 'GET') {
    tenantRow(parts[1]);
    return tenantFields(parts[1]);
  }

  if (parts[0] === 'tenants' && parts[1] && parts[2] === 'fields' && method === 'POST') {
    const t = tenantRow(parts[1]);
    const label = String(body.label || '').trim();
    if (!label) fail(400, 'A field label is needed.');
    const appKey = body.app_key === 'labels' ? 'labels' : 'inventory';
    const type = ['text', 'number', 'select', 'date'].includes(body.type) ? body.type : 'text';
    let key = cleanFieldKey(body.key || label);
    if (db.prepare('SELECT id FROM tenant_fields WHERE tenant_id = ? AND field_key = ?').get(t.id, key)) {
      key = key + '_' + randomCode(2).toLowerCase();
    }
    const options = Array.isArray(body.options)
      ? body.options
      : String(body.options || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
    const id = newId('fld');
    const sort =
      Number(db.prepare('SELECT COUNT(*) AS c FROM tenant_fields WHERE tenant_id = ?').get(t.id).c) + 1;
    db.prepare(
      `INSERT INTO tenant_fields (id, tenant_id, app_key, field_key, label, type, options, required, show_on_label, sort, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      t.id,
      appKey,
      key,
      label,
      type,
      JSON.stringify(options),
      body.required ? 1 : 0,
      body.show_on_label ? 1 : 0,
      sort,
      nowIso()
    );
    return fieldView(db.prepare('SELECT * FROM tenant_fields WHERE id = ?').get(id));
  }

  if (parts[0] === 'fields' && parts[1] && method === 'PATCH') {
    const f = db.prepare('SELECT * FROM tenant_fields WHERE id = ?').get(parts[1]);
    if (!f) fail(404, 'Field not found.');
    const next = {
      label: body.label !== undefined ? String(body.label).trim() || f.label : f.label,
      type: ['text', 'number', 'select', 'date'].includes(body.type) ? body.type : f.type,
      options:
        body.options !== undefined
          ? JSON.stringify(
              Array.isArray(body.options)
                ? body.options
                : String(body.options)
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
            )
          : f.options,
      required: body.required !== undefined ? (body.required ? 1 : 0) : f.required,
      show_on_label: body.show_on_label !== undefined ? (body.show_on_label ? 1 : 0) : f.show_on_label,
    };
    db.prepare('UPDATE tenant_fields SET label = ?, type = ?, options = ?, required = ?, show_on_label = ? WHERE id = ?').run(
      next.label,
      next.type,
      next.options,
      next.required,
      next.show_on_label,
      f.id
    );
    return fieldView(db.prepare('SELECT * FROM tenant_fields WHERE id = ?').get(f.id));
  }

  if (parts[0] === 'fields' && parts[1] && method === 'DELETE') {
    const f = db.prepare('SELECT * FROM tenant_fields WHERE id = ?').get(parts[1]);
    if (!f) fail(404, 'Field not found.');
    db.prepare('DELETE FROM tenant_fields WHERE id = ?').run(f.id);
    return { ok: true };
  }

  fail(404, 'Unknown platform route: ' + method + ' ' + path);
}
