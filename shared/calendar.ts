// 公开课表视图 DTO：Worker 的 GET /api/v2/calendar/:token/{view,data}.json 生产，
// frontend 的 Calendar 页消费。只放纯类型，前后端都可直接 import。

export interface FormattedEvent {
  name: string;
  type: "course" | "exam";
  instructor: string | null;
  location: string;
  day_of_week: number | null;
  start_time: string;
  end_time: string;
  week: number | null;
  experiment_name?: string;
}

/** 教务明确不排时间的教学班。周次只用于显示，不代表占用整周。 */
export interface WeekOnlyCourse {
  kind: "week_only";
  name: string;
  weeks: number[];
  course_code?: string;
  class_number?: string;
  instructor?: string;
  experiment_name?: string;
}

/** 两个 JSON 端点共用的载荷元数据；字段可空性以生产者实际输出为准。 */
export interface CalendarData {
  semester: string;
  semester_start: string;
  generated_at: string;
  events: FormattedEvent[];
  week_courses?: WeekOnlyCourse[];
}
