import { useCurrentFrame } from "remotion";
import { ArrowUpRight } from "../../../frontend/node_modules/lucide-react";
import { Brand, DoorPlate, Film, Wall, mix, progress } from "./Film";
import { featuredCourse } from "../product/timetable";

export function Close() {
  const f = useCurrentFrame();
  const carry = progress(f, 9, 53);
  const lock = progress(f, 43, 68);
  return (
    <Film>
      <Wall />
      <DoorPlate
        room={featuredCourse.exampleRoom}
        style={{
          left: mix(110, 1010, carry),
          top: mix(300, 329, carry) - 74 * Math.sin(Math.PI * carry),
          transform:
            "perspective(1800px) rotateY(" +
            -13 * carry +
            "deg) rotateZ(" +
            -4 * carry +
            "deg) scale(" +
            mix(1, 0.98, carry) +
            ")",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 106,
          top: 332,
          opacity: lock,
          translate: "0 " + mix(33, 0, lock) + "px",
        }}
      >
        <Brand large />
        <div
          style={{
            fontSize: 46,
            letterSpacing: "-.035em",
            margin: "23px 0 58px 10px",
            fontWeight: 550,
          }}
        >
          重庆大学课程与考试日历
        </div>
        <div className="nf-url">
          <span>schedule.cqu.moe</span>
          <ArrowUpRight size={33} strokeWidth={2.1} />
        </div>
      </div>
    </Film>
  );
}
