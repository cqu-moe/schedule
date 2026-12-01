import { calculateCourseEventTime } from "../utils/time";

// Time slots (14 periods)
const TIME_SLOTS = [
  ["08:30:00", "09:15:00"],
  ["09:25:00", "10:10:00"],
  ["10:30:00", "11:15:00"],
  ["11:25:00", "12:10:00"],
  ["13:30:00", "14:15:00"],
  ["14:25:00", "15:10:00"],
  ["15:20:00", "16:05:00"],
  ["16:25:00", "17:10:00"],
  ["17:20:00", "18:05:00"],
  ["19:00:00", "19:45:00"],
  ["19:55:00", "20:40:00"],
  ["20:50:00", "21:35:00"],
  ["21:45:00", "22:30:00"],
  ["22:40:00", "23:25:00"],
] as const;

export interface CourseEntry {
  name: string;
  lecturer: string;
  room: string;
  position: string;
  day_of_week: number;
  start_session: number;
  end_session: number;
  weeks: number[];
  experiment_name?: string;
}

export interface ExamEntry {
  name: string;
  room: string;
  seat: number;
  start_time: string;
  end_time: string;
}

export interface PersonalScheduleData {
  courses: CourseEntry[];
  exams: ExamEntry[];
  semesterStart: string;
}

/** Expand the school's week/day and inclusive period range in stored week order. */
export function* courseTimes(termStart: Date, course: CourseEntry) {
  const { start_session, end_session, day_of_week } = course;
  if (start_session < 1 || start_session > TIME_SLOTS.length ||
      end_session < 1 || end_session > TIME_SLOTS.length) return;
  for (const week of course.weeks) {
    yield {
      week,
      start: calculateCourseEventTime(termStart, week, day_of_week, TIME_SLOTS[start_session - 1][0]),
      end: calculateCourseEventTime(termStart, week, day_of_week, TIME_SLOTS[end_session - 1][1]),
    };
  }
}
