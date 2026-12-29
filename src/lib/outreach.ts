import type {
  ClinicSettings,
  EmailProviderPreset,
  OutreachCategory,
  OutreachDefaults,
  OutreachTemplate,
  Patient,
} from '../types/clinic.ts';

export const EMAIL_PROVIDER_PRESETS: Record<
  EmailProviderPreset,
  {
    label: string;
    host: string;
    port: number;
    secure: boolean;
    hint: string;
  }
> = {
  gmail: {
    label: 'Gmail / Google Workspace',
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    hint: 'Turn on 2-Step Verification in your Google Account, then open Security -> App Passwords to generate a 16-character password for SMTP_PASS.',
  },
  resend: {
    label: 'Resend',
    host: 'smtp.resend.com',
    port: 465,
    secure: true,
    hint: 'Create an API key in Resend -> API Keys. Use SMTP_USER=resend (literal word), your re_... API key as SMTP_PASS, and a verified sender address as SMTP_FROM (or onboarding@resend.dev for initial testing).',
  },
  zoho: {
    label: 'Zoho Mail',
    host: 'smtp.zoho.com',
    port: 465,
    secure: true,
    hint: 'Use your full Zoho email as SMTP_USER. If 2FA is enabled, create an App-Specific Password under Zoho Account -> Security.',
  },
  brevo: {
    label: 'Brevo (Sendinblue)',
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    hint: 'In Brevo, open SMTP & API -> SMTP to copy your SMTP login (SMTP_USER) and generate a dedicated SMTP key (SMTP_PASS).',
  },
  mailgun: {
    label: 'Mailgun',
    host: 'smtp.mailgun.org',
    port: 587,
    secure: false,
    hint: 'In Mailgun, go to Sending -> Domain Settings -> SMTP Credentials to get your postmaster username and SMTP password.',
  },
  custom: {
    label: 'Custom Clinic SMTP',
    host: 'mail.yourclinic.com',
    port: 587,
    secure: false,
    hint: 'Ask your web/email host for your outgoing SMTP hostname, port (usually 587 TLS or 465 SSL), and mailbox credentials.',
  },
};

export function createDefaultOutreachDefaults(clinicEmail = 'frontdesk@clearvieweye.ng'): OutreachDefaults {
  return {
    emailProvider: 'gmail',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    smtpFrom: clinicEmail || 'frontdesk@clearvieweye.ng',
    defaultCountryCode: '234',
    whatsappApiVersion: 'v21.0',
    whatsappTemplateName: '',
    whatsappTemplateLang: 'en_US',
  };
}

export const OUTREACH_CATEGORY_LABELS: Record<OutreachCategory, string> = {
  holiday: 'Holiday Greeting',
  free_event: 'Free Eye Event',
  promotion: 'Optical Promo',
  recall: 'Exam Recall',
  announcement: 'Announcement',
};

export const OUTREACH_VARIABLES: { token: string; label: string }[] = [
  { token: '{first_name}', label: 'First Name' },
  { token: '{full_name}', label: 'Full Name' },
  { token: '{patient_code}', label: 'Patient ID' },
  { token: '{clinic_name}', label: 'Clinic Name' },
  { token: '{clinic_phone}', label: 'Clinic Phone' },
  { token: '{clinic_address}', label: 'Clinic Address' },
];

