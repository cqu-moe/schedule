import { Easing, interpolate, interpolateColors } from "remotion";
import { Mail } from "../../../frontend/node_modules/lucide-react";
import { mix, progress } from "./Film";
import { building, featuredCourse } from "../product/timetable";

// Frame zero is the notification beat. The same printed course title lives
// first in the subscribed calendar and then on the face of the envelope.
export function CourseEnvelope({ frame }: { frame: number }) {
  const arrive = progress(frame, -60, -46);
  const travel = interpolate(frame, [-28, 12], [0, 1], {
    easing: Easing.bezier(0.42, 0, 0.24, 1),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const sides = progress(frame, -19, 0);
  const pocket = progress(frame, -13, 5);
  const seal = progress(frame, -5, 12);
  const mark = progress(frame, -5, 11);
  const open = progress(frame, 96, 130);
  const lift = Math.sin(Math.PI * travel);
  const height = mix(169.2, 465, travel);
  const textLeft = mix(36, 94, travel);
  const titleTop = mix(61.8, height - 121, travel);
  if (frame < -60 || frame >= 131) return null;
  return (
    <div
      className="nf-envelope"
      style={{
        left: mix(1258, 962, travel),
        top:
          mix(515, 280, travel) -
          66 * lift +
          33 * (1 - arrive) +
          490 * open +
          750 * progress(frame, 115, 130),
        width: mix(507, 790, travel),
        height,
        rotate: -5 * travel - 3 * lift + 7 * open + "deg",
        opacity: arrive,
        filter: travel
          ? `drop-shadow(${11 * travel}px ${29 * travel + 15 * lift}px ${18 * travel}px #1d395638)`
          : undefined,
      }}
    >
      <div
        className="nf-mail-stock"
        style={{
          borderRadius: mix(7, 10, travel),
          background: interpolateColors(travel, [0, 1], ["#eaf1f8", "#dce9f0"]),
        }}
      >
        <div className="nf-event-edge" style={{ width: 7 * (1 - sides) }} />
        <div
          className="nf-event-line"
          style={{ left: textLeft, top: titleTop - 40.8, opacity: 1 - sides }}
        >
          {featuredCourse.start} – {featuredCourse.end}
        </div>
        <div
          className="nf-event-line"
          style={{ left: textLeft, top: titleTop + 57.6, opacity: 1 - pocket }}
        >
          {building} {featuredCourse.room}
        </div>
      </div>
      <div className="nf-envelope-back" style={{ opacity: open }} />
      <div
        className="nf-side-fold nf-side-left"
        style={{
          clipPath: `polygon(0 0, ${51 * sides}% 54%, 0 100%)`,
        }}
      />
      <div
        className="nf-side-fold nf-side-right"
        style={{
          clipPath: `polygon(100% 0, ${100 - 51 * sides}% 54%, 100% 100%)`,
        }}
      />
      <div
        className="nf-envelope-flap"
        style={{
          clipPath: `polygon(0 0, 100% 0, 51% ${64 * seal}%, 49% ${64 * seal}%)`,
          transform: `perspective(800px) rotateX(${178 * open}deg)`,
        }}
      />
      <div
        className="nf-envelope-front"
        style={{
          clipPath: `polygon(0 ${100 * (1 - pocket)}%, 50% ${100 - 40 * pocket}%, 100% ${100 * (1 - pocket)}%, 100% 100%, 0 100%)`,
        }}
      >
        <div className="nf-address" style={{ opacity: mark }}>
          <Mail size={32} />
        </div>
        <div
          className="nf-postage"
          style={{ opacity: mark, scale: mix(1.16, 1, mark) }}
        >
          <Mail size={49} strokeWidth={1.4} />
        </div>
        <svg
          aria-hidden
          className="nf-postmark"
          viewBox="0 0 150 66"
          style={{ opacity: mark }}
        >
          <path d="M0 15q25 -12 50 0t50 0t50 0M0 31q25 -12 50 0t50 0t50 0M0 47q25 -12 50 0t50 0t50 0" />
        </svg>
      </div>
      <div
        className="nf-printed-course"
        style={{
          left: textLeft,
          top: titleTop,
          fontSize: mix(38, 34, travel),
          color: interpolateColors(travel, [0, 1], ["#173c5d", "#315479"]),
        }}
      >
        {featuredCourse.name}
      </div>
      <div className="nf-mail-sender" style={{ opacity: mark }}>
        CQU Schedule · 课表变更通知
      </div>
    </div>
  );
}
