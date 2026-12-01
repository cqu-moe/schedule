import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useVideoConfig,
} from "remotion";
import "./film.css";
import { building } from "../product/timetable";

const ease = Easing.bezier(0.32, 0, 0.12, 1);
export function progress(frame: number, start: number, end: number) {
  return interpolate(frame, [start, end], [0, 1], {
    easing: ease,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
}
export function mix(from: number, to: number, t: number) {
  return from + (to - from) * t;
}
export function Film({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <AbsoluteFill className="next-film" style={style}>
      {children}
    </AbsoluteFill>
  );
}
export function Brand({ large = false }: { large?: boolean }) {
  const { fps } = useVideoConfig();
  return (
    <div className={large ? "nf-brand nf-brand-large" : "nf-brand"}>
      <Img src={staticFile("logo.svg")} premountFor={fps} />
      <span>CQU Schedule</span>
    </div>
  );
}

export function DoorPlate({
  room,
  previous = room,
  change = 1,
  material = 1,
  style,
}: {
  room: string;
  previous?: string;
  change?: number;
  material?: number;
  style?: CSSProperties;
}) {
  const displayed = change < 0.5 ? previous : room;
  const digitOpacity = interpolate(change, [0, 0.5, 1], [1, 0.65, 1]);
  return (
    <div className="nf-plate" style={style}>
      <div className="nf-plate-face" style={{ opacity: material }}>
        <div className="nf-plate-border" />
        {["nw", "ne", "sw", "se"].map((corner) => (
          <i key={corner} className={"nf-rivet " + corner} />
        ))}
        <div className="nf-plate-heading">
          <span>{building}</span>
          <span>虎溪校园 · D 区</span>
        </div>
        <div className="nf-plate-arrow" aria-hidden>
          <svg viewBox="0 0 80 80">
            <path d="M14 65 63 16M20 16h43v43" />
          </svg>
        </div>
      </div>
      <div
        className="nf-plate-number"
        role="img"
        aria-label={displayed}
        style={{ color: material > 0.46 ? "#fff9e9" : "var(--blue)" }}
      >
        {Array.from(
          { length: Math.max(previous.length, room.length) },
          (_, i) => {
            const from = previous[i] ?? "";
            const to = room[i] ?? "";
            const changed = from !== to;
            return (
              <span
                key={i}
                className="nf-digit"
                data-letter={/[A-Z]/i.test(from + to) || undefined}
                style={changed ? { opacity: digitOpacity } : undefined}
              >
                {displayed[i]}
              </span>
            );
          },
        )}
      </div>
    </div>
  );
}

export function Wall({ style }: { style?: CSSProperties }) {
  return (
    <div aria-hidden className="nf-wall" style={style}>
      <div className="nf-window-light" />
    </div>
  );
}
