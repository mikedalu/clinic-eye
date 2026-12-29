import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_RECIPIENTS_PER_BATCH = 100;
const EMAIL_RE = /^[^\s@<>()[\],;:]+@[^\s@<>()[\],;:]+\.[^\s@<>()[\],;:]{2,}$/;
const WA_DIGITS_RE = /^\d{8,15}$/;
const WA_TEMPLATE_NAME_RE = /^[a-z0-9_]{1,100}$/;
const WA_LANG_RE = /^[a-z]{2}(?:_[A-Z]{2})?$/;
const WA_API_VERSION_RE = /^v\d{1,2}\.\d{1,2}$/;

interface BulkRecipientInput {
  patientId: string;
  fullName: string;
  email?: string;
  phone?: string;
  subject?: string;
  body: string;
  templateParams?: string[];
}

interface RecipientDeliveryResult {
  patientId: string;
  status: 'sent' | 'failed' | 'dry_run';
  providerMessageId?: string;
  error?: string;
}

function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const port = Number(process.env.SMTP_PORT || '587');
  const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  const from = (process.env.SMTP_FROM || user || '').trim();
  const configured = Boolean(host && Number.isFinite(port) && port > 0 && user && pass && from);
  return { configured, host, port, secure, user, pass, from };
}

function getWhatsAppConfig() {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const rawVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const apiVersion = WA_API_VERSION_RE.test(rawVersion) ? rawVersion : 'v21.0';
  const configured = Boolean(accessToken && /^\d{5,30}$/.test(phoneNumberId));
  return { configured, accessToken, phoneNumberId, apiVersion };
}

