import {
  AbsoluteFill,
  Easing,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ArrowUpRight } from "../../../frontend/node_modules/lucide-react";
import { Brand, DoorPlate, Film, Wall, mix, progress } from "./Film";
import { featuredCourse } from "../product/timetable";

export function Close() {
  const f = useCurrentFrame();
  const { width } = useVideoConfig();
  const exit = interpolate(f, [6, 60], [0, 1], {
    easing: Easing.inOut(Easing.sin),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const plateX = 110 + width * exit;
  return (
    <Film style={{ backgroundColor: "var(--wall-light)" }}>
      <Wall style={{ translate: `${width * 0.34 * exit}px 0` }} />
      <AbsoluteFill
        style={{
          display: "grid",
          placeItems: "center",
          // The trailing edge of the passing sign uncovers the lettering.
          clipPath: `inset(0 ${Math.max(0, width - plateX)}px 0 0)`,
        }}
      >
        <div
          style={{
            zoom: 1.22,
            translate: `${mix(-44, 0, exit)}px 0`,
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
      </AbsoluteFill>
      {exit < 1 && (
        <DoorPlate
          room={featuredCourse.exampleRoom}
          style={{ left: plateX, top: mix(300, 338, progress(f, 6, 21)) }}
        />
      )}
    </Film>
  );
}
