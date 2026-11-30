import type { PublicSourceType } from '../../../shared/subscription'

/** 订阅来源在 Add 与 Dashboard 共用的中文短标签，覆盖全部公开来源。 */
export const SOURCE_TYPE_LABELS = {
  personal_all: '全部',
  personal_courses: '课程',
  personal_exams: '考试',
  instructor: '教师',
  room: '教室',
  laboratory: '实验室',
  course: '课程',
  admin_class: '行政班',
} as const satisfies Record<PublicSourceType, string>
