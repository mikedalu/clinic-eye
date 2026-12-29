import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Search,
  Mail,
  MessageCircle,
  Send,
  Copy,
  Download,
  Plus,
  Trash2,
  CheckCircle2,
  RotateCcw,
  BookmarkPlus,
  ChevronRight,
  Users,
  AlertCircle,
  FlaskConical,
  Loader2,
} from 'lucide-react';
import type {
  ClinicDatabase,
  OutreachCampaign,
  OutreachCategory,
  OutreachChannel,
  OutreachTemplate,
  Patient,
  StaffUser,
} from '../types/clinic.ts';
import {
  csvEscape,
  downloadTextFile,
  formatShortDate,
  generateId,
} from '../lib/db.ts';
import {
  buildBccMailtoHref,
  buildMailtoHref,
  buildWhatsAppHref,
  DEFAULT_OUTREACH_TEMPLATES,
  normalizeWhatsAppNumber,
  OUTREACH_CATEGORY_LABELS,
  OUTREACH_VARIABLES,
  renderMessageTemplate,
} from '../lib/outreach.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';

type AudienceSegment =
  | 'all'
  | 'inactive_6m'
  | 'inactive_12m'
  | 'spectacle'
  | 'contact'
  | 'open_balance'
  | 'birthday_month'
  | 'adults_40plus';

const SEGMENT_OPTIONS: { id: AudienceSegment; label: string }[] = [
  { id: 'all', label: 'All Reachable' },
  { id: 'inactive_6m', label: 'Inactive 6+ Months' },
  { id: 'inactive_12m', label: 'Inactive 12+ Months' },
  { id: 'spectacle', label: 'Spectacle Wearers' },
  { id: 'contact', label: 'Contact Lens Wearers' },
  { id: 'open_balance', label: 'Open Balances' },
  { id: 'birthday_month', label: 'Birthday This Month' },
  { id: 'adults_40plus', label: 'Adults 40+' },
];

interface ProviderStatus {
  emailConfigured: boolean;
  smtpHostLabel: string | null;
  smtpFrom: string | null;
  whatsappConfigured: boolean;
  whatsappApiVersion: string | null;
  maxBatchSize: number;
}

interface OutreachPageProps {
  db: ClinicDatabase;
  currentUser: StaffUser;
  onSaveCampaign: (campaign: OutreachCampaign, isNew: boolean) => void;
  onDeleteCampaign: (campaignId: string) => void;
  onToggleRecipientSent: (campaignId: string, patientId: string, sent: boolean) => void;
  onApplyBulkDeliveryResults: (
    campaignId: string,
    results: { patientId: string; status: 'sent' | 'failed' | 'dry_run'; error?: string }[]
  ) => void;
  onSaveTemplate: (template: OutreachTemplate) => void;
  onDeleteTemplate: (templateId: string) => void;
  onOpenMessagingSettings?: () => void;
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function daysSince(iso: string | undefined): number {
  if (!iso) return 9999;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 9999;
  return Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
}

function computeAge(dob: string): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age -= 1;
  return age;
}

