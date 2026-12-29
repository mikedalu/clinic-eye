export type ClinicSpecialty =
  | 'general_optometry'
  | 'optical_dispensary'
  | 'retina_glaucoma'
  | 'pediatric_contact';
export type PaperSize = 'A4' | '80mm' | '58mm';
export type CheckoutPrintMode = 'A4' | '80mm' | '58mm' | 'prompt';
export type ThermalFontScale = 'compact' | 'normal' | 'large';
export type PaymentMethod = 'Cash' | 'Card' | 'Transfer';
export type InvoiceStatus = 'paid' | 'partial' | 'unpaid';
export type InventoryCategory = 'Frame' | 'Lens' | 'Contact Lens' | 'Eye Drop' | 'Consumable';
export type ServiceCategory = 'Exam' | 'Diagnostic' | 'Optical' | 'Contact Lens';
export type RxType = 'spectacle' | 'contact' | 'medication';
export type UserRole = 'admin' | 'doctor' | 'front_desk';
export type NetworkMode = 'standalone' | 'host' | 'client';
export type QueueStatus = 'waiting' | 'in_consultation' | 'completed' | 'cancelled';
export type QueuePriority = 'routine' | 'urgent';
export type NavRoute =
  | 'dashboard'
  | 'queue'
  | 'patients'
  | 'billing'
  | 'inventory'
  | 'outreach'
  | 'shifts'
  | 'reports'
  | 'settings';

export interface QueueEntry {
  id: string;
  patientId: string;
  patientName: string;
  patientCode: string;
  checkedInAt: string;
  checkedInBy: string;
  assignedDoctor: string;
  visitType: ClinicSpecialty;
  reason: string;
  priority: QueuePriority;
  status: QueueStatus;
  startedAt?: string;
  completedAt?: string;
}

export interface StaffUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  title: string;
  pinHash: string;
  salt: string;
  active: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface LanConfig {
  mode: NetworkMode;
  hostAddress: string;
  hostPort: number;
  pairingCode: string;
  lastSyncAt?: string;
  hostId?: string;
  hostName?: string;
  hostLocked?: boolean;
  boundHostId?: string;
  boundHostName?: string;
  strictSingleHostGuard?: boolean;
}

export interface ClinicSettings {
  clinicName: string;
  specialty: ClinicSpecialty;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  registrationNo: string;
  logoDataUrl: string | null;
  accentColor: string;

  // Invoice & Receipt Customization
  defaultPaperSize: PaperSize;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  currencySymbol: string;
  taxEnabled: boolean;
  taxLabel: string;
  taxRate: number;
  headerNote: string;
  footerNote: string;
  bankDetails: string;
  showLogo: boolean;
  showPatientId: boolean;
  showBarcode: boolean;
  showSignatureLine: boolean;

  // Printing & Hardware
  defaultCheckoutPrint: CheckoutPrintMode;
  barcodeScannerEnabled: boolean;
  autoDeductStock: boolean;
  thermalFontScale: ThermalFontScale;
  updatedAt: string;
}

export interface Patient {
  id: string;
  patientCode: string;
  fullName: string;
  dateOfBirth: string;
  sex: 'Female' | 'Male' | 'Other';
  phone: string;
  email: string;
  address: string;
  allergies: string;
  bloodGroup: string;
  createdAt: string;
}

export interface Visit {
  id: string;
  patientId: string;
  visitDate: string;
  specialty: ClinicSpecialty;
  clinician: string;
  chiefComplaint: string;
  clinicalNotes: string;
  vitals: string;
}

export interface SpectacleRxPayload {
  odSphere: string;
  odCylinder: string;
  odAxis: string;
  odAdd: string;
  osSphere: string;
  osCylinder: string;
  osAxis: string;
  osAdd: string;
  pd: string;
  lensType: string;
  expiryMonths?: string;
}

export interface ContactLensRxPayload {
  brand: string;
  wearSchedule: string;
  odBaseCurve: string;
  odDiameter: string;
  odPower: string;
  odCylinder: string;
  odAxis: string;
  osBaseCurve: string;
  osDiameter: string;
  osPower: string;
  osCylinder: string;
  osAxis: string;
}

