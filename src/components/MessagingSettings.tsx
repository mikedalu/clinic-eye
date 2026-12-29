import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Mail,
  MessageCircle,
  HelpCircle,
  Copy,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Send,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type {
  ClinicDatabase,
  EmailProviderPreset,
  OutreachDefaults,
  StaffUser,
} from '../types/clinic.ts';
import { downloadTextFile } from '../lib/db.ts';
import {
  createDefaultOutreachDefaults,
  EMAIL_PROVIDER_PRESETS,
} from '../lib/outreach.ts';

interface ProviderStatus {
  emailConfigured: boolean;
  smtpHostLabel: string | null;
  smtpFrom: string | null;
  whatsappConfigured: boolean;
  whatsappApiVersion: string | null;
  maxBatchSize: number;
}

interface HelpTooltipProps {
  title: string;
  text: string;
}

function HelpTooltip({ title, text }: HelpTooltipProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <span
      ref={ref}
      className="relative inline-flex items-center align-middle ml-1.5"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onFocus={() => setOpen(true)}
        aria-label={`How to get ${title}`}
        className="text-[#8A99A6] hover:text-brand focus:text-brand cursor-pointer transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute left-0 sm:left-1/2 sm:-translate-x-1/2 bottom-full mb-2 z-40 w-[260px] bg-[#121C24] text-white text-[11px] leading-relaxed rounded-md p-3 shadow-lg font-normal normal-case tracking-normal"
        >
          <span className="block font-semibold text-white mb-1">{title}</span>
          <span className="block text-[#DCE3E8]">{text}</span>
        </span>
      )}
    </span>
  );
}

