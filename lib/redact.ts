// Redaction of names, numbers and links in message text (PLAN section 7). The public /api/turns feed that used it is gone.

const PERSONAL_HOSTS = /(^|\.)(linkedin\.com|github\.com|twitter\.com|x\.com|instagram\.com|facebook\.com|threads\.net|bsky\.app|calendly\.com|t\.me|wa\.me)$/i;

/** +14155550142 -> +1•••••••42. Keeps the country code and the last two digits. */
export function redactPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return phone;
  const country = phone.trim().startsWith("+") ? (digits.length > 10 ? digits.slice(0, digits.length - 10) : "") : "";
  const rest = digits.slice(country.length);
  return `${country ? `+${country}` : ""}${"•".repeat(Math.max(0, rest.length - 2))}${rest.slice(-2)}`;
}

/** Keeps the company domain of a URL; personal profile links (LinkedIn, GitHub, socials) are dropped. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (PERSONAL_HOSTS.test(host)) return "[link]";
    return host;
  } catch {
    return "[link]";
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Redacts a message body: phone numbers, emails, URLs, and any of the
 * given display names (reduced to their first initial).
 */
export function redact(text: string, names: string[] = []): string {
  let out = text
    // emails first, so their domains are not caught as URLs
    .replace(/[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})/gi, (_match, domain: string) => `•••@${domain.toLowerCase()}`)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"')]+/gi, (match) => redactUrl(match.replace(/[.,!?;:]+$/, "")))
    .replace(/(?<![\w•@])\b[a-z0-9-]+\.(?:com|io|ai|co|dev|app|xyz|org|net|so|sh)(?:\/[^\s]*)?/gi, (match) => redactUrl(match))
    .replace(/\+?\d[\d\s().-]{8,}\d/g, (match) => redactPhone(match));

  const unique = [...new Set(names.map((name) => name.trim()).filter((name) => name.length >= 2))].sort(
    (a, b) => b.length - a.length,
  );
  for (const name of unique) {
    const pattern = new RegExp(`\\b${escapeRegExp(name)}\\b`, "gi");
    out = out.replace(pattern, `${name.charAt(0).toUpperCase()}.`);
    // also catch the first name on its own
    const first = name.split(/\s+/)[0];
    if (first && first.length >= 2 && first !== name) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(first)}\\b`, "gi"), `${first.charAt(0).toUpperCase()}.`);
    }
  }
  return out;
}
