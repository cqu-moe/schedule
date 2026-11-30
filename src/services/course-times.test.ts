import { expect, it } from "vitest";
import { generateCoursesIcs } from "./ics";
import { generateFormattedEvents } from "./export";
import { diffFutureSchedule, normalizeSchedule } from "./schedule-notifications";

it("places the last two periods of a Sunday at the same instant in all public projections", () => {
  const semesterStart = "2025-12-22";
  const course = {
    name: "实验", lecturer: "赵老师", room: "D101", position: "",
    weeks: [2], day_of_week: 7, start_session: 13, end_session: 14,
  };
  const courses = [course, { ...course, start_session: 15, end_session: 15 }];
  const ics = generateCoursesIcs(courses, semesterStart, "student");
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain("DTSTART:20260104T134500Z");
  expect(ics).toContain("DTEND:20260104T152500Z");
  expect(generateFormattedEvents(courses, semesterStart)).toMatchObject([{
    week: 2, start_time: "2026-01-04T21:45:00+08:00", end_time: "2026-01-04T23:25:00+08:00",
  }]);
  const empty = normalizeSchedule({ courses: [], exams: [], semesterStart });
  const next = normalizeSchedule({ courses, exams: [], semesterStart });
  expect(diffFutureSchedule(empty, next, new Date(semesterStart)).courses).toMatchObject([{
    datePairs: [{ after: "2026-01-04T13:45:00.000Z" }],
    afterDetails: { time: "21:45–23:25" },
  }]);
});

it("keeps valid export rows when a stored course is missing its week list", () => {
  const course = {
    name: "课程", lecturer: "", room: "", position: "",
    weeks: [1], day_of_week: 1, start_session: 1, end_session: 1,
  };
  const legacyRow = JSON.parse(JSON.stringify({ ...course, weeks: null }));
  expect(generateFormattedEvents([legacyRow, course], "2025-12-22")).toHaveLength(1);
});
