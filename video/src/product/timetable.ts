// Illustrative classes using CQU's class periods and Huxi classroom numbering.
export const building = "第一教学楼";
export const featuredCourse = {
  name: "高等数学",
  date: "2026-11-09",
  room: "D1246",
  exampleRoom: "D1144",
  start: "10:30",
  end: "12:10",
};

// Monday is 1. Times follow the university's published class periods.
type Lesson = readonly [
  name: string,
  weekday: number,
  start: string,
  end: string,
  room: string,
];
export const lessons: readonly Lesson[] = [
  [
    featuredCourse.name,
    1,
    featuredCourse.start,
    featuredCourse.end,
    featuredCourse.room,
  ],
  ["大学英语", 1, "13:30", "15:10", "D1136"],
  ["大学物理", 2, "08:30", "10:10", "D1234"],
  ["程序设计基础", 2, "13:30", "15:10", "D1125"],
  ["线性代数", 3, "08:30", "10:10", "D1133"],
  ["思想道德与法治", 3, "16:25", "18:05", "D1144"],
  [
    featuredCourse.name,
    4,
    featuredCourse.start,
    featuredCourse.end,
    featuredCourse.room,
  ],
  ["大学英语", 4, "13:30", "15:10", "D1136"],
  ["大学物理", 5, "08:30", "10:10", "D1234"],
  ["线性代数", 5, "13:30", "15:10", "D1133"],
];

// Only the archived introduction and its preview include a sample exam.
export const exampleExam: Lesson = [
  "线性代数 · 期中考试",
  5,
  "10:30",
  "12:10",
  "D1133",
];