export function OutreachPage({
  db,
  currentUser,
  onSaveCampaign,
  onDeleteCampaign,
  onToggleRecipientSent,
  onApplyBulkDeliveryResults,
  onSaveTemplate,
  onDeleteTemplate,
  onOpenMessagingSettings,
  onToast,
}: OutreachPageProps) {
  const templates =
    db.outreachTemplates && db.outreachTemplates.length > 0
      ? db.outreachTemplates
      : DEFAULT_OUTREACH_TEMPLATES;
  const campaigns = db.outreachCampaigns ?? [];
  const defaults = db.outreachDefaults;

  const [tab, setTab] = useState<'compose' | 'campaigns'>('compose');
  const [channel, setChannel] = useState<OutreachChannel>('whatsapp');
  const [category, setCategory] = useState<OutreachCategory>('holiday');
  const [campaignName, setCampaignName] = useState('Holiday Greetings 2026');
  const [subject, setSubject] = useState('Warm Holiday Wishes from {clinic_name}');
  const [body, setBody] = useState(DEFAULT_OUTREACH_TEMPLATES[0].body);
  const [whatsappTemplateName, setWhatsappTemplateName] = useState(
    defaults?.whatsappTemplateName || ''
  );
  const [whatsappTemplateLang, setWhatsappTemplateLang] = useState(
    defaults?.whatsappTemplateLang || 'en_US'
  );
  const [countryCode, setCountryCode] = useState(defaults?.defaultCountryCode || '234');
  const [segment, setSegment] = useState<AudienceSegment>('all');
  const [patientSearch, setPatientSearch] = useState('');
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(
    campaigns[0]?.id ?? null
  );
  const [deleteTarget, setDeleteTarget] = useState<OutreachCampaign | null>(null);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);

  // Server-side bulk dispatch state (no secrets ever enter browser state)
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [bulkBusy, setBulkBusy] = useState<'idle' | 'dry_run' | 'live' | 'test'>('idle');
  const [confirmLiveBulk, setConfirmLiveBulk] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [showTestRow, setShowTestRow] = useState(false);
  const [lastDryRunSummary, setLastDryRunSummary] = useState<{
    campaignId: string;
    ready: number;
    invalid: number;
    note: string;
  } | null>(null);

  const loadProviderStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/outreach/status');
      if (!res.ok) return;
      const data = (await res.json()) as ProviderStatus;
      setProviderStatus(data);
    } catch {
      // Preview or standalone mode without Express server
      setProviderStatus(null);
    }
  }, []);

  useEffect(() => {
    void loadProviderStatus();
  }, [loadProviderStatus]);

  // Quick lookup maps for patient targeting
  const patientMeta = useMemo(() => {
    const lastVisitByPatient = new Map<string, string>();
    for (const v of db.visits) {
      const prev = lastVisitByPatient.get(v.patientId);
      if (!prev || new Date(v.visitDate) > new Date(prev)) {
        lastVisitByPatient.set(v.patientId, v.visitDate);
      }
    }

    const rxTypesByPatient = new Map<string, Set<string>>();
    for (const rx of db.prescriptions) {
      const set = rxTypesByPatient.get(rx.patientId) ?? new Set<string>();
      set.add(rx.rxType);
      rxTypesByPatient.set(rx.patientId, set);
    }

    const openBalancePatients = new Set<string>();
    for (const inv of db.invoices) {
      if (inv.patientId && inv.balanceDue > 0) {
        openBalancePatients.add(inv.patientId);
      }
    }

    return { lastVisitByPatient, rxTypesByPatient, openBalancePatients };
  }, [db.visits, db.prescriptions, db.invoices]);

  // Stats for top summary strip
  const summary = useMemo(() => {
    const withPhone = db.patients.filter((p) => Boolean(normalizeWhatsAppNumber(p.phone, countryCode))).length;
    const withEmail = db.patients.filter((p) => Boolean(p.email?.trim())).length;
    const totalSent = campaigns.reduce((sum, c) => sum + c.sentIds.length, 0);
    return { withPhone, withEmail, totalSent };
  }, [db.patients, countryCode, campaigns]);

  // Filtered audience matching current segment + search + channel reachability
  const matchingAudience = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    const currentMonth = new Date().getMonth();

    return db.patients.filter((p) => {
      const reachable =
        channel === 'whatsapp'
          ? Boolean(normalizeWhatsAppNumber(p.phone, countryCode))
          : Boolean(p.email?.trim());
      if (!reachable) return false;

      if (q) {
        const hit =
          p.fullName.toLowerCase().includes(q) ||
          p.patientCode.toLowerCase().includes(q) ||
          p.phone.toLowerCase().includes(q) ||
          p.email.toLowerCase().includes(q);
        if (!hit) return false;
      }

      const lastVisit = patientMeta.lastVisitByPatient.get(p.id);
      const rxSet = patientMeta.rxTypesByPatient.get(p.id);
      const age = computeAge(p.dateOfBirth);

      switch (segment) {
        case 'inactive_6m':
          return daysSince(lastVisit) >= 180;
        case 'inactive_12m':
          return daysSince(lastVisit) >= 365;
        case 'spectacle':
          return Boolean(rxSet?.has('spectacle'));
        case 'contact':
          return Boolean(rxSet?.has('contact'));
        case 'open_balance':
          return patientMeta.openBalancePatients.has(p.id);
        case 'birthday_month': {
          if (!p.dateOfBirth) return false;
          const dob = new Date(p.dateOfBirth);
          return !Number.isNaN(dob.getTime()) && dob.getMonth() === currentMonth;
        }
        case 'adults_40plus':
          return age !== null && age >= 40;
        default:
          return true;
      }
    });
  }, [db.patients, channel, countryCode, patientSearch, segment, patientMeta]);

  const selectedRecipients = useMemo(
    () => matchingAudience.filter((p) => !excludedIds.has(p.id)),
    [matchingAudience, excludedIds]
  );

  const samplePatient: Patient | null = selectedRecipients[0] ?? matchingAudience[0] ?? null;

  const previewSubject = useMemo(
    () => renderMessageTemplate(subject, samplePatient, db.settings),
    [subject, samplePatient, db.settings]
  );
  const previewBody = useMemo(
    () => renderMessageTemplate(body, samplePatient, db.settings),
    [body, samplePatient, db.settings]
  );

  const channelTemplates = useMemo(
    () => templates.filter((t) => t.channel === channel),
    [templates, channel]
  );

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === activeCampaignId) ?? campaigns[0] ?? null,
    [campaigns, activeCampaignId]
  );

  const activeCampaignRecipients = useMemo(() => {
    if (!activeCampaign) return [];
    return activeCampaign.recipientIds
      .map((id) => db.patients.find((p) => p.id === id))
      .filter((p): p is Patient => Boolean(p));
  }, [activeCampaign, db.patients]);

  const activePendingRecipients = useMemo(() => {
    if (!activeCampaign) return [];
    const sentSet = new Set(activeCampaign.sentIds);
    return activeCampaignRecipients.filter((p) => !sentSet.has(p.id));
  }, [activeCampaign, activeCampaignRecipients]);

  const activeChannelConfigured = activeCampaign
    ? activeCampaign.channel === 'email'
      ? Boolean(providerStatus?.emailConfigured)
      : Boolean(providerStatus?.whatsappConfigured)
    : false;

  const applyTemplate = (tpl: OutreachTemplate) => {
    setChannel(tpl.channel);
    setCategory(tpl.category);
    setCampaignName(tpl.name);
    if (tpl.subject) setSubject(tpl.subject);
    setBody(tpl.body);
    onToast(`Loaded template: ${tpl.name}`, 'info');
  };

  const handleChannelSwitch = (nextChannel: OutreachChannel) => {
    setChannel(nextChannel);
    const matching = templates.find((t) => t.channel === nextChannel && t.category === category);
    if (matching) {
      setBody(matching.body);
      if (nextChannel === 'email' && matching.subject) setSubject(matching.subject);
    }
  };

  const togglePatientSelection = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => setExcludedIds(new Set());
  const handleClearAll = () => setExcludedIds(new Set(matchingAudience.map((p) => p.id)));

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`Copied ${label}.`);
    } catch {
      onToast('Clipboard unavailable in this browser.', 'error');
    }
  };

  const handleExportAudienceCsv = (
    list: Patient[],
    cfg: { name: string; channel: OutreachChannel; subject: string; body: string; countryCode: string }
  ) => {
    if (list.length === 0) {
      onToast('Select at least one recipient to export.', 'error');
      return;
    }
    const header = [
      'Patient ID',
      'Full Name',
      'Phone',
      'WhatsApp Number',
      'Email',
      'Last Visit',
      'Personalized Subject',
      'Personalized Message',
      'Direct Link',
    ];
    const rows = list.map((p) => {
      const personalizedSubject = renderMessageTemplate(cfg.subject, p, db.settings);
      const personalizedBody = renderMessageTemplate(cfg.body, p, db.settings);
      const waNum = normalizeWhatsAppNumber(p.phone, cfg.countryCode);
      const link =
        cfg.channel === 'whatsapp'
          ? buildWhatsAppHref(p.phone, personalizedBody, cfg.countryCode)
          : buildMailtoHref(p.email, personalizedSubject, personalizedBody);
      return [
        p.patientCode,
        p.fullName,
        p.phone,
        waNum,
        p.email,
        patientMeta.lastVisitByPatient.get(p.id)
          ? formatShortDate(patientMeta.lastVisitByPatient.get(p.id)!)
          : 'No visits',
        cfg.channel === 'email' ? personalizedSubject : '',
        personalizedBody,
        link === '#' ? '' : link,
      ];
    });
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => csvEscape(cell)).join(','))
      .join('\n');
    const slug = cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campaign';
    downloadTextFile(csv, `clearview-outreach-${slug}.csv`, 'text/csv;charset=utf-8');
    onToast(`Exported ${list.length} recipient${list.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleCreateCampaign = () => {
    if (!campaignName.trim()) {
      onToast('Enter a campaign name first.', 'error');
      return;
    }
    if (!body.trim()) {
      onToast('Write a message body before saving.', 'error');
      return;
    }
    if (channel === 'email' && !subject.trim()) {
      onToast('Enter an email subject line.', 'error');
      return;
    }
    if (selectedRecipients.length === 0) {
      onToast('Select at least one reachable patient.', 'error');
      return;
    }

    const segmentLabel = SEGMENT_OPTIONS.find((s) => s.id === segment)?.label ?? 'Custom';
    const campaign: OutreachCampaign = {
      id: generateId('cmp'),
      name: campaignName.trim(),
      category,
      channel,
      subject: channel === 'email' ? subject.trim() : '',
      body: body.trim(),
      audienceLabel: segmentLabel,
      countryCode: countryCode.replace(/\D/g, '') || '234',
      createdAt: new Date().toISOString(),
      createdBy: currentUser.fullName,
      recipientIds: selectedRecipients.map((p) => p.id),
      sentIds: [],
      failedIds: [],
      deliveryErrors: {},
      whatsappTemplateName: channel === 'whatsapp' ? whatsappTemplateName.trim() : undefined,
      whatsappTemplateLang: channel === 'whatsapp' ? whatsappTemplateLang.trim() || 'en_US' : undefined,
    };
    onSaveCampaign(campaign, true);
    setActiveCampaignId(campaign.id);
    setTab('campaigns');
  };

  const handleSaveCustomTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTemplateName.trim() || !body.trim()) return;
    onSaveTemplate({
      id: generateId('tpl'),
      name: newTemplateName.trim(),
      category,
      channel,
      subject: channel === 'email' ? subject.trim() : '',
      body: body.trim(),
      isDefault: false,
    });
    setNewTemplateName('');
    setShowSaveTemplate(false);
  };

  const runBulkDispatch = async (campaign: OutreachCampaign, dryRun: boolean) => {
    const sentSet = new Set(campaign.sentIds);
    const pending = campaign.recipientIds
      .map((id) => db.patients.find((p) => p.id === id))
      .filter((p): p is Patient => Boolean(p) && !sentSet.has(p!.id));

    if (pending.length === 0) {
      onToast('Every recipient in this campaign is already marked Sent.', 'info');
      return;
    }

    setBulkBusy(dryRun ? 'dry_run' : 'live');
    try {
      const res = await fetch('/api/outreach/send-bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ClearView-App',
        },
        body: JSON.stringify({
          requestedByRole: currentUser.role,
          channel: campaign.channel,
          dryRun,
          countryCode: campaign.countryCode || '234',
          whatsappTemplateName: campaign.whatsappTemplateName || '',
          whatsappTemplateLang: campaign.whatsappTemplateLang || 'en_US',
          recipients: pending.map((p) => ({
            patientId: p.id,
            fullName: p.fullName,
            email: p.email,
            phone: p.phone,
            subject: renderMessageTemplate(campaign.subject, p, db.settings),
            body: renderMessageTemplate(campaign.body, p, db.settings),
          })),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        sentCount?: number;
        failedCount?: number;
        dryRunCount?: number;
        results?: { patientId: string; status: 'sent' | 'failed' | 'dry_run'; error?: string }[];
      };

      if (!res.ok) {
        onToast(data.error || 'Bulk dispatch could not complete.', 'error');
        return;
      }

      const results = data.results ?? [];
      if (dryRun) {
        const ready = data.dryRunCount ?? 0;
        const invalid = data.failedCount ?? 0;
        setLastDryRunSummary({
          campaignId: campaign.id,
          ready,
          invalid,
          note:
            invalid > 0
              ? `${ready} valid and ready, ${invalid} skipped due to missing/invalid contact details.`
              : `All ${ready} pending recipient${ready === 1 ? '' : 's'} validated and ready to send.`,
        });
        onToast(`Dry run complete: ${ready} ready, ${invalid} invalid.`, invalid > 0 ? 'info' : 'success');
      } else {
        onApplyBulkDeliveryResults(campaign.id, results);
        const sent = data.sentCount ?? 0;
        const failed = data.failedCount ?? 0;
        onToast(
          failed > 0
            ? `Bulk send finished: ${sent} sent, ${failed} failed. Review errors below.`
            : `Bulk send complete: ${sent} ${campaign.channel === 'email' ? 'email' : 'WhatsApp'} message${sent === 1 ? '' : 's'} sent.`,
          failed > 0 ? 'info' : 'success'
        );
      }
    } catch {
      onToast('Could not reach the Host server bulk dispatch endpoint.', 'error');
    } finally {
      setBulkBusy('idle');
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCampaign) return;
    if (!testRecipient.trim()) return;

    setBulkBusy('test');
    try {
      const sample = activeCampaignRecipients[0] ?? null;
      const res = await fetch('/api/outreach/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ClearView-App',
        },
        body: JSON.stringify({
          requestedByRole: currentUser.role,
          channel: activeCampaign.channel,
          to: testRecipient.trim(),
          countryCode: activeCampaign.countryCode || '234',
          subject: renderMessageTemplate(activeCampaign.subject, sample, db.settings),
          body: renderMessageTemplate(activeCampaign.body, sample, db.settings),
          whatsappTemplateName: activeCampaign.whatsappTemplateName || '',
          whatsappTemplateLang: activeCampaign.whatsappTemplateLang || 'en_US',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
      if (!res.ok) {
        onToast(data.error || 'Test message failed.', 'error');
        return;
      }
      onToast(`Test ${activeCampaign.channel === 'email' ? 'email' : 'WhatsApp'} sent to ${testRecipient.trim()}.`);
      setShowTestRow(false);
    } catch {
      onToast('Could not reach the Host server for test send.', 'error');
    } finally {
      setBulkBusy('idle');
    }
  };

  const bccEmails = selectedRecipients.map((p) => p.email.trim()).filter(Boolean);
  const bccHref = buildBccMailtoHref(
    bccEmails,
    renderMessageTemplate(subject, null, db.settings),
    renderMessageTemplate(body, null, db.settings)
  );

  return (
    <div className="space-y-4">
      {/* Flat 4-cell Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E8EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E3E8EC]">
        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Reachable Patients</div>
          <div className="mt-1 text-[20px] font-semibold text-[#121C24] font-mono tabular-nums">
            {db.patients.length}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87] font-mono tabular-nums">
            {summary.withPhone} phone · {summary.withEmail} email
          </div>
        </div>

        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Bulk Email (SMTP)</div>
          <div
            className={`mt-1 text-[15px] font-semibold ${
              providerStatus?.emailConfigured ? 'text-[#15803D]' : 'text-[#556572]'
            }`}
          >
            {providerStatus?.emailConfigured ? 'Ready on Host' : 'Not Configured'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87] truncate">
            {providerStatus?.emailConfigured
              ? providerStatus.smtpFrom || providerStatus.smtpHostLabel
              : 'Set SMTP_* in server env'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Bulk WhatsApp API</div>
          <div
            className={`mt-1 text-[15px] font-semibold ${
              providerStatus?.whatsappConfigured ? 'text-[#15803D]' : 'text-[#556572]'
            }`}
          >
            {providerStatus?.whatsappConfigured ? 'Ready on Host' : 'Not Configured'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87]">
            {providerStatus?.whatsappConfigured
              ? `Meta Cloud API (${providerStatus.whatsappApiVersion})`
              : 'Set WHATSAPP_* in server env'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-[12px] font-medium text-[#556572]">Messages Sent</div>
          <div className="mt-1 text-[20px] font-semibold text-[#15803D] font-mono tabular-nums">
            {summary.totalSent}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6B7A87] tabular-nums">
            Across {campaigns.length} saved campaign{campaigns.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Sub-view switcher */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
          <button
            type="button"
            onClick={() => setTab('compose')}
            className={`px-3.5 py-1.5 text-[13px] font-medium rounded cursor-pointer whitespace-nowrap ${
              tab === 'compose' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
            }`}
          >
            Compose Campaign
          </button>
          <button
            type="button"
            onClick={() => setTab('campaigns')}
            className={`px-3.5 py-1.5 text-[13px] font-medium rounded cursor-pointer whitespace-nowrap ${
              tab === 'campaigns' ? 'bg-white text-[#121C24] shadow-xs' : 'text-[#556572]'
            }`}
          >
            Saved Campaigns ({campaigns.length})
          </button>
        </div>

        <p className="text-[12px] text-[#6B7A87]">
          Keep single-patient links for quick follow-ups, or use Host-side bulk send.{' '}
          {onOpenMessagingSettings && (
            <button
              type="button"
              onClick={onOpenMessagingSettings}
              className="font-medium text-brand hover:underline cursor-pointer"
            >
              Setup &amp; guides in Settings → Messaging
            </button>
          )}
        </p>
      </div>

      {tab === 'compose' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Composer & Template Picker */}
          <div className="xl:col-span-7 bg-white border border-[#E3E8EC] rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1 p-1 bg-[#EAEFF2] rounded-md">
                <button
                  type="button"
                  onClick={() => handleChannelSwitch('whatsapp')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded cursor-pointer ${
                    channel === 'whatsapp' ? 'bg-white text-[#15803D] shadow-xs' : 'text-[#556572]'
                  }`}
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => handleChannelSwitch('email')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded cursor-pointer ${
                    channel === 'email' ? 'bg-white text-brand shadow-xs' : 'text-[#556572]'
                  }`}
                >
                  <Mail className="w-4 h-4" />
                  Email
                </button>
              </div>

              {channel === 'whatsapp' && (
                <label className="inline-flex items-center gap-2 text-[12px] text-[#556572]">
                  Default Country Code
                  <input
                    type="text"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="234"
                    className="w-16 px-2 py-1 font-mono text-[12px] border border-[#D4DCE2] rounded focus-brand"
                  />
                </label>
              )}
            </div>

            {/* Starter Templates */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#3B4B57]">
                  Quick Templates ({channel === 'whatsapp' ? 'WhatsApp' : 'Email'})
                </span>
                <button
                  type="button"
                  onClick={() => setShowSaveTemplate((v) => !v)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Save current as template
                </button>
              </div>

              {showSaveTemplate && (
                <form
                  onSubmit={handleSaveCustomTemplate}
                  className="flex items-center gap-2 p-2.5 bg-[#F8FAFB] border border-[#DCE3E8] rounded-md"
                >
                  <input
                    type="text"
                    required
                    placeholder="Template name (e.g. Back-to-School Vision Check)"
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 text-[12px] bg-white border border-[#D4DCE2] rounded focus-brand"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-[12px] font-medium text-white bg-brand rounded cursor-pointer"
                  >
                    Save
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {channelTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFB] border border-[#E3E8EC] rounded-md hover:border-[#C5D0D8] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => applyTemplate(tpl)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-[12px] font-medium text-[#121C24] truncate">{tpl.name}</div>
                      <div className="text-[11px] text-[#6B7A87]">
                        {OUTREACH_CATEGORY_LABELS[tpl.category]}
                      </div>
                    </button>
                    {!tpl.isDefault && (
                      <button
                        type="button"
                        onClick={() => onDeleteTemplate(tpl.id)}
                        title="Delete custom template"
                        className="p-1 text-[#8A99A6] hover:text-[#B91C1C] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Campaign details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  Campaign Name
                </label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g. Easter Free Eye Screening 2027"
                  className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  Campaign Type
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as OutreachCategory)}
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
                >
                  {(Object.keys(OUTREACH_CATEGORY_LABELS) as OutreachCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {OUTREACH_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {channel === 'email' ? (
              <div>
                <label className="block text-[12px] font-medium text-[#3B4B57] mb-1">
                  Email Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. Free Eye Screening Event at {clinic_name}"
                  className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-[#F8FAFB] border border-[#E3E8EC] rounded-md">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#3B4B57] mb-1">
                    Meta Approved Template Name (for Bulk Cloud API)
                  </label>
                  <input
                    type="text"
                    value={whatsappTemplateName}
                    onChange={(e) =>
                      setWhatsappTemplateName(
                        e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '')
                      )
                    }
                    placeholder="Optional e.g. holiday_greeting"
                    className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-white border border-[#D4DCE2] rounded focus-brand"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#3B4B57] mb-1">
                    Language Code
                  </label>
                  <input
                    type="text"
                    value={whatsappTemplateLang}
                    onChange={(e) => setWhatsappTemplateLang(e.target.value)}
                    placeholder="en_US"
                    className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-white border border-[#D4DCE2] rounded focus-brand"
                  />
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                <label className="text-[12px] font-medium text-[#3B4B57]">Message Body</label>
                <span className="text-[11px] font-mono tabular-nums text-[#6B7A87]">
                  {body.length} chars
                </span>
              </div>
              <textarea
                rows={6}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write your holiday greeting, event invite, or promotion..."
                className="w-full px-3 py-2 text-[13px] border border-[#D4DCE2] rounded-md focus-brand resize-y"
              />
              <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-[#6B7A87] mr-1">Insert:</span>
                {OUTREACH_VARIABLES.map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    onClick={() =>
                      setBody((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${v.token}`)
                    }
                    className="px-2 py-0.5 text-[11px] font-mono bg-[#F1F5F9] border border-[#DCE3E8] text-[#3B4B57] rounded hover:bg-[#E2E8F0] cursor-pointer"
                  >
                    {v.token}
                  </button>
                ))}
              </div>
            </div>

            {/* Live personalized preview */}
            <div className="bg-[#F8FAFB] border border-[#E3E8EC] rounded-md p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#3B4B57]">
                  Live Preview {samplePatient ? `· ${samplePatient.fullName}` : '· Sample'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      channel === 'email'
                        ? `Subject: ${previewSubject}\n\n${previewBody}`
                        : previewBody,
                      'preview message'
                    )
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Copy preview
                </button>
              </div>
              {channel === 'email' && (
                <div className="text-[12px] text-[#121C24] font-medium border-b border-[#E3E8EC] pb-1.5">
                  Subject: {previewSubject || '—'}
                </div>
              )}
              <div className="text-[13px] text-[#374151] whitespace-pre-wrap leading-relaxed">
                {previewBody || 'Start typing above to preview your message.'}
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() =>
                    handleExportAudienceCsv(selectedRecipients, {
                      name: campaignName,
                      channel,
                      subject,
                      body,
                      countryCode,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV ({selectedRecipients.length})
                </button>

                {channel === 'email' && bccEmails.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(bccEmails.join(', '), `${bccEmails.length} email addresses`)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy BCC
                    </button>
                    <a
                      href={bccHref}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-brand hover:bg-[#F6F8F9]"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Open Bulk BCC Email
                    </a>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handleCreateCampaign}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white bg-brand rounded-md cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Save &amp; Open Send Queue
              </button>
            </div>
          </div>

          {/* Right: Targeted Audience Selector */}
          <div className="xl:col-span-5 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[#E3E8EC] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#121C24] inline-flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-brand" />
                  Target Audience
                </h2>
                <span className="text-[12px] font-mono tabular-nums text-[#556572]">
                  {selectedRecipients.length} / {matchingAudience.length} selected
                </span>
              </div>

              <select
                value={segment}
                onChange={(e) => {
                  setSegment(e.target.value as AudienceSegment);
                  setExcludedIds(new Set());
                }}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#D4DCE2] rounded-md focus-brand"
              >
                {SEGMENT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8A99A6] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Filter patients..."
                    value={patientSearch}
                    onChange={(e) => setPatientSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 text-[13px] bg-[#F6F8F9] border border-[#DCE3E8] rounded-md focus-brand"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="text-[12px] font-medium text-brand hover:underline cursor-pointer whitespace-nowrap"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="text-[12px] font-medium text-[#556572] hover:underline cursor-pointer whitespace-nowrap"
                >
                  None
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#EEF2F5] max-h-[540px] overflow-y-auto">
              {matchingAudience.length === 0 ? (
                <div className="py-12 px-4 text-center text-[13px] text-[#6B7A87]">
                  No patients match this segment with a valid{' '}
                  {channel === 'whatsapp' ? 'phone number' : 'email address'}.
                </div>
              ) : (
                matchingAudience.map((p) => {
                  const checked = !excludedIds.has(p.id);
                  const lastVisit = patientMeta.lastVisitByPatient.get(p.id);
                  const renderedMsg = renderMessageTemplate(body, p, db.settings);
                  const renderedSub = renderMessageTemplate(subject, p, db.settings);
                  const href =
                    channel === 'whatsapp'
                      ? buildWhatsAppHref(p.phone, renderedMsg, countryCode)
                      : buildMailtoHref(p.email, renderedSub, renderedMsg);

                  return (
                    <div
                      key={p.id}
                      className={`px-4 py-3 flex items-center justify-between gap-3 ${
                        checked ? 'bg-white' : 'bg-[#FAFBFB] opacity-70'
                      }`}
                    >
                      <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePatientSelection(p.id)}
                          className="mt-1 w-4 h-4 accent-[#0D6E6E]"
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[#121C24] truncate">
                            {p.fullName}
                          </div>
                          <div className="text-[11px] text-[#6B7A87] font-mono truncate">
                            {p.patientCode} · {channel === 'whatsapp' ? p.phone : p.email}
                          </div>
                          <div className="text-[11px] text-[#8A99A6]">
                            Last visit: {lastVisit ? formatShortDate(lastVisit) : 'No visits yet'}
                          </div>
                        </div>
                      </label>

                      <a
                        href={href}
                        target={channel === 'whatsapp' ? '_blank' : undefined}
                        rel={channel === 'whatsapp' ? 'noopener noreferrer' : undefined}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#D4DCE2] rounded hover:bg-[#F6F8F9] shrink-0 whitespace-nowrap ${
                          channel === 'whatsapp' ? 'text-[#15803D]' : 'text-brand'
                        }`}
                      >
                        <Send className="w-3 h-3" />
                        {channel === 'whatsapp' ? 'Send' : 'Email'}
                      </a>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Saved Campaigns & Recipient Send Queue */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Campaign list */}
          <div className="xl:col-span-4 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E3E8EC] flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[#121C24]">Campaigns</h2>
              <button
                type="button"
                onClick={() => setTab('compose')}
                className="text-[12px] font-medium text-brand hover:underline cursor-pointer"
              >
                + New
              </button>
            </div>
            <div className="divide-y divide-[#EEF2F5]">
              {campaigns.length === 0 ? (
                <div className="py-10 px-4 text-center text-[13px] text-[#6B7A87]">
                  No campaigns saved yet. Compose a message to build a send queue.
                </div>
              ) : (
                campaigns.map((c) => {
                  const selected = c.id === activeCampaign?.id;
                  const total = c.recipientIds.length;
                  const sent = c.sentIds.length;
                  const failed = (c.failedIds ?? []).length;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setActiveCampaignId(c.id);
                        setShowTestRow(false);
                      }}
                      className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selected ? 'bg-brand-soft' : 'hover:bg-[#FAFBFB]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[#121C24] truncate">{c.name}</div>
                        <div className="text-[11px] text-[#6B7A87] mt-0.5">
                          {c.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} · {OUTREACH_CATEGORY_LABELS[c.category]} ·{' '}
                          <span className="font-mono tabular-nums">
                            {sent}/{total} sent
                            {failed > 0 ? ` · ${failed} failed` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8A99A6] mt-0.5">
                          {formatShortDate(c.createdAt)} · {c.createdBy}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#8A99A6] shrink-0" />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active campaign send queue */}
          <div className="xl:col-span-8 bg-white border border-[#E3E8EC] rounded-lg overflow-hidden">
            {!activeCampaign ? (
              <div className="py-16 px-6 text-center text-[13px] text-[#6B7A87]">
                Select a campaign on the left to review and send messages.
              </div>
            ) : (
              (() => {
                const sentSet = new Set(activeCampaign.sentIds);
                const failedSet = new Set(activeCampaign.failedIds ?? []);
                const errorsMap = activeCampaign.deliveryErrors ?? {};
                const pct =
                  activeCampaignRecipients.length > 0
                    ? Math.round((activeCampaign.sentIds.length / activeCampaignRecipients.length) * 100)
                    : 0;
                const dryRunInfo =
                  lastDryRunSummary?.campaignId === activeCampaign.id ? lastDryRunSummary : null;

                return (
                  <>
                    <div className="p-5 border-b border-[#E3E8EC] space-y-3.5">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0">
                          <h3 className="text-[16px] font-semibold text-[#121C24]">
                            {activeCampaign.name}
                          </h3>
                          <p className="text-[12px] text-[#556572]">
                            {activeCampaign.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} ·{' '}
                            {OUTREACH_CATEGORY_LABELS[activeCampaign.category]} ·{' '}
                            {activeCampaign.audienceLabel}
                            {activeCampaign.whatsappTemplateName
                              ? ` · Template: ${activeCampaign.whatsappTemplateName}`
                              : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setChannel(activeCampaign.channel);
                              setCategory(activeCampaign.category);
                              setCampaignName(`${activeCampaign.name} (Copy)`);
                              setSubject(activeCampaign.subject);
                              setBody(activeCampaign.body);
                              setCountryCode(activeCampaign.countryCode || '234');
                              setWhatsappTemplateName(activeCampaign.whatsappTemplateName || '');
                              setWhatsappTemplateLang(activeCampaign.whatsappTemplateLang || 'en_US');
                              setTab('compose');
                              onToast('Loaded campaign into composer.', 'info');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleExportAudienceCsv(activeCampaignRecipients, {
                                name: activeCampaign.name,
                                channel: activeCampaign.channel,
                                subject: activeCampaign.subject,
                                body: activeCampaign.body,
                                countryCode: activeCampaign.countryCode || '234',
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md hover:bg-[#F6F8F9] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            CSV
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(activeCampaign)}
                            aria-label="Delete campaign"
                            className="p-1.5 text-[#8A99A6] hover:text-[#B91C1C] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Bulk Send Bar (Host Server SMTP / WhatsApp Cloud API) */}
                      <div className="flex items-center justify-between gap-3 flex-wrap p-3 bg-[#F8FAFB] border border-[#E3E8EC] rounded-md">
                        <div className="text-[12px] text-[#3B4B57] min-w-[200px]">
                          <div className="font-medium text-[#121C24]">
                            Bulk Dispatch ({activePendingRecipients.length} pending)
                          </div>
                          <div className="text-[11px] text-[#6B7A87]">
                            {activeChannelConfigured
                              ? `Host ${activeCampaign.channel === 'email' ? 'SMTP' : 'WhatsApp Cloud API'} is ready for 1-click bulk send.`
                              : `Set ${activeCampaign.channel === 'email' ? 'SMTP_*' : 'WHATSAPP_*'} on the Host server to enable live bulk send, or use single-patient buttons below.`}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            disabled={bulkBusy !== 'idle'}
                            onClick={() => setShowTestRow((v) => !v)}
                            className="px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] disabled:opacity-50 cursor-pointer"
                          >
                            Test Send
                          </button>
                          <button
                            type="button"
                            disabled={bulkBusy !== 'idle' || activePendingRecipients.length === 0}
                            onClick={() => void runBulkDispatch(activeCampaign, true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#121C24] hover:bg-[#F6F8F9] disabled:opacity-50 cursor-pointer"
                          >
                            {bulkBusy === 'dry_run' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FlaskConical className="w-3.5 h-3.5" />
                            )}
                            Dry Run
                          </button>
                          <button
                            type="button"
                            disabled={
                              bulkBusy !== 'idle' ||
                              activePendingRecipients.length === 0 ||
                              !activeChannelConfigured
                            }
                            onClick={() => setConfirmLiveBulk(true)}
                            title={
                              activeChannelConfigured
                                ? 'Send to all pending recipients via Host server'
                                : 'Configure server environment variables on the Host PC first'
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold text-white rounded-md disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed ${
                              activeCampaign.channel === 'whatsapp' ? 'bg-[#15803D]' : 'bg-brand'
                            }`}
                          >
                            {bulkBusy === 'live' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                            Send All Pending ({activePendingRecipients.length})
                          </button>
                        </div>
                      </div>

                      {showTestRow && (
                        <form
                          onSubmit={(e) => void handleSendTest(e)}
                          className="flex items-center gap-2 p-2.5 bg-white border border-[#DCE3E8] rounded-md flex-wrap"
                        >
                          <input
                            type={activeCampaign.channel === 'email' ? 'email' : 'tel'}
                            required
                            value={testRecipient}
                            onChange={(e) => setTestRecipient(e.target.value)}
                            placeholder={
                              activeCampaign.channel === 'email'
                                ? 'Enter your test email address...'
                                : 'Enter your test WhatsApp number...'
                            }
                            className="flex-1 min-w-[200px] px-3 py-1.5 text-[12px] border border-[#D4DCE2] rounded focus-brand"
                          />
                          <button
                            type="submit"
                            disabled={bulkBusy !== 'idle' || !activeChannelConfigured}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-white bg-brand rounded disabled:opacity-45 cursor-pointer"
                          >
                            {bulkBusy === 'test' && <Loader2 className="w-3 h-3 animate-spin" />}
                            Send Test
                          </button>
                        </form>
                      )}

                      {dryRunInfo && (
                        <div className="px-3 py-2 text-[12px] bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E40AF] rounded-md">
                          Dry run result: {dryRunInfo.note}
                        </div>
                      )}

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="text-[#556572]">
                            Delivery progress{' '}
                            <span className="text-[11px] text-[#8A99A6]">
                              · Reset Status clears the local checklist only (cannot unsend delivered messages)
                            </span>
                          </span>
                          <span className="font-mono tabular-nums font-medium text-[#121C24]">
                            {activeCampaign.sentIds.length} / {activeCampaignRecipients.length} sent ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#EAEFF2] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-brand transition-all duration-200"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-[#EEF2F5] max-h-[520px] overflow-y-auto">
                      {activeCampaignRecipients.map((p) => {
                        const isSent = sentSet.has(p.id);
                        const isFailed = !isSent && failedSet.has(p.id);
                        const errMsg = errorsMap[p.id];
                        const renderedBody = renderMessageTemplate(activeCampaign.body, p, db.settings);
                        const renderedSubject = renderMessageTemplate(activeCampaign.subject, p, db.settings);
                        const href =
                          activeCampaign.channel === 'whatsapp'
                            ? buildWhatsAppHref(p.phone, renderedBody, activeCampaign.countryCode)
                            : buildMailtoHref(p.email, renderedSubject, renderedBody);

                        return (
                          <div
                            key={p.id}
                            className={`px-5 py-3.5 flex items-center justify-between gap-4 flex-wrap ${
                              isSent ? 'bg-[#F8FAFB]' : isFailed ? 'bg-[#FEF2F2]/40' : 'bg-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-medium text-[#121C24] truncate">
                                  {p.fullName}
                                </span>
                                {isSent && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D]">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Sent
                                  </span>
                                )}
                                {isFailed && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B91C1C]">
                                    <AlertCircle className="w-3.5 h-3.5" />
                                    Failed
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-[#6B7A87] truncate">
                                {p.patientCode} · {activeCampaign.channel === 'whatsapp' ? p.phone : p.email}
                              </div>
                              {isFailed && errMsg && (
                                <div className="text-[11px] text-[#B91C1C] mt-0.5">{errMsg}</div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => copyText(renderedBody, `message for ${p.fullName}`)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#3B4B57] hover:bg-[#F6F8F9] cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                                Copy
                              </button>
                              <button
                                type="button"
                                title={
                                  isSent
                                    ? 'Resets local tracking checklist only — does not recall a delivered email or WhatsApp message'
                                    : 'Manually mark this recipient as sent'
                                }
                                onClick={() =>
                                  onToggleRecipientSent(activeCampaign.id, p.id, !isSent)
                                }
                                className="px-2.5 py-1.5 text-[12px] font-medium bg-white border border-[#D4DCE2] rounded-md text-[#3B4B57] hover:bg-[#F6F8F9] cursor-pointer"
                              >
                                {isSent ? 'Reset Status' : 'Mark Sent'}
                              </button>
                              <a
                                href={href}
                                target={activeCampaign.channel === 'whatsapp' ? '_blank' : undefined}
                                rel={activeCampaign.channel === 'whatsapp' ? 'noopener noreferrer' : undefined}
                                onClick={() => {
                                  if (!isSent) {
                                    onToggleRecipientSent(activeCampaign.id, p.id, true);
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-white rounded-md ${
                                  activeCampaign.channel === 'whatsapp' ? 'bg-[#15803D]' : 'bg-brand'
                                }`}
                              >
                                {activeCampaign.channel === 'whatsapp' ? (
                                  <MessageCircle className="w-3.5 h-3.5" />
                                ) : (
                                  <Mail className="w-3.5 h-3.5" />
                                )}
                                {activeCampaign.channel === 'whatsapp' ? 'Send WA' : 'Send Email'}
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })()
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmLiveBulk && Boolean(activeCampaign)}
        title={`Send ${activePendingRecipients.length} ${activeCampaign?.channel === 'email' ? 'Emails' : 'WhatsApp Messages'} Now?`}
        description={`This will immediately dispatch personalized messages to ${activePendingRecipients.length} pending patient${activePendingRecipients.length === 1 ? '' : 's'} via your Host server's configured ${activeCampaign?.channel === 'email' ? 'SMTP provider' : 'WhatsApp Business Cloud API'}. Delivered messages cannot be recalled once sent.`}
        confirmLabel="Send Bulk Now"
        onCancel={() => setConfirmLiveBulk(false)}
        onConfirm={() => {
          setConfirmLiveBulk(false);
          if (activeCampaign) {
            void runBulkDispatch(activeCampaign, false);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Campaign"
        description={`Delete "${deleteTarget?.name ?? ''}" and its delivery history? Patient records are not affected.`}
        confirmLabel="Delete Campaign"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteCampaign(deleteTarget.id);
            if (activeCampaignId === deleteTarget.id) setActiveCampaignId(null);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
