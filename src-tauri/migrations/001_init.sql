-- ClearView Eye Clinic SQLite Schema (v2 - Dedicated Eye Clinic)
-- Compatible with tauri-plugin-sql (sqlite:clinic.db)

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS clinic_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  clinic_name TEXT NOT NULL DEFAULT 'ClearView Eye Clinic',
  specialty TEXT NOT NULL DEFAULT 'general_optometry' CHECK (specialty IN ('general_optometry', 'optical_dispensary', 'retina_glaucoma', 'pediatric_contact')),
  tagline TEXT NOT NULL DEFAULT 'Comprehensive eye exams, contact lenses, and optical care',
  address TEXT NOT NULL DEFAULT '14 Admiralty Way, Lekki Phase 1, Lagos',
  phone TEXT NOT NULL DEFAULT '+234 803 555 0148',
  email TEXT NOT NULL DEFAULT 'frontdesk@clearvieweye.ng',
  registration_no TEXT NOT NULL DEFAULT 'ODORBN-44821',
  logo_path TEXT,
  accent_color TEXT NOT NULL DEFAULT '#0D6E6E',

  -- Invoice & Receipt Customization
  default_paper_size TEXT NOT NULL DEFAULT 'A4' CHECK (default_paper_size IN ('A4', '80mm', '58mm')),
  invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
  next_invoice_number INTEGER NOT NULL DEFAULT 1007,
  currency_symbol TEXT NOT NULL DEFAULT '₦',
  tax_enabled INTEGER NOT NULL DEFAULT 1,
  tax_label TEXT NOT NULL DEFAULT 'VAT',
  tax_rate REAL NOT NULL DEFAULT 7.5,
  header_note TEXT NOT NULL DEFAULT 'Thank you for visiting ClearView Eye Clinic. Please bring this receipt when collecting eyewear.',
  footer_note TEXT NOT NULL DEFAULT 'Custom prescription lenses are typically ready in 5–7 business days. Opened contact lens boxes are non-returnable.',
  bank_details TEXT NOT NULL DEFAULT 'Zenith Bank · ClearView Eye Clinic · Acct: 1018442901',
  show_logo INTEGER NOT NULL DEFAULT 1,
  show_patient_id INTEGER NOT NULL DEFAULT 1,
  show_barcode INTEGER NOT NULL DEFAULT 1,
  show_signature_line INTEGER NOT NULL DEFAULT 1,

  -- Printing & Hardware
  default_checkout_print TEXT NOT NULL DEFAULT '80mm' CHECK (default_checkout_print IN ('A4', '80mm', '58mm', 'prompt')),
  barcode_scanner_enabled INTEGER NOT NULL DEFAULT 1,
  auto_deduct_stock INTEGER NOT NULL DEFAULT 1,
  thermal_font_scale TEXT NOT NULL DEFAULT 'normal' CHECK (thermal_font_scale IN ('compact', 'normal', 'large')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  patient_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  date_of_birth TEXT,
  sex TEXT CHECK (sex IN ('Female', 'Male', 'Other')),
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  allergies TEXT,
  blood_group TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  visit_date TEXT NOT NULL,
  specialty TEXT NOT NULL CHECK (specialty IN ('general_optometry', 'optical_dispensary', 'retina_glaucoma', 'pediatric_contact')),
  clinician TEXT NOT NULL,
  chief_complaint TEXT NOT NULL,
  clinical_notes TEXT,
  vitals TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prescriptions (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  visit_id TEXT,
  rx_number TEXT NOT NULL UNIQUE,
  rx_type TEXT NOT NULL CHECK (rx_type IN ('spectacle', 'contact', 'medication')),
  issued_date TEXT NOT NULL,
  prescriber TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
  FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Exam', 'Diagnostic', 'Optical', 'Contact Lens')),
  unit_price REAL NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Frame', 'Lens', 'Contact Lens', 'Eye Drop', 'Consumable')),
  batch_number TEXT,
  expiry_date TEXT,
  stock_qty INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 10,
  unit TEXT NOT NULL DEFAULT 'units',
  cost_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  patient_id TEXT,
  patient_name TEXT NOT NULL,
  patient_code TEXT,
  issued_at TEXT NOT NULL,
  subtotal REAL NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'amount' CHECK (discount_type IN ('amount', 'percent')),
  discount_value REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  tax_enabled INTEGER NOT NULL DEFAULT 1,
  tax_label TEXT NOT NULL DEFAULT 'VAT',
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  balance_due REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('paid', 'partial', 'unpaid')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('service', 'inventory', 'custom')),
  ref_id TEXT,
  name TEXT NOT NULL,
  sku TEXT,
  quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL,
  FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('Cash', 'Card', 'Transfer')),
  amount REAL NOT NULL,
  reference TEXT,
  cashier_id TEXT,
  cashier_name TEXT,
  shift_id TEXT,
  FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS staff_shifts (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  staff_role TEXT NOT NULL CHECK (staff_role IN ('admin', 'doctor', 'front_desk')),
  clock_in_at TEXT NOT NULL,
  clock_out_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_float REAL NOT NULL DEFAULT 0,
  expected_cash REAL,
  counted_cash REAL,
  cash_variance REAL,
  cash_total REAL,
  card_total REAL,
  transfer_total REAL,
  payment_count INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  closed_by TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'doctor', 'front_desk')),
  title TEXT,
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS queue_entries (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  patient_code TEXT NOT NULL,
  checked_in_at TEXT NOT NULL,
  checked_in_by TEXT NOT NULL,
  assigned_doctor TEXT,
  visit_type TEXT NOT NULL CHECK (visit_type IN ('general_optometry', 'optical_dispensary', 'retina_glaucoma', 'pediatric_contact')),
  reason TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'routine' CHECK (priority IN ('routine', 'urgent')),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_consultation', 'completed', 'cancelled')),
  started_at TEXT,
  completed_at TEXT,
  FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS outreach_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('holiday', 'free_event', 'promotion', 'recall', 'announcement')),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS outreach_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('holiday', 'free_event', 'promotion', 'recall', 'announcement')),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  audience_label TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT '234',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT NOT NULL,
  recipient_ids_json TEXT NOT NULL DEFAULT '[]',
  sent_ids_json TEXT NOT NULL DEFAULT '[]',
  failed_ids_json TEXT NOT NULL DEFAULT '[]',
  delivery_errors_json TEXT NOT NULL DEFAULT '{}',
  whatsapp_template_name TEXT,
  whatsapp_template_lang TEXT
);

