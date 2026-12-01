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
export function progress(
  frame: number,
  start: number,
  end: number,
  easing = ease,
) {
  return interpolate(frame, [start, end], [0, 1], {
    easing,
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

function PlateNumber({
  room,
  previous,
  change,
}: {
  room: string;
  previous: string;
  change: number;
}) {
  return (
    <div
      className="nf-plate-number"
      role="img"
      aria-label={change < 0.5 ? previous : room}
    >
      {Array.from(
        { length: Math.max(previous.length, room.length) },
        (_, i) => {
          const from = previous[i] ?? "";
          const to = room[i] ?? "";
          return (
            <span
              key={i}
              className="nf-digit"
              data-letter={/[A-Z]/i.test(from + to) || undefined}
            >
              {from === to ? (
                to
              ) : (
                <span className="nf-digit-window">
                  <span
                    className="nf-digit-strip"
                    style={{ transform: `translateY(${-100 * change}%)` }}
                  >
                    <span>{from}</span>
                    <span>{to}</span>
                  </span>
                </span>
              )}
            </span>
          );
        },
      )}
    </div>
  );
}

export function DoorPlate({
  room,
  previous = room,
  change = 1,
  formation = 1,
  style,
}: {
  room: string;
  previous?: string;
  change?: number;
  formation?: number;
  style?: CSSProperties;
}) {
  const smooth = Easing.inOut(Easing.sin);
  const underline = progress(formation, 0, 0.28, smooth);
  const expand = progress(formation, 0.28, 0.92, smooth);
  const depth = progress(expand, 0.18, 0.9, smooth);
  const fittings = progress(formation, 0.76, 1, smooth);
  // The first four pixels of metal sit just under the printed number.
  const left = mix(56, 0, expand);
  const right = mix(760 - mix(56, 580, underline), 0, expand);
  const top = mix(294, 0, expand);
  const bottom = mix(107, 0, expand);
  const inset = `${top}px ${right}px ${bottom}px ${left}px`;
  const radius = mix(2, 19, expand);
  const bounds = { inset, borderRadius: radius };
  const number = (
    <PlateNumber room={room} previous={previous} change={change} />
  );
  return (
    <div className="nf-plate" style={style}>
      {formation < 1 && (
        <AbsoluteFill style={{ color: "var(--blue)" }}>{number}</AbsoluteFill>
      )}
      {formation > 0 && (
        <>
          {formation < 1 && <div className="nf-plate-metal" style={bounds} />}
          {depth > 0 && (
            <div
              className="nf-plate-face"
              style={{ ...bounds, opacity: depth }}
            >
              <AbsoluteFill style={{ opacity: fittings }}>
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
              </AbsoluteFill>
            </div>
          )}
          <AbsoluteFill
            aria-hidden={formation < 1 || undefined}
            style={{
              // The same edge covers the blue ink and exposes the ivory stencil.
              clipPath:
                formation < 1 ? `inset(${inset} round ${radius}px)` : undefined,
            }}
          >
            {number}
          </AbsoluteFill>
        </>
      )}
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
