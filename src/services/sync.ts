import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  subscriptions,
  type SourceType,
} from "../db/schema";
import {
  type CourseEntry,
  type ExamEntry,
  type SemesterInfo,
} from "./cqu-api";
import {
  generateCoursesIcs,
  generateExamsIcs,
  mergeIcs,
  EMPTY_ICS,
} from "./ics";

export interface SessionContext {
  sessionId: string;
  semesterInfo: SemesterInfo;
}

export interface PersonalScheduleData {
  courses: CourseEntry[];
  exams: ExamEntry[];
  semesterStart: string;
}

export interface SyncResult {
  icsContent: string | null;
  coursesJson: string | null;
  examsJson: string | null;
  semesterStart: string;
}

export interface PreGeneratedIcs {
  coursesIcs: string;
  examsIcs: string | null;
}

/** Pre-generate ICS content once for reuse across multiple subscription types */
export function preGenerateIcs(
  data: PersonalScheduleData,
  studentId: string,
): PreGeneratedIcs {
  return {
    coursesIcs: generateCoursesIcs(data.courses, data.semesterStart, studentId),
    examsIcs: data.exams.length > 0 ? generateExamsIcs(data.exams, studentId) : null,
  };
}

/** Generate ICS + JSON for a personal subscription based on sourceType */
export function buildPersonalSyncResult(
  sourceType: SourceType,
  data: PersonalScheduleData,
  ics: PreGeneratedIcs,
): SyncResult {
  let icsContent: string | null;
  let coursesJson: string | null;
  let examsJson: string | null;

  if (sourceType === "personal") {
    icsContent = ics.examsIcs ? mergeIcs(ics.coursesIcs, ics.examsIcs) : ics.coursesIcs;
    coursesJson = JSON.stringify(data.courses);
    examsJson = JSON.stringify(data.exams);
  } else if (sourceType === "personal_all") {
    icsContent = ics.examsIcs ? mergeIcs(ics.coursesIcs, ics.examsIcs) : ics.coursesIcs;
    coursesJson = JSON.stringify(data.courses);
    examsJson = data.exams.length > 0 ? JSON.stringify(data.exams) : null;
  } else if (sourceType === "personal_courses") {
    icsContent = ics.coursesIcs;
    coursesJson = JSON.stringify(data.courses);
    examsJson = null;
  } else {
    icsContent = ics.examsIcs ?? EMPTY_ICS;
    coursesJson = null;
    examsJson = data.exams.length > 0 ? JSON.stringify(data.exams) : null;
  }

  return { icsContent, coursesJson, examsJson, semesterStart: data.semesterStart };
}

/**
 * Apply sync result to a subscription row.
 *
 * NOTE: `sessionId` is intentionally NOT written here — it is the create-time
 * SEMESTER PIN (null = follow current, explicit = locked to that term) and the
 * external-sync path reads it to pick the session. Persisting the synced session
 * id would turn an unpinned sub into a permanently-pinned one once the semester
 * rolls over. Only the display/ICS metadata (`sessionName`, `semesterStart`) is
 * refreshed to reflect the term that was actually synced.
 */
export async function applySyncResult(
  db: ReturnType<typeof drizzle>,
  subId: string,
  result: SyncResult,
  ctx: SessionContext,
  fallback: { sessionName: string | null },
  syncRunId?: string,
): Promise<boolean> {
  const now = new Date().toISOString();
  const updateResult = await db
    .update(subscriptions)
    .set({
      icsContent: result.icsContent,
      coursesJson: result.coursesJson,
      examsJson: result.examsJson,
      semesterStart: result.semesterStart,
      sessionName: ctx.semesterInfo.name || fallback.sessionName,
      lastSyncedAt: now,
      ...(syncRunId ? {
        syncStatus: "success" as const,
        syncFinishedAt: now,
        syncErrorCode: null,
        syncErrorMessage: null,
      } : {}),
      updatedAt: now,
    })
    .where(syncRunId
      ? and(
          eq(subscriptions.id, subId),
          eq(subscriptions.syncRunId, syncRunId),
          eq(subscriptions.syncStatus, "running"),
        )
      : eq(subscriptions.id, subId));
  return (updateResult.meta?.changes ?? 0) === 1;
}