function sanitizeHeaderLine(value: string, maxLen: number): string {
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function normalizePhoneDigits(phone: string, defaultCountryCode: string): string {
  const raw = (phone || '').trim();
  if (!raw) return '';
  const hasPlus = raw.startsWith('+');
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const cc = (defaultCountryCode || '').replace(/\D/g, '');
  if (!hasPlus && cc) {
    if (digits.startsWith('0')) {
      digits = cc + digits.slice(1);
    } else if (digits.length === 10 && (cc === '234' || cc === '1')) {
      digits = cc + digits;
    }
  }
  return digits;
}

function requireOutreachMutationHeader(req: Request, res: Response): boolean {
  const customHeader = req.get('x-requested-with');
  if (customHeader !== 'ClearView-App') {
    res.status(403).json({ error: 'Forbidden request source.' });
    return false;
  }
  const role = typeof req.body?.requestedByRole === 'string' ? req.body.requestedByRole : '';
  if (role !== 'admin' && role !== 'front_desk') {
    res.status(403).json({ error: 'Only Admin or Front Desk & Cashier staff can dispatch campaigns.' });
    return false;
  }
  return true;
}

async function sendWhatsAppMessage(params: {
  toDigits: string;
  bodyText: string;
  templateName?: string;
  templateLang?: string;
  templateParams?: string[];
  config: ReturnType<typeof getWhatsAppConfig>;
}): Promise<{ id?: string; error?: string }> {
  const { toDigits, bodyText, templateName, templateLang, templateParams, config } = params;
  // Strictly pinned to Meta's official Graph API origin to prevent SSRF
  const endpoint = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;

  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLang || 'en_US' },
          ...(templateParams && templateParams.length > 0
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: templateParams.slice(0, 10).map((t) => ({
                      type: 'text',
                      text: sanitizeHeaderLine(String(t ?? ''), 1024),
                    })),
                  },
                ],
              }
            : {}),
        },
      }
    : {
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'text',
        text: {
          preview_url: false,
          body: bodyText.slice(0, 4096),
        },
      };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };

    if (!response.ok) {
      const code = data?.error?.code ? ` (#${data.error.code})` : '';
      const rawMsg = data?.error?.message || `WhatsApp API returned HTTP ${response.status}`;
      return { error: `${rawMsg.slice(0, 160)}${code}` };
    }
    return { id: data?.messages?.[0]?.id };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return { error: isAbort ? 'WhatsApp request timed out.' : 'Network error reaching WhatsApp API.' };
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Public non-secret provider readiness status (never returns keys, passwords, or tokens)
  app.get('/api/outreach/status', (_req: Request, res: Response) => {
    const smtp = getSmtpConfig();
    const wa = getWhatsAppConfig();
    res.json({
      emailConfigured: smtp.configured,
      smtpHostLabel: smtp.configured ? smtp.host : null,
      smtpFrom: smtp.configured ? smtp.from : null,
      whatsappConfigured: wa.configured,
      whatsappApiVersion: wa.configured ? wa.apiVersion : null,
      maxBatchSize: MAX_RECIPIENTS_PER_BATCH,
    });
  });

  // Safe single test dispatch (verifies server-side SMTP or WhatsApp Cloud API config)
  app.post('/api/outreach/test', async (req: Request, res: Response) => {
    if (!requireOutreachMutationHeader(req, res)) return;

    const channel = req.body?.channel;
    const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
    const subject = sanitizeHeaderLine(
      typeof req.body?.subject === 'string' ? req.body.subject : 'ClearView Outreach Test',
      200
    );
    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4096) : '';
    const countryCode = typeof req.body?.countryCode === 'string' ? req.body.countryCode : '234';
    const templateName =
      typeof req.body?.whatsappTemplateName === 'string'
        ? req.body.whatsappTemplateName.trim()
        : '';
    const templateLang =
      typeof req.body?.whatsappTemplateLang === 'string' && WA_LANG_RE.test(req.body.whatsappTemplateLang.trim())
        ? req.body.whatsappTemplateLang.trim()
        : 'en_US';

    if (channel !== 'email' && channel !== 'whatsapp') {
      res.status(400).json({ error: 'Invalid channel.' });
      return;
    }
    if (!body && !templateName) {
      res.status(400).json({ error: 'Message body is required.' });
      return;
    }

    if (channel === 'email') {
      const smtp = getSmtpConfig();
      if (!smtp.configured) {
        res.status(400).json({
          error: 'Email SMTP is not configured on the Host server. Set SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM.',
        });
        return;
      }
      if (!EMAIL_RE.test(to)) {
        res.status(400).json({ error: 'Enter a valid test email address.' });
        return;
      }
      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: { user: smtp.user, pass: smtp.pass },
          connectionTimeout: 12_000,
          socketTimeout: 15_000,
        });
        const info = await transporter.sendMail({
          from: smtp.from,
          to,
          subject: `[TEST] ${subject}`,
          text: body,
        });
        res.json({ ok: true, providerMessageId: info.messageId });
      } catch {
        res.status(502).json({
          error: 'SMTP test failed. Verify host, port, credentials, and app password on the server.',
        });
      }
      return;
    }

    const wa = getWhatsAppConfig();
    if (!wa.configured) {
      res.status(400).json({
        error: 'WhatsApp Cloud API is not configured on the Host server. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.',
      });
      return;
    }
    if (templateName && !WA_TEMPLATE_NAME_RE.test(templateName)) {
      res.status(400).json({ error: 'WhatsApp template name may only contain lowercase letters, numbers, and underscores.' });
      return;
    }
    const digits = normalizePhoneDigits(to, countryCode);
    if (!WA_DIGITS_RE.test(digits)) {
      res.status(400).json({ error: 'Enter a valid test WhatsApp phone number (8–15 digits).' });
      return;
    }

    const result = await sendWhatsAppMessage({
      toDigits: digits,
      bodyText: body,
      templateName: templateName || undefined,
      templateLang,
      config: wa,
    });

    if (result.error) {
      res.status(502).json({ error: result.error });
      return;
    }
    res.json({ ok: true, providerMessageId: result.id });
  });

  // Bulk campaign dispatcher (supports dry-run validation & real per-recipient results)
  app.post('/api/outreach/send-bulk', async (req: Request, res: Response) => {
    if (!requireOutreachMutationHeader(req, res)) return;

    const channel = req.body?.channel;
    const dryRun = Boolean(req.body?.dryRun);
    const countryCode = typeof req.body?.countryCode === 'string' ? req.body.countryCode : '234';
    const templateName =
      typeof req.body?.whatsappTemplateName === 'string'
        ? req.body.whatsappTemplateName.trim()
        : '';
    const templateLang =
      typeof req.body?.whatsappTemplateLang === 'string' && WA_LANG_RE.test(req.body.whatsappTemplateLang.trim())
        ? req.body.whatsappTemplateLang.trim()
        : 'en_US';
    const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : null;

    if (channel !== 'email' && channel !== 'whatsapp') {
      res.status(400).json({ error: 'Invalid channel.' });
      return;
    }
    if (!rawRecipients || rawRecipients.length === 0) {
      res.status(400).json({ error: 'Provide at least one recipient.' });
      return;
    }
    if (rawRecipients.length > MAX_RECIPIENTS_PER_BATCH) {
      res.status(400).json({
        error: `Batch limit exceeded. Send up to ${MAX_RECIPIENTS_PER_BATCH} recipients per batch.`,
      });
      return;
    }
    if (channel === 'whatsapp' && templateName && !WA_TEMPLATE_NAME_RE.test(templateName)) {
      res.status(400).json({
        error: 'Invalid WhatsApp template name. Use lowercase letters, numbers, and underscores only.',
      });
      return;
    }

    const recipients: BulkRecipientInput[] = rawRecipients.map((r: unknown) => {
      const obj = typeof r === 'object' && r !== null ? (r as Record<string, unknown>) : {};
      return {
        patientId: typeof obj.patientId === 'string' ? obj.patientId.slice(0, 80) : '',
        fullName: typeof obj.fullName === 'string' ? sanitizeHeaderLine(obj.fullName, 120) : 'Patient',
        email: typeof obj.email === 'string' ? obj.email.trim() : undefined,
        phone: typeof obj.phone === 'string' ? obj.phone.trim() : undefined,
        subject: typeof obj.subject === 'string' ? sanitizeHeaderLine(obj.subject, 200) : '',
        body: typeof obj.body === 'string' ? obj.body.trim().slice(0, 4096) : '',
        templateParams: Array.isArray(obj.templateParams)
          ? obj.templateParams.map((p) => String(p ?? '').slice(0, 1024))
          : undefined,
      };
    });

    const smtp = getSmtpConfig();
    const wa = getWhatsAppConfig();

    if (!dryRun && channel === 'email' && !smtp.configured) {
      res.status(400).json({
        error: 'Email SMTP is not configured on the Host server. Add SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM to send live bulk emails, or run a Dry Run.',
      });
      return;
    }
    if (!dryRun && channel === 'whatsapp' && !wa.configured) {
      res.status(400).json({
        error: 'WhatsApp Cloud API is not configured on the Host server. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to send live bulk WhatsApp messages, or run a Dry Run.',
      });
      return;
    }

    const results: RecipientDeliveryResult[] = [];

    if (channel === 'email') {
      const transporter = dryRun
        ? null
        : nodemailer.createTransport({
            host: smtp.host,
            port: smtp.port,
            secure: smtp.secure,
            auth: { user: smtp.user, pass: smtp.pass },
            connectionTimeout: 12_000,
            socketTimeout: 15_000,
          });

      for (const r of recipients) {
        if (!r.patientId || !r.email || !EMAIL_RE.test(r.email)) {
          results.push({ patientId: r.patientId, status: 'failed', error: 'Invalid or missing email address.' });
          continue;
        }
        if (!r.subject) {
          results.push({ patientId: r.patientId, status: 'failed', error: 'Missing email subject.' });
          continue;
        }
        if (!r.body) {
          results.push({ patientId: r.patientId, status: 'failed', error: 'Missing message body.' });
          continue;
        }
        if (dryRun) {
          results.push({ patientId: r.patientId, status: 'dry_run' });
          continue;
        }
        try {
          const info = await transporter!.sendMail({
            from: smtp.from,
            to: r.email,
            subject: r.subject,
            text: r.body,
          });
          results.push({ patientId: r.patientId, status: 'sent', providerMessageId: info.messageId });
        } catch {
          results.push({ patientId: r.patientId, status: 'failed', error: 'SMTP rejected message.' });
        }
      }
    } else {
      for (const r of recipients) {
        const digits = normalizePhoneDigits(r.phone || '', countryCode);
        if (!r.patientId || !WA_DIGITS_RE.test(digits)) {
          results.push({ patientId: r.patientId, status: 'failed', error: 'Invalid or missing WhatsApp number.' });
          continue;
        }
        if (!templateName && !r.body) {
          results.push({ patientId: r.patientId, status: 'failed', error: 'Missing message body.' });
          continue;
        }
        if (dryRun) {
          results.push({ patientId: r.patientId, status: 'dry_run' });
          continue;
        }
        const out = await sendWhatsAppMessage({
          toDigits: digits,
          bodyText: r.body,
          templateName: templateName || undefined,
          templateLang,
          templateParams: r.templateParams,
          config: wa,
        });
        if (out.error) {
          results.push({ patientId: r.patientId, status: 'failed', error: out.error });
        } else {
          results.push({ patientId: r.patientId, status: 'sent', providerMessageId: out.id });
        }
      }
    }

    const sentCount = results.filter((x) => x.status === 'sent').length;
    const failedCount = results.filter((x) => x.status === 'failed').length;
    const dryRunCount = results.filter((x) => x.status === 'dry_run').length;

    res.json({
      dryRun,
      channel,
      sentCount,
      failedCount,
      dryRunCount,
      results,
    });
  });

  // Mount Vite in dev or serve built SPA in production
  const isProduction = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(__dirname, 'dist'));
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClearView Eye Clinic server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ClearView server:', err);
  process.exit(1);
});
