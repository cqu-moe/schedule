import { renderScheduleChangeEmail } from "../../src/services/schedule-email.ts";
import { building, featuredCourse } from "../src/product/timetable.ts";

const startsAt = `${featuredCourse.date}T${featuredCourse.start}:00+08:00`;
const beforeDetails = {
  weekday: "周一",
  time: `${featuredCourse.start}–${featuredCourse.end}`,
  position: `${building} ${featuredCourse.room}`,
  room: featuredCourse.room,
  lecturer: "",
  experiment: "",
  seat: "",
};

export const exampleMail = renderScheduleChangeEmail(
  {
    courses: [
      {
        kind: "changed",
        name: featuredCourse.name,
        dates: [featuredCourse.date],
        extraDates: 0,
        datePairs: [{ before: startsAt, after: startsAt }],
        beforeDetails,
        afterDetails: {
          ...beforeDetails,
          position: `${building} ${featuredCourse.exampleRoom}`,
          room: featuredCourse.exampleRoom,
        },
      },
    ],
    exams: [],
    total: 1,
  },
  new Date("2026-11-06T00:00:00Z"),
);