interface MessagingSettingsProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  onUpdateOutreachDefaults: (patch: Partial<OutreachDefaults>) => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function MessagingSettings({
  db,
  currentUser,
  onUpdateOutreachDefaults,
  onToast,
}: MessagingSettingsProps) {
  const defaults = useMemo<OutreachDefaults>(
    () => ({
      ...createDefaultOutreachDefaults(db.settings.email),
      ...(db.outreachDefaults ?? {}),
    }),
    [db.outreachDefaults, db.settings.email]
  );

  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [testEmail, setTestEmail] = useState(db.settings.email || '');
  const [testPhone, setTestPhone] = useState(db.settings.phone || '');
  const [testingChannel, setTestingChannel] = useState<'idle' | 'email' | 'whatsapp'>('idle');

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/outreach/status');
      if (res.ok) {
        setStatus((await res.json()) as ProviderStatus);
      }
    } catch {
      setStatus(null);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const activePreset = EMAIL_PROVIDER_PRESETS[defaults.emailProvider];

  const handleSelectPreset = (presetKey: EmailProviderPreset) => {
    const preset = EMAIL_PROVIDER_PRESETS[presetKey];
    onUpdateOutreachDefaults({
      emailProvider: presetKey,
      smtpHost: preset.host,
      smtpPort: preset.port,
      smtpSecure: preset.secure,
      smtpFrom: defaults.smtpFrom || db.settings.email || 'frontdesk@clearvieweye.ng',
    });
    onToast(`Applied ${preset.label} defaults.`, 'info');
  };

  const envSnippet = useMemo(() => {
    const safeHost = defaults.smtpHost.trim() || 'smtp.gmail.com';
    const safePort = Number.isFinite(defaults.smtpPort) && defaults.smtpPort > 0 ? defaults.smtpPort : 587;
    const safeFrom = defaults.smtpFrom.trim() || db.settings.email || 'frontdesk@clearvieweye.ng';
    const safeApiVersion = defaults.whatsappApiVersion.trim() || 'v21.0';
    const defaultUser = defaults.emailProvider === 'resend' ? 'resend' : '';
    return [
      `# Bulk Email via SMTP (${activePreset.label})`,
      `SMTP_HOST=${safeHost}`,
      `SMTP_PORT=${safePort}`,
      `SMTP_SECURE=${defaults.smtpSecure ? 'true' : 'false'}`,
      `SMTP_FROM=${safeFrom}`,
      `SMTP_USER=${defaultUser}`,
      `SMTP_PASS=`,
      ``,
      `# Bulk WhatsApp via Meta WhatsApp Business Cloud API`,
      `WHATSAPP_API_VERSION=${safeApiVersion}`,
      `WHATSAPP_PHONE_NUMBER_ID=`,
      `WHATSAPP_ACCESS_TOKEN=`,
    ].join('\n');
  }, [defaults, db.settings.email, activePreset.label]);

  const copyEnvSnippet = async () => {
    try {
      await navigator.clipboard.writeText(envSnippet);
      onToast('Copied prepopulated server environment block.');
    } catch {
      onToast('Clipboard unavailable in this browser.', 'error');
    }
  };

  const handleTestSend = async (channel: 'email' | 'whatsapp') => {
    const to = channel === 'email' ? testEmail.trim() : testPhone.trim();
    if (!to) {
      onToast(
        channel === 'email' ? 'Enter a test email address.' : 'Enter a test WhatsApp number.',
        'error'
      );
      return;
    }
    setTestingChannel(channel);
    try {
      const res = await fetch('/api/outreach/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ClearView-App',
        },
        body: JSON.stringify({
          requestedByRole: currentUser.role,
          channel,
          to,
          countryCode: defaults.defaultCountryCode || '234',
          subject: `ClearView Connection Test — ${db.settings.clinicName}`,
          body: `This is a test message confirming bulk ${channel === 'email' ? 'Email (SMTP)' : 'WhatsApp Cloud API'} is working on ${db.settings.clinicName}.`,
          whatsappTemplateName: channel === 'whatsapp' ? defaults.whatsappTemplateName.trim() : '',
          whatsappTemplateLang: defaults.whatsappTemplateLang.trim() || 'en_US',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onToast(data.error || 'Connection test failed.', 'error');
        return;
      }
      onToast(`Test ${channel === 'email' ? 'email' : 'WhatsApp'} delivered to ${to}.`);
    } catch {
      onToast('Could not reach Host server test endpoint.', 'error');
    } finally {
      setTestingChannel('idle');
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md text-[#121C24] placeholder:text-[#8A99A6] focus-brand transition-colors';
  const labelClass = 'inline-flex items-center text-[12px] font-medium text-[#3B4B57] mb-1.5';

  return (
    <div className="space-y-6">
      {/* Live Host Readiness Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 bg-white border border-[#E3E8EC] rounded-lg divide-y md:divide-y-0 md:divide-x divide-[#E3E8EC]">
        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-[#556572]">Host Email (SMTP)</div>
            <div
              className={`mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold ${
                status?.emailConfigured ? 'text-[#15803D]' : 'text-[#556572]'
              }`}
            >
              {status?.emailConfigured ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#B45309]" />
              )}
              {status?.emailConfigured ? 'Configured & Ready' : 'Needs Server Secrets'}
            </div>
            <div className="text-[11px] text-[#6B7A87] mt-0.5 truncate">
              {status?.emailConfigured
                ? status.smtpFrom || status.smtpHostLabel
                : `Preset: ${activePreset.label}`}
            </div>
          </div>
          <Mail className="w-5 h-5 text-[#8A99A6] shrink-0" />
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-[#556572]">Host WhatsApp Cloud API</div>
            <div
              className={`mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold ${
                status?.whatsappConfigured ? 'text-[#15803D]' : 'text-[#556572]'
              }`}
            >
              {status?.whatsappConfigured ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#B45309]" />
              )}
              {status?.whatsappConfigured ? 'Configured & Ready' : 'Needs Server Secrets'}
            </div>
            <div className="text-[11px] text-[#6B7A87] mt-0.5">
              {status?.whatsappConfigured
                ? `Meta Graph ${status.whatsappApiVersion}`
                : 'Optional for 1-click bulk WhatsApp'}
            </div>
          </div>
          <MessageCircle className="w-5 h-5 text-[#8A99A6] shrink-0" />
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-[#556572]">Credential Security</div>
            <div className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#121C24]">
              <ShieldCheck className="w-4 h-4 text-brand" />
              Host Server Only
            </div>
            <div className="text-[11px] text-[#6B7A87] mt-0.5">
              Passwords &amp; tokens stay in server env vars
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchStatus()}
            disabled={loadingStatus}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Main Two-Column Setup Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Prepopulated Defaults + Tooltip Helpers */}
        <div className="xl:col-span-7 space-y-6">
          {/* Email SMTP Defaults */}
          <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-[15px] font-semibold text-[#121C24]">
                  Bulk Email Defaults (SMTP)
                </h2>
                <p className="text-[12px] text-[#556572] mt-0.5">
                  Choose a provider to prepopulate host and port. Hover or tap <span className="font-mono">?</span> for step-by-step setup help.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onUpdateOutreachDefaults(createDefaultOutreachDefaults(db.settings.email));
                  onToast('Restored default messaging presets.', 'info');
                }}
                className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
              >
                Reset defaults
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(EMAIL_PROVIDER_PRESETS) as EmailProviderPreset[]).map((key) => {
                const preset = EMAIL_PROVIDER_PRESETS[key];
                const active = defaults.emailProvider === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectPreset(key)}
                    className={`px-3 py-1.5 text-[12px] font-medium rounded-md border cursor-pointer transition-colors ${
                      active
                        ? 'bg-brand-soft border-brand text-brand'
                        : 'bg-white border-[#D4DCE2] text-[#3B4B57] hover:bg-[#F6F8F9]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="p-3 bg-[#F8FAFB] border border-[#E3E8EC] rounded-md text-[12px] text-[#3B4B57] leading-relaxed">
              <span className="font-semibold text-[#121C24]">{activePreset.label}: </span>
              {activePreset.hint}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-6">
                <label className={labelClass} htmlFor="smtp-host">
                  SMTP_HOST
                  <HelpTooltip
                    title="SMTP_HOST"
                    text="Your email provider's outgoing mail server hostname (e.g., smtp.gmail.com, smtp.resend.com, smtp.zoho.com, or smtp-relay.brevo.com). Picking a preset above fills this in automatically."
                  />
                </label>
                <input
                  id="smtp-host"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={defaults.smtpHost}
                  onChange={(e) => onUpdateOutreachDefaults({ smtpHost: e.target.value })}
                />
              </div>

              <div className="sm:col-span-3">
                <label className={labelClass} htmlFor="smtp-port">
                  SMTP_PORT
                  <HelpTooltip
                    title="SMTP_PORT"
                    text="Use 587 for STARTTLS (recommended for Gmail, Brevo, Mailgun) or 465 for SSL/TLS (recommended for Resend and Zoho Mail)."
                  />
                </label>
                <input
                  id="smtp-port"
                  type="number"
                  min={1}
                  max={65535}
                  className={`${inputClass} font-mono tabular-nums`}
                  value={defaults.smtpPort}
                  onChange={(e) =>
                    onUpdateOutreachDefaults({
                      smtpPort: Math.max(1, Number(e.target.value) || 587),
                    })
                  }
                />
              </div>

              <div className="sm:col-span-3 flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-[12px] text-[#121C24] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={defaults.smtpSecure}
                    onChange={(e) => onUpdateOutreachDefaults({ smtpSecure: e.target.checked })}
                    className="w-4 h-4 accent-[#0D6E6E]"
                  />
                  SSL (465)
                  <HelpTooltip
                    title="SMTP_SECURE"
                    text="Leave unchecked (false) for port 587 STARTTLS. Check this (true) when using port 465 SSL."
                  />
                </label>
              </div>

              <div className="sm:col-span-12">
                <label className={labelClass} htmlFor="smtp-from">
                  SMTP_FROM (Sender Address)
                  <HelpTooltip
                    title="SMTP_FROM"
                    text="The email address patients see as the sender (e.g., frontdesk@clearvieweye.ng). For Gmail/Zoho, use the same verified mailbox as SMTP_USER to avoid spam filtering."
                  />
                </label>
                <input
                  id="smtp-from"
                  type="email"
                  className={`${inputClass} font-mono`}
                  value={defaults.smtpFrom}
                  onChange={(e) => onUpdateOutreachDefaults({ smtpFrom: e.target.value })}
                  placeholder={db.settings.email || 'frontdesk@clearvieweye.ng'}
                />
              </div>
            </div>

            {/* Required Server Secrets Checklist (read-only status, no password input) */}
            <div className="pt-3 border-t border-[#EEF2F5] space-y-2">
              <div className="text-[12px] font-medium text-[#3B4B57]">
                Secret Values Added on Host Server (Not Typed in Browser)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                <div className="px-3 py-2.5 bg-[#FAFBFB] border border-[#E3E8EC] rounded-md flex items-center justify-between">
                  <span className="inline-flex items-center font-mono text-[#121C24]">
                    SMTP_USER
                    <HelpTooltip
                      title="Where to get SMTP_USER"
                      text="Resend: always the literal word resend. Gmail/Zoho: your full mailbox email. Brevo: SMTP & API -> SMTP Login. Mailgun: postmaster@yourdomain."
                    />
                  </span>
                  <span className={status?.emailConfigured ? 'text-[#15803D] font-medium' : 'text-[#B45309]'}>
                    {status?.emailConfigured ? 'Set' : 'Pending'}
                  </span>
                </div>

                <div className="px-3 py-2.5 bg-[#FAFBFB] border border-[#E3E8EC] rounded-md flex items-center justify-between">
                  <span className="inline-flex items-center font-mono text-[#121C24]">
                    SMTP_PASS
                    <HelpTooltip
                      title="Where to get SMTP_PASS"
                      text="Resend: create an API key in Resend -> API Keys (starts with re_). Gmail: enable 2-Step Verification -> App Passwords -> 16-character password. Brevo/Mailgun: copy your SMTP API key."
                    />
                  </span>
                  <span className={status?.emailConfigured ? 'text-[#15803D] font-medium' : 'text-[#B45309]'}>
                    {status?.emailConfigured ? 'Set' : 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* WhatsApp Business Cloud API Defaults */}
          <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">
                Bulk WhatsApp Defaults (Meta Cloud API)
              </h2>
              <p className="text-[12px] text-[#556572] mt-0.5">
                These defaults prepopulate the Outreach composer automatically for Front Desk &amp; Cashier.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelClass} htmlFor="wa-cc">
                  Default Country Code
                  <HelpTooltip
                    title="Default Country Code"
                    text="Digits only without '+'. Defaults to 234 (Nigeria) so local numbers like 0803... convert cleanly to 234803... for WhatsApp. Use 1 for US/Canada or 44 for UK."
                  />
                </label>
                <input
                  id="wa-cc"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={defaults.defaultCountryCode}
                  onChange={(e) =>
                    onUpdateOutreachDefaults({
                      defaultCountryCode: e.target.value.replace(/\D/g, '').slice(0, 4),
                    })
                  }
                  placeholder="234"
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="wa-ver">
                  WHATSAPP_API_VERSION
                  <HelpTooltip
                    title="Graph API Version"
                    text="Meta WhatsApp Cloud API version string (default v21.0). You can confirm your app's version inside developers.facebook.com -> Your App -> WhatsApp -> API Setup."
                  />
                </label>
                <input
                  id="wa-ver"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={defaults.whatsappApiVersion}
                  onChange={(e) => onUpdateOutreachDefaults({ whatsappApiVersion: e.target.value.trim() })}
                  placeholder="v21.0"
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="wa-lang">
                  Template Language
                  <HelpTooltip
                    title="Template Language Code"
                    text="Must exactly match the language selected when your template was approved in Meta WhatsApp Manager (commonly en_US or en)."
                  />
                </label>
                <input
                  id="wa-lang"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={defaults.whatsappTemplateLang}
                  onChange={(e) => onUpdateOutreachDefaults({ whatsappTemplateLang: e.target.value.trim() })}
                  placeholder="en_US"
                />
              </div>

              <div className="sm:col-span-3">
                <label className={labelClass} htmlFor="wa-tpl">
                  Default Approved Template Name (optional)
                  <HelpTooltip
                    title="Meta Approved Template Name"
                    text="For bulk business-initiated messages, Meta requires an approved template (e.g., holiday_greeting or free_screening_invite). Create and submit templates inside Meta Business Suite -> WhatsApp Manager -> Message Templates."
                  />
                </label>
                <input
                  id="wa-tpl"
                  type="text"
                  className={`${inputClass} font-mono`}
                  value={defaults.whatsappTemplateName}
                  onChange={(e) =>
                    onUpdateOutreachDefaults({
                      whatsappTemplateName: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                    })
                  }
                  placeholder="e.g. holiday_greeting"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-[#EEF2F5] space-y-2">
              <div className="text-[12px] font-medium text-[#3B4B57]">
                Secret Values Added on Host Server (Not Typed in Browser)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                <div className="px-3 py-2.5 bg-[#FAFBFB] border border-[#E3E8EC] rounded-md flex items-center justify-between">
                  <span className="inline-flex items-center font-mono text-[#121C24]">
                    WHATSAPP_PHONE_NUMBER_ID
                    <HelpTooltip
                      title="Where to get Phone Number ID"
                      text="Go to developers.facebook.com -> Create/Open Business App -> Add WhatsApp product -> API Setup. Copy the numeric 'Phone number ID' (not your regular phone number)."
                    />
                  </span>
                  <span className={status?.whatsappConfigured ? 'text-[#15803D] font-medium' : 'text-[#B45309]'}>
                    {status?.whatsappConfigured ? 'Set' : 'Pending'}
                  </span>
                </div>

                <div className="px-3 py-2.5 bg-[#FAFBFB] border border-[#E3E8EC] rounded-md flex items-center justify-between">
                  <span className="inline-flex items-center font-mono text-[#121C24]">
                    WHATSAPP_ACCESS_TOKEN
                    <HelpTooltip
                      title="Where to get Access Token"
                      text="For testing, copy the temporary token under API Setup. For live clinic use, go to Meta Business Settings -> System Users -> Add Admin System User -> Generate Token with 'whatsapp_business_messaging' permission (never expires)."
                    />
                  </span>
                  <span className={status?.whatsappConfigured ? 'text-[#15803D] font-medium' : 'text-[#B45309]'}>
                    {status?.whatsappConfigured ? 'Set' : 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Copyable Prepopulated .env Snippet + Test Connection */}
        <div className="xl:col-span-5 space-y-6">
          <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">
                Ready-to-Paste Server Config (.env)
              </h2>
              <p className="text-[12px] text-[#556572] mt-0.5 leading-relaxed">
                Copy this block into your Host PC <span className="font-mono">.env</span> file (or deployment Secrets panel) and fill in the blank secret values. Client PCs automatically use the Host server without needing credentials.
              </p>
            </div>

            <pre className="p-3.5 bg-[#121C24] text-[#DCE3E8] text-[11.5px] font-mono rounded-md overflow-x-auto leading-relaxed">
              {envSnippet}
            </pre>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void copyEnvSnippet()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-medium text-white bg-brand rounded-md cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy .env Snippet
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(envSnippet, 'clearview-messaging.env.example', 'text/plain;charset=utf-8');
                  onToast('Downloaded prepopulated messaging .env template.');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Template
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#E3E8EC] rounded-lg p-6 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#121C24]">Test Host Connection</h2>
              <p className="text-[12px] text-[#556572] mt-0.5">
                Send a single test message after adding your server variables to confirm delivery before launching a campaign.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className={labelClass} htmlFor="test-email-input">Test Email Recipient</label>
                <div className="flex items-center gap-2">
                  <input
                    id="test-email-input"
                    type="email"
                    className={inputClass}
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="admin@yourclinic.com"
                  />
                  <button
                    type="button"
                    disabled={testingChannel !== 'idle' || !status?.emailConfigured}
                    onClick={() => void handleTestSend('email')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-medium text-white bg-brand rounded-md disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    {testingChannel === 'email' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Test Email
                  </button>
                </div>
              </div>

              <div>
                <label className={labelClass} htmlFor="test-wa-input">Test WhatsApp Number</label>
                <div className="flex items-center gap-2">
                  <input
                    id="test-wa-input"
                    type="tel"
                    className={inputClass}
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="+234 803 555 0148"
                  />
                  <button
                    type="button"
                    disabled={testingChannel !== 'idle' || !status?.whatsappConfigured}
                    onClick={() => void handleTestSend('whatsapp')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-medium text-white bg-[#15803D] rounded-md disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    {testingChannel === 'whatsapp' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Test WA
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