export const DEFAULT_OUTREACH_TEMPLATES: OutreachTemplate[] = [
  {
    id: 'tpl-holiday-wa',
    name: 'Holiday Greeting & Clinic Hours',
    category: 'holiday',
    channel: 'whatsapp',
    subject: '',
    body: 'Warm season’s greetings, {first_name}! Wishing you and your family bright, healthy vision from all of us at {clinic_name}. We remain open for eye exams and frame pickups — reply or call {clinic_phone} to book a visit.',
    isDefault: true,
  },
  {
    id: 'tpl-free-event-wa',
    name: 'Free Eye Screening Invite',
    category: 'free_event',
    channel: 'whatsapp',
    subject: '',
    body: 'Hello {first_name}, you and your loved ones are invited to our FREE Community Eye & Glaucoma Screening at {clinic_name} ({clinic_address}). Complimentary visual acuity and eye pressure checks included! Call {clinic_phone} to reserve your slot.',
    isDefault: true,
  },
  {
    id: 'tpl-promo-wa',
    name: 'Optical Frame & Lens Promo',
    category: 'promotion',
    channel: 'whatsapp',
    subject: '',
    body: 'Hi {first_name}! Time to refresh your eyewear? Enjoy 15% off anti-blue-light lenses and selected designer frames this month at {clinic_name}. Show your Patient ID ({patient_code}) at our front desk or call {clinic_phone} to schedule a fitting.',
    isDefault: true,
  },
  {
    id: 'tpl-holiday-email',
    name: 'Holiday Wishes & Year-End Reminder',
    category: 'holiday',
    channel: 'email',
    subject: 'Warm Holiday Wishes from {clinic_name}',
    body: 'Dear {full_name},\n\nThank you for trusting {clinic_name} with your eye care this year. We wish you and your family a joyful holiday season and clear vision ahead.\n\nIf you or a family member would like a year-end eye checkup or new lenses before the rush, simply reply to this email or call us on {clinic_phone}.\n\nWarm regards,\nFront Desk Team\n{clinic_name}\n{clinic_address}',
    isDefault: true,
  },
  {
    id: 'tpl-free-event-email',
    name: 'Free Vision Screening Day Invitation',
    category: 'free_event',
    channel: 'email',
    subject: 'You’re Invited: Free Eye Screening Day at {clinic_name}',
    body: 'Dear {full_name},\n\nWe are pleased to invite you, your family, and friends to our upcoming Free Eye Screening Day at {clinic_name}.\n\nWhat is included:\n- Visual acuity & reading check\n- Eye pressure (glaucoma) screening\n- Frame adjustments & optical cleaning\n\nLocation: {clinic_address}\nBookings & Enquiries: {clinic_phone}\n\nBring your Patient ID ({patient_code}) if you already have one on file.\n\nWe look forward to seeing you!\n{clinic_name}',
    isDefault: true,
  },
  {
    id: 'tpl-recall-email',
    name: 'Annual Eye Checkup Reminder',
    category: 'recall',
    channel: 'email',
    subject: 'Time for Your Annual Eye Exam — {clinic_name}',
    body: 'Dear {full_name},\n\nIt has been a while since your last visit to {clinic_name}. Regular eye exams help keep your prescription current and catch early changes to eye health before symptoms appear.\n\nPlease call {clinic_phone} or reply to this email to reserve a convenient appointment.\n\nPatient ID: {patient_code}\n{clinic_name} · {clinic_address}',
    isDefault: true,
  },
];

export function getFirstName(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) return 'Patient';
  return trimmed.split(/\s+/)[0] || 'Patient';
}

/**
 * Normalizes a phone number into digits suitable for https://wa.me/<digits>.
 * Preserves international numbers starting with '+', and prepends defaultCountryCode
 * for local numbers starting with '0' (e.g. Nigerian 0803... -> 234803...).
 */
export function normalizeWhatsAppNumber(phone: string, defaultCountryCode = '234'): string {
  const raw = (phone || '').trim();
  if (!raw) return '';
  const hasPlus = raw.startsWith('+');
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  const cc = (defaultCountryCode || '').replace(/\D/g, '');
  if (!hasPlus && cc) {
    if (digits.startsWith('0')) {
      digits = cc + digits.slice(1);
    } else if (digits.length === 10 && cc === '234') {
      digits = cc + digits;
    } else if (digits.length === 10 && cc === '1') {
      digits = cc + digits;
    }
  }
  return digits;
}

export function renderMessageTemplate(
  template: string,
  patient: Pick<Patient, 'fullName' | 'patientCode'> | null,
  settings: Pick<ClinicSettings, 'clinicName' | 'phone' | 'address'>
): string {
  const fullName = patient?.fullName?.trim() || 'Valued Patient';
  const firstName = getFirstName(fullName);
  const code = patient?.patientCode?.trim() || '—';

  return template
    .replaceAll('{first_name}', firstName)
    .replaceAll('{full_name}', fullName)
    .replaceAll('{patient_code}', code)
    .replaceAll('{clinic_name}', settings.clinicName || 'our clinic')
    .replaceAll('{clinic_phone}', settings.phone || '')
    .replaceAll('{clinic_address}', settings.address || '');
}

export function buildWhatsAppHref(
  phone: string,
  message: string,
  defaultCountryCode = '234'
): string {
  const digits = normalizeWhatsAppNumber(phone, defaultCountryCode);
  if (!digits) return '#';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function buildMailtoHref(email: string, subject: string, body: string): string {
  const addr = (email || '').trim();
  if (!addr) return '#';
  const params = new URLSearchParams();
  if (subject.trim()) params.set('subject', subject);
  if (body.trim()) params.set('body', body);
  return `mailto:${addr}?${params.toString().replace(/\+/g, '%20')}`;
}

export function buildBccMailtoHref(emails: string[], subject: string, body: string): string {
  const clean = emails.map((e) => e.trim()).filter(Boolean);
  if (clean.length === 0) return '#';
  const params = new URLSearchParams();
  params.set('bcc', clean.join(','));
  if (subject.trim()) params.set('subject', subject);
  if (body.trim()) params.set('body', body);
  return `mailto:?${params.toString().replace(/\+/g, '%20')}`;
}
