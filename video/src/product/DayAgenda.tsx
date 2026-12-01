// Generated from frontend/src/views/Home.tsx by scripts/prepare-ui.mjs.
import { useState } from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../frontend/node_modules/@cqu-moe/ui/dist/index.js";
import { lessons } from "./timetable";
const weekdays = ["一", "二", "三", "四", "五"];

const exampleEvents = lessons.map(
  ([name, weekday, start, end, place], index) => ({
    name,
    day: weekday - 1,
    time: start + "–" + end,
    place,
    tone: ["blue", "apricot", "lilac"][index % 3],
  }),
);
export function DayAgenda() {
  const [day, setDay] = useState(3);
  return (
    <div className="home-agenda">
      <div className="home-agenda-heading">
        <span>我的一天</span>
        <span>日程示例</span>
      </div>
      <div className="home-agenda-date">
        <strong>{19 + day}</strong>
        <div>
          2026 年 10 月<br />
          <span>星期{weekdays[day]}</span>
        </div>
      </div>
      <div className="home-agenda-days" role="group" aria-label="选择示例日期">
        {weekdays.map((label, index) => (
          <Button
            key={label}
            variant={day === index ? "secondary" : "ghost"}
            aria-label={`查看周${label}安排`}
            aria-pressed={day === index}
            onClick={() => setDay(index)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div
        className="home-agenda-events"
        aria-label={`星期${weekdays[day]}的示例日程`}
      >
        {exampleEvents
          .filter((event) => event.day === day)
          .map((event) => (
            <div className="home-agenda-row" key={event.name}>
              <span className="home-agenda-time">{event.time.slice(0, 5)}</span>
              <Dialog>
                <DialogTrigger asChild>
                  <Button
                    variant="ghost"
                    className={`home-event home-tone-${event.tone}`}
                  >
                    <strong>{event.name}</strong>
                    <span>{event.time}</span>
                    <span>{event.place}</span>
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogTitle>{event.name}</DialogTitle>
                  <DialogDescription>
                    日程示例，用于展示订阅效果，不是真实课表。
                  </DialogDescription>
                  <dl className="home-event-detail">
                    <div>
                      <dt>时间</dt>
                      <dd>
                        2026 年 10 月 {19 + day} 日<br />
                        {event.time}
                      </dd>
                    </div>
                    <div>
                      <dt>地点</dt>
                      <dd>{event.place}</dd>
                    </div>
                  </dl>
                </DialogContent>
              </Dialog>
            </div>
          ))}
      </div>
    </div>
  );
}
