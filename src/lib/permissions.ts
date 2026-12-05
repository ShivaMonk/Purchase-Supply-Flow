import type { BaseRole, PermissionKey, TeamRole, UserProfile } from './types';

export const ROLE_NAMES: Record<TeamRole, string> = {
  admin: 'Administrator',
  purchasing: 'Purchase Manager',
  accounts: 'Accounts & Logistics',
  sales: 'Sales Manager',
  logistics: 'Production & Logistics',
};

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  team: 'Manage users',
  suppliers: 'Manage suppliers',
  orders: 'Edit PO and RFQ',
  approve: 'Approve and convert RFQs',
  production: 'Update production',
  confirm: 'Confirm purchase orders',
  shipping: 'Manage shipments',
  customs: 'Upload customs documents',
  payment_view: 'View payment records',
  payment_write: 'Record payments',
  receipt: 'Access payment receipts',
  payment_confirm: 'Confirm receipt of payment',
  claims: 'Manage or respond to claims',
  quote: 'Submit supplier prices',
  chat: 'Send messages',
  files: 'Upload general attachments',
};

export const TEAM_ROLE_DEFAULTS: Record<TeamRole, PermissionKey[]> = {
  admin: [
    'team',
    'suppliers',
    'orders',
    'approve',
    'production',
    'confirm',
    'shipping',
    'customs',
    'payment_view',
    'payment_write',
    'receipt',
    'claims',
    'chat',
    'files',
  ],
  purchasing: ['suppliers', 'orders', 'approve', 'production', 'confirm', 'customs', 'payment_view', 'payment_write', 'receipt', 'claims', 'chat', 'files'],
  accounts: ['shipping', 'customs', 'payment_view', 'payment_write', 'receipt', 'claims', 'chat', 'files'],
  sales: ['quote', 'confirm', 'shipping', 'customs', 'payment_confirm', 'claims', 'chat', 'files'],
  logistics: ['production', 'confirm', 'shipping', 'customs', 'claims', 'chat', 'files'],
};

export const ALL_TEAM_ROLES: TeamRole[] = [
  'admin',
  'purchasing',
  'accounts',
  'sales',
  'logistics',
];

export const ALL_AUTHORITY_KEYS: PermissionKey[] = [
  'team',
  'suppliers',
  'orders',
  'approve',
  'production',
  'confirm',
  'shipping',
  'customs',
  'payment_view',
  'payment_write',
  'receipt',
  'payment_confirm',
  'claims',
  'quote',
  'chat',
  'files',
];

export const IMPORTER_AUTHORITY_KEYS: PermissionKey[] = [
  'team',
  'suppliers',
  'orders',
  'approve',
  'production',
  'confirm',
  'shipping',
  'customs',
  'payment_view',
  'payment_write',
  'receipt',
  'claims',
  'chat',
  'files',
];

export const SUPPLIER_AUTHORITY_KEYS: PermissionKey[] = [
  'quote',
  'production',
  'confirm',
  'shipping',
  'customs',
  'payment_confirm',
  'claims',
  'chat',
  'files',
];

/**
 * All authorities are available to be allocated by the Administrator for every user.
 */
export function getAuthorityKeysForRole(_role?: BaseRole): PermissionKey[] {
  return ALL_AUTHORITY_KEYS;
}

/**
 * Sensible starting defaults for the "Role Defaults" button and for legacy profiles
 * whose permissions map has not yet been explicitly allocated by an Administrator.
 */
export function getDefaultAuthorityKeys(role: BaseRole, teamRole: TeamRole): PermissionKey[] {
  const defaultScope = new Set(role === 'supplier' ? SUPPLIER_AUTHORITY_KEYS : IMPORTER_AUTHORITY_KEYS);
  return (TEAM_ROLE_DEFAULTS[teamRole] || []).filter((k) => defaultScope.has(k));
}

export function buildPermissionsMap(
  _role: BaseRole,
  selectedKeys: PermissionKey[],
): Partial<Record<PermissionKey, boolean>> {
  const selected = new Set(selectedKeys);
  const result: Partial<Record<PermissionKey, boolean>> = {};
  for (const key of ALL_AUTHORITY_KEYS) {
    result[key] = selected.has(key);
  }
  return result;
}

export function resolvePermissions(profile: UserProfile | null): PermissionKey[] {
  if (!profile) return [];
  const base = new Set<PermissionKey>(getDefaultAuthorityKeys(profile.role, profile.team_role));
  for (const [key, allowed] of Object.entries(profile.permissions || {})) {
    const cap = key as PermissionKey;
    if (allowed === true) base.add(cap);
    if (allowed === false) base.delete(cap);
  }
  return ALL_AUTHORITY_KEYS.filter((k) => base.has(k));
}

export function isStaffRole(role?: BaseRole): boolean {
  return role === 'importer' || role === 'employee';
}

export function canAccessRecord(profile: UserProfile | null, supplierId: string | null | undefined): boolean {
  if (!profile) return false;
  if (isStaffRole(profile.role)) return true;
  return Boolean(profile.supplier_id && supplierId === profile.supplier_id);
}

export const MAX_IMPORTER_USERS = 5;
export const MAX_SUPPLIER_USERS = 5;

export interface UserSeatUsage {
  importerCount: number;
  importerMax: number;
  importerRemaining: number;
  supplierCount: number;
  supplierMax: number;
  supplierRemaining: number;
}

export function getUserSeatUsage(profiles: UserProfile[]): UserSeatUsage {
  const active = profiles.filter((p) => p.approval_status !== 'rejected' && p.approval_status !== 'pending_approval');
  const importerCount = active.filter((p) => p.role === 'importer' || p.role === 'employee').length;
  const supplierCount = active.filter((p) => p.role === 'supplier').length;
  return {
    importerCount,
    importerMax: MAX_IMPORTER_USERS,
    importerRemaining: Math.max(0, MAX_IMPORTER_USERS - importerCount),
    supplierCount,
    supplierMax: MAX_SUPPLIER_USERS,
    supplierRemaining: Math.max(0, MAX_SUPPLIER_USERS - supplierCount),
  };
}

export function canApproveLoginEmails(profile: UserProfile | null): boolean {
  if (!profile) return false;
  if (!isStaffRole(profile.role)) return false;
  return profile.role === 'importer' || resolvePermissions(profile).includes('team');
}

export function validateUserSeatLimit(
  profiles: UserProfile[],
  side: 'importer' | 'supplier',
  email: string,
  ignoreUserId?: string,
): { ok: true } | { ok: false; error: string } {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (
    profiles.some(
      (p) =>
        p.id !== ignoreUserId &&
        p.approval_status !== 'rejected' &&
        (p.email || '').trim().toLowerCase() === cleanEmail,
    )
  ) {
    return { ok: false, error: 'An account with this email already exists.' };
  }
  const usage = getUserSeatUsage(profiles.filter((p) => p.id !== ignoreUserId));
  if (side === 'importer' && usage.importerCount >= MAX_IMPORTER_USERS) {
    return {
      ok: false,
      error: `Maximum ${MAX_IMPORTER_USERS} importer side users reached (${usage.importerCount}/${MAX_IMPORTER_USERS}). Remove or deactivate an existing importer user first.`,
    };
  }
  if (side === 'supplier' && usage.supplierCount >= MAX_SUPPLIER_USERS) {
    return {
      ok: false,
      error: `Maximum ${MAX_SUPPLIER_USERS} exporter / supplier side users reached (${usage.supplierCount}/${MAX_SUPPLIER_USERS}). Remove or deactivate an existing supplier user first.`,
    };
  }
  return { ok: true };
}

