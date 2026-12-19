// Feature permissions. The super admin gives them to roles in the platform console.
export const PERMISSIONS = [
  { key: 'sell.use', label: 'Use Sell', help: 'Sell, returns, exchanges, duplicate bills and held bills.' },
  { key: 'bills.void', label: 'Void a bill', help: 'Void a closed bill with an approval code.' },
  { key: 'inventory.view', label: 'View inventory', help: 'See products, stocks and stock history.' },
  { key: 'inventory.add', label: 'Add stock', help: 'Add stock, import stock, return pieces to a supplier and download the import template.' },
  { key: 'inventory.edit', label: 'Edit items', help: 'Edit item details and correct stock.' },
  { key: 'stocks.edit', label: 'Edit stocks', help: 'Change a stock name, supplier or received pieces.' },
  { key: 'costs.view', label: 'See cost', help: 'See item cost, cost values and stock value.' },
  { key: 'labels.use', label: 'Use Labels', help: 'Open Labels, set paper and print.' },
  { key: 'labels.manage', label: 'Manage labels', help: 'Edit label layouts and download label CSV files.' },
  { key: 'reports.view', label: 'View reports', help: 'Open reports, the audit log, day close and customer history.' },
  { key: 'settings.manage', label: 'Manage shop settings', help: 'Shop info, receipt builder, users, item types and approval codes.' },
  { key: 'backups.manage', label: 'Manage backups', help: 'See backups, make a new backup and restore one. Restore replaces all shop data.' },
  { key: 'approvals.bypass', label: 'Approve without a code', help: 'The owner approves returns, voids and overrides without a code.' },
  { key: 'approvals.give', label: 'Give approval codes', help: 'This user has an authenticator key and can approve with their own code.' },
  { key: 'voucher.override', label: 'Override voucher limit', help: 'Use a voucher on a bill with a lower value and give the rest as a new voucher.' },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

export const DEFAULT_ROLES = [
  { id: 'admin', name: 'Owner', builtin: 1, permissions: [...PERMISSION_KEYS] },
  {
    id: 'manager',
    name: 'Manager',
    builtin: 1,
    permissions: [
      'sell.use',
      'bills.void',
      'inventory.view',
      'inventory.add',
      'inventory.edit',
      'labels.use',
      'labels.manage',
      'reports.view',
      'settings.manage',
      'approvals.give',
      'voucher.override',
    ],
  },
  {
    id: 'cashier',
    name: 'Cashier',
    builtin: 1,
    permissions: ['sell.use', 'inventory.view', 'labels.use', 'reports.view'],
  },
];

export function cleanPermissions(list) {
  const allowed = new Set(PERMISSION_KEYS);
  const out = Array.isArray(list) ? list.filter((k) => allowed.has(k)) : [];
  return [...new Set(out)];
}