CREATE TABLE IF NOT EXISTS outreach_defaults (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email_provider TEXT NOT NULL DEFAULT 'gmail' CHECK (email_provider IN ('gmail', 'resend', 'zoho', 'brevo', 'mailgun', 'custom')),
  smtp_host TEXT NOT NULL DEFAULT 'smtp.gmail.com',
  smtp_port INTEGER NOT NULL DEFAULT 587,
  smtp_secure INTEGER NOT NULL DEFAULT 0,
  smtp_from TEXT NOT NULL DEFAULT 'frontdesk@clearvieweye.ng',
  default_country_code TEXT NOT NULL DEFAULT '234',
  whatsapp_api_version TEXT NOT NULL DEFAULT 'v21.0',
  whatsapp_template_name TEXT NOT NULL DEFAULT '',
  whatsapp_template_lang TEXT NOT NULL DEFAULT 'en_US'
);

CREATE INDEX IF NOT EXISTS idx_patients_code ON patients(patient_code);
CREATE INDEX IF NOT EXISTS idx_inventory_barcode ON inventory_items(barcode);
CREATE INDEX IF NOT EXISTS idx_invoices_issued ON invoices(issued_at);
CREATE INDEX IF NOT EXISTS idx_payments_method ON payments(method);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_queue_status ON queue_entries(status);
CREATE INDEX IF NOT EXISTS idx_outreach_campaigns_channel ON outreach_campaigns(channel);
CREATE INDEX IF NOT EXISTS idx_staff_shifts_staff_status ON staff_shifts(staff_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_shift ON payments(shift_id);