export interface OcularMedicationItem {
  name: string;
  eye: 'OU (Both)' | 'OD (Right)' | 'OS (Left)';
  dosage: string;
  frequency: string;
  duration: string;
}

export interface OcularMedRxPayload {
  diagnosis: string;
  medications: OcularMedicationItem[];
}

export interface Prescription {
  id: string;
  patientId: string;
  visitId?: string;
  rxNumber: string;
  rxType: RxType;
  issuedDate: string;
  prescriber: string;
  payload: SpectacleRxPayload | ContactLensRxPayload | OcularMedRxPayload;
  notes: string;
}

export interface ServiceItem {
  id: string;
  code: string;
  name: string;
  category: ServiceCategory;
  unitPrice: number;
  description: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: InventoryCategory;
  batchNumber: string;
  expiryDate: string;
  stockQty: number;
  reorderLevel: number;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  updatedAt: string;
}

export interface InvoiceLineItem {
  id: string;
  itemType: 'service' | 'inventory' | 'custom';
  refId?: string;
  name: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface PaymentRecord {
  id: string;
  invoiceId: string;
  paidAt: string;
  method: PaymentMethod;
  amount: number;
  reference: string;
  cashierId?: string;
  cashierName?: string;
  shiftId?: string;
}

export interface StaffShift {
  id: string;
  staffId: string;
  staffName: string;
  staffRole: UserRole;
  clockInAt: string;
  clockOutAt?: string;
  status: 'open' | 'closed';
  openingFloat: number;
  expectedCash?: number;
  countedCash?: number;
  cashVariance?: number;
  cashTotal?: number;
  cardTotal?: number;
  transferTotal?: number;
  paymentCount?: number;
  notes: string;
  closedBy?: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  patientId: string | null;
  patientName: string;
  patientCode: string;
  issuedAt: string;
  items: InvoiceLineItem[];
  subtotal: number;
  discountType: 'amount' | 'percent';
  discountValue: number;
  discountAmount: number;
  taxEnabled: boolean;
  taxLabel: string;
  taxRate: number;
  taxAmount: number;
  total: number;
  amountPaid: number;
  balanceDue: number;
  status: InvoiceStatus;
  payments: PaymentRecord[];
  notes: string;
}

export type OutreachChannel = 'whatsapp' | 'email';
export type OutreachCategory =
  | 'holiday'
  | 'free_event'
  | 'promotion'
  | 'recall'
  | 'announcement';

export interface OutreachTemplate {
  id: string;
  name: string;
  category: OutreachCategory;
  channel: OutreachChannel;
  subject: string;
  body: string;
  isDefault?: boolean;
}

export interface OutreachCampaign {
  id: string;
  name: string;
  category: OutreachCategory;
  channel: OutreachChannel;
  subject: string;
  body: string;
  audienceLabel: string;
  countryCode: string;
  createdAt: string;
  createdBy: string;
  recipientIds: string[];
  sentIds: string[];
  failedIds?: string[];
  deliveryErrors?: Record<string, string>;
  whatsappTemplateName?: string;
  whatsappTemplateLang?: string;
}

export type EmailProviderPreset = 'gmail' | 'resend' | 'zoho' | 'brevo' | 'mailgun' | 'custom';

export interface OutreachDefaults {
  emailProvider: EmailProviderPreset;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpFrom: string;
  defaultCountryCode: string;
  whatsappApiVersion: string;
  whatsappTemplateName: string;
  whatsappTemplateLang: string;
}

export interface ClinicDatabase {
  schemaVersion: number;
  deploymentMode?: 'demo' | 'production';
  needsFirstRunSetup?: boolean;
  exportedAt?: string;
  settings: ClinicSettings;
  lan: LanConfig;
  users: StaffUser[];
  patients: Patient[];
  queue: QueueEntry[];
  visits: Visit[];
  prescriptions: Prescription[];
  services: ServiceItem[];
  inventory: InventoryItem[];
  invoices: Invoice[];
  shifts?: StaffShift[];
  outreachTemplates?: OutreachTemplate[];
  outreachCampaigns?: OutreachCampaign[];
  outreachDefaults?: OutreachDefaults;
}
