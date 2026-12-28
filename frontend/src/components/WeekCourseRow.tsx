import type { CSSProperties } from 'react'
import {
  Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@cqu-moe/ui'
import { ChevronRight } from 'lucide-react'
import type { WeekOnlyCourse } from '@/types/api'

export type ColoredWeekCourse = WeekOnlyCourse & { color: string }

function groupCourses(courses: ColoredWeekCourse[], week: number) {
  const groups = new Map<string, { course: ColoredWeekCourse; classes: Map<string, Set<string>> }>()
  for (const course of courses) {
    if (!course.weeks.includes(week)) continue
    const key = JSON.stringify([course.course_code, course.name, course.experiment_name])
    const group = groups.get(key) ?? { course, classes: new Map<string, Set<string>>() }
    const number = course.class_number ?? ''
    const teachers = group.classes.get(number) ?? new Set<string>()
    if (course.instructor) teachers.add(course.instructor)
    group.classes.set(number, teachers)
    groups.set(key, group)
  }
  return groups
}

export function WeekCourseRow({ week, courses }: { week: number; courses: ColoredWeekCourse[] }) {
  const groups = groupCourses(courses, week)
  if (!groups.size) return null

  return (
    <div className="cal-week-row">
      <span className="cal-week-label">整周</span>
      <div className="cal-week-cards">
        {Array.from(groups, ([key, { course, classes }]) => (
          <Dialog key={key}>
            <DialogTrigger asChild>
              <Button
                variant="ghost"
                className="cal-week-card"
                style={{ '--event-color': course.color } as CSSProperties}
              >
                <span>
                  <strong>{course.name}</strong>
                  第 {week} 周{classes.size > 1 && !classes.has('') && ` · ${classes.size} 个教学班`}
                </span>
                <ChevronRight aria-hidden />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader className="cal-week-heading">
                <DialogTitle className="cal-week-title">{course.name}</DialogTitle>
                <DialogDescription>第 {week} 周 · 教务未安排具体时间</DialogDescription>
              </DialogHeader>
              {course.experiment_name && <p>{course.experiment_name}</p>}
              <ul className="cal-week-classes">
                {Array.from(classes, ([number, teachers]) => (number || teachers.size > 0) && (
                  <li key={number}>
                    {number && <span><span className="sr-only">教学班号</span>{number}</span>}
                    {teachers.size > 0 && <span><span className="sr-only">任课教师</span>{[...teachers].join('、')}</span>}
                  </li>
                ))}
              </ul>
            </DialogContent>
          </Dialog>
        ))}
      </div>
    </div>
  )
}
