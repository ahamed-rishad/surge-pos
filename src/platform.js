// Platform console: the super admin makes and controls tenant instances.
import { db, tx, getSetting, setSetting, audit, tenantApps, setTenantApps, tenantFields, listRoles, roleCan, roleName, stockOnHand } from './db.js';
import { PERMISSIONS, cleanPermissions } from './permissions.js';
import { hashPin, newId, nowIso, randomCode, randomSecret, verifyPin } from './util.js';
import { backupInfo, makeBackup } from './backup.js';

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
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: 'super',
    scope: 'platform',
    must_change_password: !!user.must_change_pin,
  };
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

  // The first start makes a default super admin password. Change it before any work.
  if (me.must_change_pin && !['/me', '/me/password', '/me/pin'].includes(path)) {
    fail(403, 'Choose your own super admin password first.');
  }

  if (path === '/me' && method === 'GET') {
    const tenantId = getSetting('tenant_id');
    const local = tenantId ? db.prepare('SELECT id, name, code FROM tenants WHERE id = ?').get(tenantId) : null;
    return { user: publicPlatformUser(me), apps: APP_CATALOG, tenant: local || null };
  }

  if (path === '/me/account' && method === 'POST') {
    const row = db.prepare('SELECT * FROM platform_users WHERE id = ?').get(me.id);
    const name = body.name !== undefined ? String(body.name).trim() : row.name;
    if (!name) fail(400, 'A name is needed.');
    let username = row.username;
    if (body.username !== undefined && String(body.username).trim().toLowerCase() !== row.username) {
      const wanted = String(body.username).trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,24}$/.test(wanted)) {
        fail(400, 'A username needs 3 to 24 letters, numbers, dots, dashes or underscores.');
      }
      if (db.prepare('SELECT id FROM platform_users WHERE username = ?').get(wanted)) fail(400, 'That username is taken.');
      username = wanted;
    }
    db.prepare('UPDATE platform_users SET name = ?, username = ?, updated_at = ? WHERE id = ?').run(
      name.slice(0, 80),
      username,
      nowIso(),
      me.id
    );
    return { user: publicPlatformUser({ ...row, name, username }) };
  }

  if ((path === '/me/password' || path === '/me/pin') && method === 'POST') {
    const row = db.prepare('SELECT * FROM platform_users WHERE id = ?').get(me.id);
    if (!verifyPin(String(body.current_password ?? body.current_pin ?? '').trim(), row.pin_hash)) {
      fail(400, 'The current password is wrong.');
    }
    const password = String(body.password ?? body.pin ?? '').trim();
    if (password.length < 4) fail(400, 'The new password needs 4 or more characters.');
    // On the first start the user types the login name again, so the right login is changed.
    if (me.must_change_pin && String(body.username ?? '').trim().toLowerCase() !== String(me.username).toLowerCase()) {
      fail(400, 'Type your username to confirm this is your login.');
    }
    if (me.must_change_pin && password === String(body.current_password ?? body.current_pin ?? '').trim()) {
      fail(400, 'Choose a password that is not the default one.');
    }
    db.prepare('UPDATE platform_users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ?').run(
      hashPin(password),
      nowIso(),
      me.id
    );
    return { ok: true };
  }

  /* ---------------------- shop users (super admin) ----------------------- */
  // The super admin has full control over the shop users on this PC.
  if (path === '/shop-users' && method === 'GET') {
    return db
      .prepare('SELECT id, username, name, role, active, totp_secret IS NOT NULL AS has_totp FROM users ORDER BY role, name')
      .all()
      .map((u) => ({
        ...u,
        role_name: roleName(u.role),
        can_approve: roleCan(u.role, 'approvals.give') || roleCan(u.role, 'approvals.bypass'),
      }));
  }

  /* ------------- roles (super admin sets what each role can do) ----------- */
  if (path === '/roles' && method === 'GET') {
    return { roles: listRoles(), permissions: PERMISSIONS };
  }

  if (path === '/roles' && method === 'POST') {
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) fail(400, 'A role name is needed.');
    if (db.prepare('SELECT id FROM roles WHERE lower(name) = lower(?)').get(name)) fail(400, 'A role with that name exists.');
    const id = 'role_' + randomCode(6, 'abcdefghijkmnpqrstuvwxyz23456789');
    const permissions = cleanPermissions(body.permissions);
    db.prepare('INSERT INTO roles (id, name, permissions, builtin, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(
      id,
      name,
      JSON.stringify(permissions),
      0,
      nowIso(),
      nowIso()
    );
    audit(me, 'role_created', 'role', id, { name, permissions });
    return { id, name, permissions, builtin: false };
  }

  if (parts[0] === 'roles' && parts[1] && parts.length === 2 && method === 'PATCH') {
    const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(parts[1]);
    if (!role) fail(404, 'Role not found.');
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 40) : role.name;
    if (!name) fail(400, 'A role name is needed.');
    if (db.prepare('SELECT id FROM roles WHERE lower(name) = lower(?) AND id <> ?').get(name, role.id)) {
      fail(400, 'A role with that name exists.');
    }
    const permissions = body.permissions !== undefined ? cleanPermissions(body.permissions) : JSON.parse(role.permissions || '[]');
    db.prepare('UPDATE roles SET name = ?, permissions = ?, updated_at = ? WHERE id = ?').run(
      name,
      JSON.stringify(permissions),
      nowIso(),
      role.id
    );
    audit(me, 'role_changed', 'role', role.id, { name, permissions });
    return { id: role.id, name, permissions, builtin: !!role.builtin };
  }

  if (parts[0] === 'roles' && parts[1] && parts.length === 2 && method === 'DELETE') {
    const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(parts[1]);
    if (!role) fail(404, 'Role not found.');
    if (role.builtin) fail(400, 'A built-in role cannot be removed.');
    const used = Number(db.prepare('SELECT COUNT(*) AS c FROM users WHERE role = ?').get(role.id).c || 0);
    if (used) fail(400, 'Users still have this role. Move them to another role first.');
    db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
    audit(me, 'role_deleted', 'role', role.id, { name: role.name });
    return { ok: true };
  }

  // The super admin can add a shop user.
  if (path === '/shop-users' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      fail(400, 'A username needs 3 to 24 letters, numbers, dots, dashes or underscores.');
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) fail(400, 'That username is taken.');
    const password = String(body.password || '').trim();
    if (password.length < 4) fail(400, 'The password needs 4 or more characters.');
    const name = String(body.name || '').trim();
    if (!name) fail(400, 'A name is needed.');
    const role = listRoles().some((r) => r.id === body.role) ? body.role : 'cashier';
    const id = newId('usr');
    const needsKey = roleCan(role, 'approvals.give') || roleCan(role, 'approvals.bypass');
    db.prepare(
      'INSERT INTO users (id, username, name, role, pin_hash, totp_secret, active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)'
    ).run(id, username, name.slice(0, 80), role, hashPin(password), needsKey ? randomSecret() : null, nowIso(), nowIso());
    audit(me, 'user_created', 'user', id, { username, role, by: 'platform' });
    return { id, username, name, role, role_name: roleName(role), active: 1 };
  }

  // The super admin can move a shop user to another role. The change applies at once.
  if (parts[0] === 'shop-users' && parts[1] && parts.length === 2 && method === 'PATCH') {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    const role = String(body.role || '');
    const roleRow = db.prepare('SELECT * FROM roles WHERE id = ?').get(role);
    if (!roleRow) fail(400, 'Pick a known role.');
    if (target.role !== role) {
      const losesSettings = roleCan(target.role, 'settings.manage') && !roleCan(role, 'settings.manage');
      if (losesSettings) {
        const others = db
          .prepare('SELECT role FROM users WHERE active = 1 AND id <> ?')
          .all(target.id)
          .filter((u) => roleCan(u.role, 'settings.manage')).length;
        if (!others) fail(400, 'The shop needs at least one user who can manage shop settings.');
      }
      const needsKey = roleCan(role, 'approvals.give') || roleCan(role, 'approvals.bypass');
      let secret = target.totp_secret || null;
      if (needsKey && !secret) secret = randomSecret();
      if (!needsKey) secret = null;
      db.prepare('UPDATE users SET role = ?, totp_secret = ?, updated_at = ? WHERE id = ?').run(
        role,
        secret,
        nowIso(),
        target.id
      );
      audit(me, 'user_role_changed', 'user', target.id, {
        username: target.username,
        from: target.role,
        to: role,
        by: 'platform',
      });
    }
    return {
      id: target.id,
      username: target.username,
      name: target.name,
      role,
      role_name: roleRow.name,
      active: target.active,
      can_approve: roleCan(role, 'approvals.give') || roleCan(role, 'approvals.bypass'),
    };
  }

  // The super admin can remove a shop user. The last user who can manage shop settings stays.
  if (parts[0] === 'shop-users' && parts[1] && parts.length === 2 && method === 'DELETE') {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    if (roleCan(target.role, 'settings.manage')) {
      const others = db
        .prepare('SELECT role FROM users WHERE active = 1 AND id <> ?')
        .all(target.id)
        .filter((u) => roleCan(u.role, 'settings.manage')).length;
      if (!others) fail(400, 'The shop needs at least one user who can manage shop settings.');
    }
    tx(() => {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    });
    audit(me, 'user_deleted', 'user', target.id, { username: target.username, by: 'platform' });
    return { ok: true };
  }

  if (parts[0] === 'shop-users' && parts[1] && parts[2] === 'password' && method === 'POST') {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    const password = String(body.password ?? '').trim();
    if (password.length < 4) fail(400, 'The password needs 4 or more characters.');
    db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ?').run(
      hashPin(password),
      nowIso(),
      target.id
    );
    return { ok: true };
  }

  if (path === '/apps' && method === 'GET') {
    return APP_CATALOG;
  }

  // The super admin can make a backup before touching the data.
  if (path === '/backups' && method === 'GET') {
    return backupInfo();
  }

  if (path === '/backups/run' && method === 'POST') {
    const backup = makeBackup('manual');
    audit(me, 'backup_made', 'data', null, { file: backup.file, by: 'platform' });
    return { backup, info: backupInfo() };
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
    const status = body.status !== undefined ? String(body.status || '').trim() : t.status;
    if (!['active', 'suspended'].includes(status)) fail(400, 'Status must be active or suspended.');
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
      'UPDATE tenants SET name = ?, contact_name = ?, contact_email = ?, contact_phone = ?, notes = ?, status = ?, settings = ?, updated_at = ? WHERE id = ?'
    ).run(
      next.name,
      next.contact_name,
      next.contact_email,
      next.contact_phone,
      next.notes,
      status,
      next.settings,
      next.updated_at,
      t.id
    );
    if (status !== t.status) {
      audit(me, status === 'suspended' ? 'tenant_suspended' : 'tenant_activated', 'tenant', t.id, { name: t.name });
    }
    return tenantView(tenantRow(t.id));
  }

  if (parts[0] === 'tenants' && parts[1] && parts[2] === 'status' && method === 'POST') {
    const t = tenantRow(parts[1]);
    const status = String(body.status || '').trim();
    if (!['active', 'suspended'].includes(status)) fail(400, 'Status must be active or suspended.');
    db.prepare('UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), t.id);
    if (status !== t.status) {
      audit(me, status === 'suspended' ? 'tenant_suspended' : 'tenant_activated', 'tenant', t.id, { name: t.name });
    }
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

  /* ---------------------------- data control ------------------------------ */
  // Data control works on one tenant at a time. On this PC only the local tenant
  // (the shop in data/pos.db) has live records. A tenant id from the screen names it.

  function dataTenant(id) {
    const local = getSetting('tenant_id');
    if (id && String(id) !== String(local)) fail(404, 'This tenant has no live data on this PC.');
    const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(local);
    if (!t) fail(404, 'The local tenant is missing.');
    return t;
  }

  if (path === '/data' && method === 'GET') {
    dataTenant(url.searchParams.get('tenant_id'));
    const n = (sql) => Number(db.prepare(sql).get().c || 0);
    const counts = {
      bills: n('SELECT COUNT(*) AS c FROM bills'),
      open_bills: n("SELECT COUNT(*) AS c FROM bills WHERE status = 'open'"),
      sales: n("SELECT COUNT(*) AS c FROM bills WHERE kind = 'sale' AND status = 'closed'"),
      returns: n("SELECT COUNT(*) AS c FROM bills WHERE kind = 'return' AND status = 'closed'"),
      vouchers: n('SELECT COUNT(*) AS c FROM vouchers'),
      loyalty: n('SELECT COUNT(*) AS c FROM loyalty_credits'),
      products: n('SELECT COUNT(*) AS c FROM products'),
      skus: n('SELECT COUNT(*) AS c FROM skus'),
      stocks: n('SELECT COUNT(*) AS c FROM stocks'),
      pieces: db.prepare('SELECT id FROM skus').all().reduce((sum, r) => sum + stockOnHand(r.id), 0),
      users: n('SELECT COUNT(*) AS c FROM users'),
      customers: n('SELECT COUNT(*) AS c FROM customers'),
      credits: n('SELECT COUNT(*) AS c FROM supplier_credits'),
      day_closes: n('SELECT COUNT(*) AS c FROM day_sessions WHERE closed_at IS NOT NULL'),
      stocktakes: n('SELECT COUNT(*) AS c FROM stocktakes'),
      approvals: n('SELECT COUNT(*) AS c FROM approvals'),
      audit: n('SELECT COUNT(*) AS c FROM audit_log'),
      item_types: n('SELECT COUNT(*) AS c FROM item_types'),
    };
    const bills = db
      .prepare('SELECT id, number, kind, status, total, closed_at, created_at FROM bills ORDER BY created_at DESC LIMIT 20')
      .all();
    const stocks = db
      .prepare(
        `SELECT s.id, s.number, s.name, s.pieces, s.source, s.created_at,
           (SELECT COUNT(*) FROM products p WHERE p.stock_id = s.id) AS items
           FROM stocks s ORDER BY s.created_at DESC LIMIT 20`
      )
      .all();
    const products = db
      .prepare(
        `SELECT p.id, p.custom_name, p.brand, p.marked_price, s.number AS stock_number,
           (SELECT GROUP_CONCAT(k.code) FROM skus k WHERE k.product_id = p.id) AS codes
           FROM products p LEFT JOIN stocks s ON s.id = p.stock_id
           ORDER BY p.created_at DESC LIMIT 20`
      )
      .all();
    return { counts, bills, stocks, products };
  }

  // A bill, plus the returns and exchanges that were started from it.
  function billSet(id) {
    const out = [];
    const seen = new Set();
    const add = (billId) => {
      if (!billId || seen.has(billId)) return;
      seen.add(billId);
      const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
      if (!bill) return;
      out.push(bill);
      for (const child of db.prepare('SELECT id FROM bills WHERE original_bill_id = ?').all(billId)) add(child.id);
    };
    add(id);
    return out;
  }

  // A record that points at a bill that is gone must not stay.
  function purgeLoose() {
    db.exec('DELETE FROM bill_lines WHERE bill_id NOT IN (SELECT id FROM bills)');
    db.exec('DELETE FROM payments WHERE bill_id NOT IN (SELECT id FROM bills)');
    db.exec('DELETE FROM stock_moves WHERE bill_id IS NOT NULL AND bill_id NOT IN (SELECT id FROM bills)');
    db.exec('DELETE FROM vouchers WHERE source_bill_id IS NOT NULL AND source_bill_id NOT IN (SELECT id FROM bills)');
    db.exec('DELETE FROM loyalty_credits WHERE bill_id NOT IN (SELECT id FROM bills)');
    db.exec('DELETE FROM stock_moves WHERE sku_id NOT IN (SELECT id FROM skus)');
    db.exec('DELETE FROM skus WHERE product_id NOT IN (SELECT id FROM products)');
    db.exec('DELETE FROM products WHERE stock_id IS NOT NULL AND stock_id NOT IN (SELECT id FROM stocks)');
    db.exec('DELETE FROM supplier_credits WHERE stock_id NOT IN (SELECT id FROM stocks)');
    db.exec('UPDATE bills SET customer_id = NULL WHERE customer_id IS NOT NULL AND customer_id NOT IN (SELECT id FROM customers)');
  }

  // The sync queue must match the records. A queue row for a deleted record would bring it back.
  function purgeOrphanOps() {
    db.exec("DELETE FROM op_log WHERE entity = 'bill' AND entity_id NOT IN (SELECT id FROM bills)");
    db.exec("DELETE FROM op_log WHERE entity = 'stock_move' AND entity_id NOT IN (SELECT id FROM stock_moves)");
    db.exec("DELETE FROM op_log WHERE entity = 'product' AND entity_id NOT IN (SELECT id FROM products)");
    db.exec("DELETE FROM op_log WHERE entity = 'sku' AND entity_id NOT IN (SELECT code FROM skus)");
    db.exec("DELETE FROM op_log WHERE entity = 'stock' AND entity_id NOT IN (SELECT id FROM stocks)");
    db.exec("DELETE FROM op_log WHERE entity = 'item_type' AND entity_id NOT IN (SELECT id FROM item_types)");
  }

  // Delete bills with all the records they made. No record points at a missing bill after it.
  function deleteBills(list) {
    const ids = list.map((b) => b.id);
    if (!ids.length) return;
    const marks = ids.map(() => '?').join(',');
    // A voucher or credit spent on a deleted bill is free again, unless it came from a deleted bill too.
    db.prepare(
      `UPDATE vouchers SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL
        WHERE redeemed_bill_id IN (${marks})
          AND (source_bill_id IS NULL OR source_bill_id NOT IN (${marks}))`
    ).run(...ids, ...ids);
    db.prepare(
      `UPDATE loyalty_credits SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL
        WHERE redeemed_bill_id IN (${marks}) AND bill_id NOT IN (${marks})`
    ).run(...ids, ...ids);
    // Return lines on a deleted bill free the returned quantity on a parent bill that stays.
    for (const id of ids) {
      for (const l of db.prepare("SELECT source_line_id, qty FROM bill_lines WHERE bill_id = ? AND kind = 'return'").all(id)) {
        if (!l.source_line_id) continue;
        const src = db.prepare('SELECT id, bill_id FROM bill_lines WHERE id = ?').get(l.source_line_id);
        if (src && !ids.includes(src.bill_id)) {
          db.prepare('UPDATE bill_lines SET returned_qty = MAX(0, returned_qty - ?) WHERE id = ?').run(l.qty, src.id);
        }
      }
    }
    for (const id of ids) db.prepare('DELETE FROM bills WHERE id = ?').run(id);
    purgeLoose();
    purgeOrphanOps();
  }

  // Clear chosen groups of records. The login users, shop settings and item types stay.
  if (path === '/data/reset' && method === 'POST') {
    dataTenant(body.tenant_id);
    if (String(body.confirm || '').trim().toUpperCase() !== 'DELETE') fail(400, 'Type DELETE in the box to confirm.');
    const scopes = Array.isArray(body.scopes) ? body.scopes.map((s) => String(s)) : [];
    if (!scopes.length) fail(400, 'Choose what to delete.');
    // Bills point at items. Clear both, or neither.
    if (scopes.includes('stock') && !scopes.includes('sales')) {
      const bills = Number(db.prepare('SELECT COUNT(*) AS c FROM bills').get().c || 0);
      if (bills) fail(400, 'Bills still use these items. Clear the bills too, or delete the bills first.');
    }
    const cleared = [];
    tx(() => {
      if (scopes.includes('sales')) {
        deleteBills(db.prepare('SELECT * FROM bills').all());
        db.exec('DELETE FROM vouchers');
        db.exec('DELETE FROM loyalty_credits');
        db.exec('DELETE FROM customers');
        db.exec('DELETE FROM day_closes');
        db.exec('DELETE FROM day_sessions');
        setSetting('bill_counter', '0');
        cleared.push('sales');
      }
      if (scopes.includes('stock')) {
        db.exec('DELETE FROM stock_moves');
        db.exec('DELETE FROM skus');
        db.exec('DELETE FROM products');
        db.exec('DELETE FROM stocks');
        db.exec('DELETE FROM supplier_credits');
        db.exec('DELETE FROM goods_receipts');
        db.exec('DELETE FROM stocktake_lines');
        db.exec('DELETE FROM stocktakes');
        setSetting('stocktake_counter', '0');
        // Item types go with the stock: a fresh shop starts with no types.
        db.exec('DELETE FROM item_types');
        purgeOrphanOps();
        setSetting('stock_counter', '0');
        setSetting('sku_counter', '100000');
        setSetting('opening_stock_done', '1');
        cleared.push('stock');
      }
      if (scopes.includes('audit')) {
        db.exec('DELETE FROM audit_log');
        cleared.push('audit');
      }
      if (scopes.includes('approvals')) {
        db.exec('DELETE FROM approvals');
        cleared.push('approvals');
      }
      purgeLoose();
      purgeOrphanOps();
    });
    audit(me, 'data_cleared', 'data', null, { scopes: cleared });
    return { ok: true, cleared };
  }

  // Delete one bill with its lines, payments, stock moves and its returns or exchanges.
  if (parts[0] === 'data' && parts[1] === 'bills' && parts[2] && method === 'DELETE') {
    dataTenant(url.searchParams.get('tenant_id'));
    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(parts[2]);
    if (!bill) fail(404, 'Bill not found.');
    const list = billSet(bill.id);
    tx(() => deleteBills(list));
    audit(me, 'bill_deleted', 'bill', bill.id, { number: bill.number, also_deleted: list.length - 1 });
    return { ok: true, also_deleted: list.length - 1 };
  }

  // A stock with items on a bill cannot go: the sale history would break.
  function guardHistory(skuIds, what) {
    if (!skuIds.length) return;
    const marks = skuIds.map(() => '?').join(',');
    const used = Number(
      db.prepare(`SELECT COUNT(*) AS c FROM bill_lines WHERE sku_id IN (${marks})`).get(...skuIds).c || 0
    );
    if (used) fail(400, 'This ' + what + ' has items on a bill. Delete the bills first.');
  }

  if (parts[0] === 'data' && parts[1] === 'stocks' && parts[2] && method === 'DELETE') {
    dataTenant(url.searchParams.get('tenant_id'));
    const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(parts[2]);
    if (!stock) fail(404, 'Stock not found.');
    const products = db.prepare('SELECT id FROM products WHERE stock_id = ?').all(stock.id);
    const marks = products.map(() => '?').join(',');
    const skus = products.length
      ? db.prepare(`SELECT id FROM skus WHERE product_id IN (${marks})`).all(...products.map((p) => p.id))
      : [];
    guardHistory(
      skus.map((s) => s.id),
      'stock'
    );
    tx(() => {
      if (skus.length) {
        const smarks = skus.map(() => '?').join(',');
        db.prepare(`DELETE FROM stock_moves WHERE sku_id IN (${smarks})`).run(...skus.map((s) => s.id));
        db.prepare(`DELETE FROM skus WHERE id IN (${smarks})`).run(...skus.map((s) => s.id));
      }
      if (products.length) db.prepare(`DELETE FROM products WHERE id IN (${marks})`).run(...products.map((p) => p.id));
      db.prepare('DELETE FROM stock_moves WHERE stock_id = ?').run(stock.id);
      db.prepare('DELETE FROM stocks WHERE id = ?').run(stock.id);
      purgeLoose();
      purgeOrphanOps();
    });
    audit(me, 'stock_deleted', 'stock', stock.id, { number: stock.number });
    return { ok: true };
  }

  if (parts[0] === 'data' && parts[1] === 'products' && parts[2] && method === 'DELETE') {
    dataTenant(url.searchParams.get('tenant_id'));
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(parts[2]);
    if (!product) fail(404, 'Item not found.');
    const skus = db.prepare('SELECT id FROM skus WHERE product_id = ?').all(product.id);
    guardHistory(
      skus.map((s) => s.id),
      'item'
    );
    tx(() => {
      if (skus.length) {
        const smarks = skus.map(() => '?').join(',');
        db.prepare(`DELETE FROM stock_moves WHERE sku_id IN (${smarks})`).run(...skus.map((s) => s.id));
        db.prepare(`DELETE FROM skus WHERE id IN (${smarks})`).run(...skus.map((s) => s.id));
      }
      db.prepare('DELETE FROM products WHERE id = ?').run(product.id);
      purgeLoose();
      purgeOrphanOps();
    });
    audit(me, 'product_deleted', 'product', product.id, { name: product.custom_name });
    return { ok: true };
  }

  fail(404, 'Unknown platform route: ' + method + ' ' + path);
}
