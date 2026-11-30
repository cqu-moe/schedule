import { LINK_FORMATS, type LinkFormat } from "../../shared/subscription";
import { CALENDAR_RESOURCE_NAMES } from "../../shared/calendar-resources";

const LINK_FORMAT_SET: ReadonlySet<string> = new Set<string>(LINK_FORMATS);

function isLinkFormat(value: unknown): value is LinkFormat {
  return typeof value === "string" && LINK_FORMAT_SET.has(value);
}

/** Prefer ICS for calendar clients, then the first recognized format granted by this link. */
export function buildCalendarUrl(
  publicUrl: string | undefined,
  token: string,
  formatsJson: string,
): string | undefined {
  if (!publicUrl) return;
  const formats = storedFormats(formatsJson);
  const format = formats.includes("ics") ? "ics" : formats[0];
  if (!format) return;
  const base = publicUrl.replace(/\/$/, "");
  return `${base}/api/v2/calendar/${token}/${CALENDAR_RESOURCE_NAMES[format]}`;
}

/**
 * Validate and normalize a client-supplied formats value into a `LinkFormat[]`.
 *
 * Accepts only a non-empty array whose elements are all known {@link LINK_FORMATS}.
 * Duplicates are removed (order of first occurrence preserved).
 *
 * @throws {Error} "INVALID_FORMATS" if `raw` is not an array, is empty, or
 *   contains any value outside {@link LINK_FORMATS}.
 */
export function parseFormats(raw: unknown): LinkFormat[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("INVALID_FORMATS");
  }
  const formats = new Set<LinkFormat>();
  for (const value of raw) {
    if (!isLinkFormat(value)) throw new Error("INVALID_FORMATS");
    formats.add(value);
  }
  return [...formats];
}

/**
 * Stored rows may include retired or unknown values. Keep the recognized
 * formats in their original order for permission checks and public summaries.
 */
function storedFormats(formatsJson: string): LinkFormat[] {
  try {
    const parsed: unknown = JSON.parse(formatsJson);
    return Array.isArray(parsed) ? parsed.filter(isLinkFormat) : [];
  } catch {
    return [];
  }
}

export function linkAllows(formatsJson: string, fmt: LinkFormat): boolean {
  return storedFormats(formatsJson).includes(fmt);
}

/** Fields of a calendar_links row needed to build the public link summary. */
interface LinkSummaryRow {
  id: string;
  token: string;
  label: string | null;
  formats: string;
  isDefault: boolean;
  isActive: boolean;
}

/** Serialize a calendar_links row into the public link summary shape. */
export function toLinkSummary(link: LinkSummaryRow) {
  return {
    id: link.id,
    token: link.token,
    label: link.label,
    formats: storedFormats(link.formats),
    is_default: link.isDefault,
    is_active: link.isActive,
  };
}
