// Central env access. Every key is optional at boot; callers check the
// `*Configured()` helpers and degrade instead of throwing at import time.

function read(key: string): string | undefined {
  const value = process.env[key];
  return value && value.trim() ? value.trim() : undefined;
}

function readInt(key: string, fallback: number): number {
  const raw = read(key);
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  get linqApiKey() {
    return read("LINQ_API_KEY");
  },
  get linqWebhookSecret() {
    return read("LINQ_WEBHOOK_SECRET");
  },
  /** The line's number in E.164, or undefined while it is still the placeholder. */
  get linqFromNumber() {
    const value = read("LINQ_FROM_NUMBER");
    return value && /^\+\d{8,15}$/.test(value) ? value : undefined;
  },
  get linqBudgetMode(): "total" | "daily" {
    return read("LINQ_BUDGET_MODE") === "daily" ? "daily" : "total";
  },
  get linqBudgetCap() {
    // Raised from 100 on 21 Dec 2026 so judges can text the line. An env value below 300 is ignored.
    return Math.max(readInt("LINQ_BUDGET_CAP", 300), 300);
  },
  get linqGroupMode(): "group" | "dm" {
    return read("LINQ_GROUP_MODE") === "dm" ? "dm" : "group";
  },
  get openaiApiKey() {
    return read("OPENAI_API_KEY");
  },
  get supabaseUrl() {
    return read("SUPABASE_URL");
  },
  get supabaseServiceRoleKey() {
    return read("SUPABASE_SERVICE_ROLE_KEY");
  },
  get luxorAuthToken() {
    return read("LUXOR_AUTH_TOKEN") ?? read("LUXOR_API_KEY");
  },
  get luxorImage() {
    return read("LUXOR_IMAGE");
  },
  get ingestToken() {
    return read("INGEST_TOKEN");
  },
  /** Public base URL without a trailing slash. */
  get appUrl() {
    const value = read("APP_URL") ?? (read("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${read("VERCEL_PROJECT_PRODUCTION_URL")}` : undefined);
    return value?.replace(/\/+$/, "");
  },
  get repoUrl() {
    return read("REPO_URL");
  },
  get cronSecret() {
    return read("CRON_SECRET");
  },
  get msIngestKey() {
    return read("MS_INGEST_KEY");
  },
  get msProjectId() {
    return read("MS_PROJECT_ID");
  },
  get msHashSecret() {
    return read("MS_HASH_SECRET");
  },
  /** Signs sign-in links and session cookies (lib/auth.ts). Falls back to MS_HASH_SECRET. */
  get authSecret() {
    return read("AUTH_SECRET") ?? read("MS_HASH_SECRET");
  },
  /** Outgoing email for map invites (lib/mailer.ts). Gmail by default: SMTP_USER plus an app password. */
  get smtpHost() {
    return read("SMTP_HOST") ?? "smtp.gmail.com";
  },
  get smtpPort() {
    return readInt("SMTP_PORT", 465);
  },
  get smtpUser() {
    return read("SMTP_USER");
  },
  get smtpPass() {
    return read("SMTP_PASS")?.replace(/\s+/g, "");
  },
  /** The postal address every invite email must carry (US CAN-SPAM). A P.O. box is fine. */
  get postalAddress() {
    return read("MOKA_POSTAL_ADDRESS");
  },
  get version() {
    return (read("VERCEL_GIT_COMMIT_SHA") ?? "dev").slice(0, 7);
  },
};

export const MS_PROJECT_KEY = "moka";

export function linqConfigured(): boolean {
  return Boolean(config.linqApiKey && config.linqFromNumber);
}

export function supabaseConfigured(): boolean {
  return Boolean(config.supabaseUrl && config.supabaseServiceRoleKey);
}

export function openaiConfigured(): boolean {
  return Boolean(config.openaiApiKey);
}

/** True when a token is present. Used by /api/health. */
export function luxorConfigured(): boolean {
  return Boolean(config.luxorAuthToken);
}

/**
 * Enrichment needs the token, the callback secret and a public URL the
 * sandbox can reach. Localhost is not reachable from a cloud sandbox.
 */
export function enrichAvailable(): boolean {
  const url = config.appUrl;
  if (!config.luxorAuthToken || !config.ingestToken || !url) return false;
  return /^https:\/\//.test(url) && !/localhost|127\.0\.0\.1/.test(url);
}
