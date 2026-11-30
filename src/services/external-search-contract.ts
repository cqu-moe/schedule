export interface ExternalSearchArgs {
  clientId: string;
  clientSecret: string;
  userId: string;
  sourceType: "department" | "admin_class" | "instructor" | "room" | "laboratory" | "course_catalog" | "course";
  departmentId?: string;
  departmentName?: string;
  grade?: string;
  keyword?: string;
  courseId?: string;
  courseName?: string;
  expectedSessionId?: string;
  deadlineAt?: number;
}
export interface ExternalSession { id: string; name: string }
export interface ExternalDepartment { id: string; name: string; children?: ExternalDepartment[] }
export interface ExternalItem { id: string; name: string; extra: string }
export type ExternalSearchResult =
  | { contractVersion: 1; sourceType: "department"; session: ExternalSession; departments: ExternalDepartment[] }
  | { contractVersion: 1; sourceType: "admin_class" | "instructor" | "room" | "laboratory" | "course_catalog"; session: ExternalSession; items: ExternalItem[]; truncated: boolean }
  | { contractVersion: 1; sourceType: "course"; course: { id: string; name: string }; session: ExternalSession; items: ExternalItem[]; truncated: boolean };

export function isRecord(v: unknown): v is Record<string, unknown> { return typeof v === "object" && v !== null && !Array.isArray(v); }
export function isContractText(v: unknown, max = 200, allowEmpty = false): v is string {
  return typeof v === "string" && (allowEmpty || v.trim().length > 0) && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
}
export function parseDepartments(value: unknown, depth = 0): ExternalDepartment[] | null {
  if (!Array.isArray(value) || value.length > 1000 || depth > 8) return null;
  const output: ExternalDepartment[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isContractText(item.id, 100) || !isContractText(item.name)) return null;
    const children = item.children === undefined ? undefined : parseDepartments(item.children, depth + 1);
    if (children === null) return null;
    output.push({ id: item.id, name: item.name, ...(children ? { children } : {}) });
  }
  return output;
}
export function parseSearchResult(value: unknown, sourceType: ExternalSearchArgs["sourceType"]): ExternalSearchResult | null {
  if (!isRecord(value) || value.contractVersion !== 1 || value.sourceType !== sourceType || !isRecord(value.session)) return null;
  if (!isContractText(value.session.id, 100) || !isContractText(value.session.name, 100)) return null;
  const session = { id: value.session.id, name: value.session.name };
  if (sourceType === "department") {
    const nodes = parseDepartments(value.departments);
    return nodes ? { contractVersion: 1, sourceType, session, departments: nodes } : null;
  }
  if (!Array.isArray(value.items) || typeof value.truncated !== "boolean") return null;
  const items: ExternalItem[] = [];
  for (const row of value.items.slice(0, 200)) {
    if (!isRecord(row) || !isContractText(row.id, 100) || !isContractText(row.name) || !isContractText(row.extra, 200, true)) return null;
    items.push({ id: row.id, name: row.name, extra: row.extra });
  }
  if (sourceType === "course") {
    if (!isRecord(value.course) || !isContractText(value.course.id, 100) || !isContractText(value.course.name)) return null;
    return { contractVersion: 1, sourceType, session, items, course: { id: value.course.id, name: value.course.name }, truncated: value.truncated || value.items.length > 200 };
  }
  return { contractVersion: 1, sourceType, session, items, truncated: value.truncated || value.items.length > 200 };
}
