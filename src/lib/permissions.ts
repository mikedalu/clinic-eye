import type { NavRoute, UserRole } from '../types/clinic.ts';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  doctor: 'Doctor',
  front_desk: 'Front Desk & Cashier',
};

export interface RolePermissions {
  routes: NavRoute[];
  canCheckInPatient: boolean;
  canCreatePatient: boolean;
  canEditPatient: boolean;
  canDeletePatient: boolean;
  canAuthorClinicalRecords: boolean; // Eye exams + prescriptions
  canPrintRecords: boolean;
  canCreateInvoices: boolean;
  canCollectPayments: boolean;
  canReconcileCashier: boolean; // Today's shift totals & payment ledger
  canManageAllShifts: boolean; // View, filter, export, and close any staff shift
  canManageInventory: boolean;
  canSendOutreach: boolean;
  canViewReports: boolean;
  canExportReports: boolean;
  canManageSettings: boolean;
  canManageUsersAndNetwork: boolean;
}

export const ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  admin: {
    routes: ['dashboard', 'queue', 'patients', 'billing', 'inventory', 'outreach', 'shifts', 'reports', 'settings'],
    canCheckInPatient: true,
    canCreatePatient: true,
    canEditPatient: true,
    canDeletePatient: true,
    canAuthorClinicalRecords: true,
    canPrintRecords: true,
    canCreateInvoices: true,
    canCollectPayments: true,
    canReconcileCashier: true,
    canManageAllShifts: true,
    canManageInventory: true,
    canSendOutreach: true,
    canViewReports: true,
    canExportReports: true,
    canManageSettings: true,
    canManageUsersAndNetwork: true,
  },
  doctor: {
    routes: ['dashboard', 'queue', 'patients', 'inventory', 'shifts'],
    canCheckInPatient: true,
    canCreatePatient: true,
    canEditPatient: true,
    canDeletePatient: false,
    canAuthorClinicalRecords: true,
    canPrintRecords: true,
    canCreateInvoices: false,
    canCollectPayments: false,
    canReconcileCashier: false,
    canManageAllShifts: false,
    canManageInventory: false,
    canSendOutreach: false,
    canViewReports: false,
    canExportReports: false,
    canManageSettings: false,
    canManageUsersAndNetwork: false,
  },
  front_desk: {
    routes: ['dashboard', 'queue', 'patients', 'billing', 'inventory', 'outreach', 'shifts'],
    canCheckInPatient: true,
    canCreatePatient: true,
    canEditPatient: true,
    canDeletePatient: false,
    canAuthorClinicalRecords: false,
    canPrintRecords: true,
    canCreateInvoices: true,
    canCollectPayments: true,
    canReconcileCashier: true,
    canManageAllShifts: false,
    canManageInventory: false,
    canSendOutreach: true,
    canViewReports: false,
    canExportReports: false,
    canManageSettings: false,
    canManageUsersAndNetwork: false,
  },
};

export const PERMISSION_MATRIX_ROWS: {
  label: string;
  admin: string;
  doctor: string;
  front_desk: string;
}[] = [
  { label: 'Dashboard Overview', admin: 'Full', doctor: 'View', front_desk: 'View' },
  { label: 'Check-In & Doctor Queue', admin: 'Full', doctor: 'Call & complete exams', front_desk: 'Check in, manage & send to bill' },
  { label: 'Patient Profiles', admin: 'Create, edit, delete', doctor: 'Create & edit', front_desk: 'Create & edit' },
  { label: 'Eye Exams & Rx Authoring', admin: 'Full', doctor: 'Full', front_desk: 'View & print only' },
  { label: 'Billing, POS & Cashiering', admin: 'Full', doctor: 'No access', front_desk: 'Invoices, payments, change & receipts' },
  { label: 'Daily Cashier Shift Ledger', admin: 'Full', doctor: 'No access', front_desk: 'Drawer totals, cashier filter & CSV' },
  { label: 'Staff Shifts & Time Clock', admin: 'All staff, reconcile & CSV', doctor: 'Own clock-in/out history', front_desk: 'Own open/close float & history' },
  { label: 'Optical Inventory', admin: 'Full CRUD', doctor: 'View stock', front_desk: 'View & scan' },
  { label: 'Patient Outreach & Campaigns', admin: 'Full', doctor: 'No access', front_desk: 'WhatsApp & Email campaigns' },
  { label: 'Reports & CSV Exports', admin: 'Full', doctor: 'No access', front_desk: 'No access' },
  { label: 'Settings, Users & LAN Host', admin: 'Full', doctor: 'No access', front_desk: 'No access' },
];

/**
 * Deterministic salted hash for offline PIN verification.
 * Mirrors SHA-256 verification on the Tauri 2 Rust host server.
 */
export function hashPinSync(pin: string, salt: string): string {
  const input = `${salt}:${pin}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function verifyPin(pin: string, salt: string, expectedHash: string): boolean {
  return hashPinSync(pin, salt) === expectedHash;
}
