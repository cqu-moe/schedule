import type { LinkFormat } from '@/types/api'
import { CALENDAR_RESOURCE_NAMES } from '../../../shared/calendar-resources'

/**
 * Build a public URL for a calendar link token + format.
 *
 * @example
 *   buildLinkUrl('https://schedule.cqu.moe', 'abc123', 'ics')
 *   // → 'https://schedule.cqu.moe/api/v2/calendar/abc123/calendar.ics'
 *
 *   buildLinkUrl('https://schedule.cqu.moe/', 'abc123', 'web')
 *   // → 'https://schedule.cqu.moe/view/abc123'
 */
export function buildLinkUrl(
  publicUrl: string,
  token: string,
  format: LinkFormat,
): string {
  const base = publicUrl.replace(/\/+$/, '')
  const path = format === 'web' ? '/view/{t}' : `/api/v2/calendar/{t}/${CALENDAR_RESOURCE_NAMES[format]}`
  return base + path.replace('{t}', token)
}
