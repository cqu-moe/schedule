import type { ExternalSourceType, LinkFormat, PublicSourceType } from '../../../shared/subscription'
import type { PersonalSetupSummary } from '../../../shared/personal-setup'
import type { CalendarCaps, CquBindStatus, SessionUser } from '../../../shared/session'
import type { SyncStatus, SyncTrigger } from '../../../shared/sync'
import type {
  ExternalImportQuality,
  ExternalItem,
  ExternalSession,
  ExternalState,
} from '../../../shared/external'

export type {
  ExternalDepartment as DepartmentNode,
  ExternalItem as SearchResult,
  ExternalSession,
} from '../../../shared/external'
export type { CalendarData, FormattedEvent, WeekOnlyCourse } from '../../../shared/calendar'
export type { ExternalSourceType, LinkFormat, PublicSourceType as SourceType } from '../../../shared/subscription'
export type {
  DefaultSubscriptionsResponse,
  PersonalSetupDispatchStatus,
  PersonalSetupSummary,
} from '../../../shared/personal-setup'
export type { CalendarCaps, CquBindStatus, SessionUser } from '../../../shared/session'
export type { SyncQueuedResponse } from '../../../shared/sync'

// ── v2 session / identity types ──────────────────────────────────────────────

export interface NotificationSettings {
  eligible: boolean
  enabled: boolean
}

export interface MeResponse {
  external?: ExternalAvailability
  user: SessionUser
  caps: {
    calendar: CalendarCaps
  }
  /**
   * CQU identity binding status, supplied by newer auth deploys.
   * Absent (undefined) means "unknown" — never treat it as unbound.
   */
  cquBindStatus?: CquBindStatus
}

// ── v2 link / subscription types ─────────────────────────────────────────────

export interface CalendarLink {
  is_active?: boolean
  id: string
  token: string
  label: string | null
  formats: LinkFormat[]
  is_default: boolean
}

export interface Subscription {
  id: string
  user_id: string
  source_type: PublicSourceType
  source_id: string
  source_version?: number
  external_state?: ExternalState
  import_quality?: ExternalImportQuality | null
  skipped_count?: number
  source_name: string
  session_id: string | null
  session_name: string | null
  semester_start: string | null
  is_personal: boolean
  is_active: boolean
  last_synced_at: string | null
  sync_status: SyncStatus
  sync_run_id: string | null
  sync_trigger: SyncTrigger | null
  sync_requested_at: string | null
  sync_started_at: string | null
  sync_finished_at: string | null
  sync_error_code: string | null
  sync_error_message: string | null
  manual_refresh_at: string | null
  created_at: string
  updated_at: string
  links: CalendarLink[]
}

export interface SubscriptionList {
  subscriptions: Subscription[]
  count: number
  personal_setup?: PersonalSetupSummary | null
  manual_remaining?: number | null
}

// ── v2 search / department types ─────────────────────────────────────────────

export interface ExternalSearchResponse {
  stage?: 'courses' | 'classes'
  course?: { id: string; name: string }
  selection_token: string
  session: ExternalSession
  results: ExternalItem[]
  truncated: boolean
}
export interface ExternalAvailability {
  search_types: ExternalSourceType[]
  create_types: ExternalSourceType[]
}

// ── v2 link request bodies ────────────────────────────────────────────────────

export interface CreateLinkBody {
  label?: string
  formats: LinkFormat[]
}

export interface PatchLinkBody {
  label?: string | null
  formats?: LinkFormat[]
}

// ── v2 link rotation response ─────────────────────────────────────────────────

export interface RotateLinkResult {
  token: string
  url?: string
}

// ── app config ────────────────────────────────────────────────────────────────

export interface AppConfig {
  public_url: string
  external?: ExternalAvailability
}
