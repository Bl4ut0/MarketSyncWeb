import {
  NullEmailAdapter,
  WebhookEmailAdapter,
  type EmailAdapter,
  type EmailMessage,
  type EmailSendResult,
} from './email.js';

export const DEFAULT_PUBLIC_BASE_URL = 'https://mstest.bl4ut0.dev';
export const BREVO_SMTP_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

export type EmailProviderKind = 'none' | 'brevo' | 'webhook' | 'smtp';

export interface EmailEnvConfig {
  EMAIL_PROVIDER?: string;
  EMAIL_FROM_ADDRESS?: string;
  EMAIL_FROM_NAME?: string;
  EMAIL_PUBLIC_BASE_URL?: string;
  BREVO_API_KEY?: string;
  EMAIL_WEBHOOK_URL?: string;
  EMAIL_WEBHOOK_TOKEN?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_SECURE?: string;
}

export interface BrevoEmailAdapterOptions {
  apiKey: string;
  fromAddress: string;
  fromName?: string;
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface CreateEmailAdapterOptions {
  createSmtpAdapter?: (
    env: Record<string, string | undefined>,
  ) => EmailAdapter | null;
  fetchImpl?: typeof fetch;
}

const VALID_PROVIDERS = new Set<EmailProviderKind>([
  'none',
  'brevo',
  'webhook',
  'smtp',
]);

function normalizeEnvRecord(
  env?: Record<string, unknown>,
): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {};
  if (!env) return normalized;

  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') {
      normalized[key] = value;
    }
  }
  return normalized;
}

function readTrimmed(
  env: Record<string, string | undefined>,
  key: string,
): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolves the public website base URL for email deep links, stripping trailing slashes
 * and falling back to the canonical default host when unset or invalid.
 */
export function resolvePublicBaseUrl(env?: Record<string, unknown>): string {
  const raw = env?.EMAIL_PUBLIC_BASE_URL;
  if (typeof raw !== 'string') return DEFAULT_PUBLIC_BASE_URL;

  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_PUBLIC_BASE_URL;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Reject malformed URLs and fall back safely.
  }

  return DEFAULT_PUBLIC_BASE_URL;
}

/**
 * Cloudflare Workers-compatible Brevo transactional email adapter using HTTP fetch.
 */
export class BrevoEmailAdapter implements EmailAdapter {
  readonly name = 'brevo';
  readonly configured: boolean;
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly endpointUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BrevoEmailAdapterOptions) {
    this.apiKey = options.apiKey.trim();
    this.fromAddress = options.fromAddress.trim();
    this.fromName = options.fromName?.trim() || 'MarketSync Alerts';
    this.endpointUrl = options.endpointUrl?.trim() || BREVO_SMTP_EMAIL_ENDPOINT;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.configured = Boolean(this.apiKey && this.fromAddress);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.configured) {
      return {
        ok: false,
        error: 'Brevo email delivery is not configured.',
      };
    }

    const recipient = message.to.trim();
    if (!recipient) {
      return {
        ok: false,
        error: 'Recipient email address is required.',
      };
    }

    const senderEmail = message.from?.trim() || this.fromAddress;
    const payload: Record<string, unknown> = {
      sender: {
        email: senderEmail,
        name: this.fromName,
      },
      to: [{ email: recipient }],
      subject: message.subject,
    };

    if (message.html) {
      payload.htmlContent = message.html;
    }
    if (message.text) {
      payload.textContent = message.text;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'api-key': this.apiKey,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : 'Brevo email request failed.',
      };
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Brevo email delivery failed (${res.status}): ${body}`,
      };
    }

    try {
      const data = (await res.json()) as { messageId?: string; id?: string };
      return { ok: true, id: data.messageId ?? data.id };
    } catch {
      return { ok: true };
    }
  }
}

function inferProviderKind(
  normalizedEnv: Record<string, string | undefined>,
): EmailProviderKind {
  const rawProvider = readTrimmed(normalizedEnv, 'EMAIL_PROVIDER')?.toLowerCase();
  if (rawProvider) {
    return VALID_PROVIDERS.has(rawProvider as EmailProviderKind)
      ? (rawProvider as EmailProviderKind)
      : 'none';
  }

  if (readTrimmed(normalizedEnv, 'EMAIL_WEBHOOK_URL')) {
    return 'webhook';
  }
  if (
    readTrimmed(normalizedEnv, 'BREVO_API_KEY') &&
    readTrimmed(normalizedEnv, 'EMAIL_FROM_ADDRESS')
  ) {
    return 'brevo';
  }
  return 'none';
}

/**
 * Instantiates a runtime-appropriate EmailAdapter from environment variables without
 * directly importing Node-only modules, keeping Worker bundles clean.
 */
export function createEmailAdapterFromEnv(
  env?: Record<string, unknown>,
  options?: CreateEmailAdapterOptions,
): EmailAdapter {
  const normalizedEnv = normalizeEnvRecord(env);
  const provider = inferProviderKind(normalizedEnv);
  const fromAddress = readTrimmed(normalizedEnv, 'EMAIL_FROM_ADDRESS');
  const fromName = readTrimmed(normalizedEnv, 'EMAIL_FROM_NAME');

  switch (provider) {
    case 'brevo': {
      const apiKey = readTrimmed(normalizedEnv, 'BREVO_API_KEY');
      if (!apiKey || !fromAddress) {
        return new NullEmailAdapter();
      }
      return new BrevoEmailAdapter({
        apiKey,
        fromAddress,
        fromName,
        fetchImpl: options?.fetchImpl,
      });
    }
    case 'webhook': {
      const webhookUrl = readTrimmed(normalizedEnv, 'EMAIL_WEBHOOK_URL');
      if (!webhookUrl) {
        return new NullEmailAdapter();
      }
      return new WebhookEmailAdapter({
        webhookUrl,
        from: fromAddress,
        authToken: readTrimmed(normalizedEnv, 'EMAIL_WEBHOOK_TOKEN'),
        fetchImpl: options?.fetchImpl,
      });
    }
    case 'smtp': {
      if (options?.createSmtpAdapter) {
        return options.createSmtpAdapter(normalizedEnv) ?? new NullEmailAdapter();
      }
      return {
        name: 'smtp',
        configured: false,
        async send(): Promise<EmailSendResult> {
          return {
            ok: false,
            error:
              'SMTP requires Node runtime; use EMAIL_PROVIDER=brevo or webhook on Cloudflare Workers.',
          };
        },
      };
    }
    case 'none':
    default:
      return new NullEmailAdapter();
  }
}
