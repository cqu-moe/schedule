import { useLayoutEffect, useRef, type RefObject } from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { CalendarDays } from "../../../frontend/node_modules/lucide-react";
import { CalendarUi, EventDetail, ProductUi } from "../product/ProductUi";
import { Pointer } from "../Pointer";
import { Brand, DoorPlate, Film, Wall, mix, progress } from "./Film";
import { useAnchor } from "./useAnchor";
import { featuredCourse } from "../product/timetable";

export function Week({
  canvas,
}: {
  canvas?: RefObject<HTMLDivElement | null>;
}) {
  const f = useCurrentFrame();
  const { ref, box } = useAnchor('[data-film-event="featured-monday-course"]');
  const { box: dock } = useAnchor(
    "[data-subscription-icon]",
    canvas,
    !!canvas && f >= 256,
  );
  const flying = !!canvas && f >= 266;
  const print = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const calendar = ref.current?.firstElementChild;
    const page = print.current;
    if (!flying || !box.w || !calendar || !page) return;
    // FullCalendar measures live column bounds. Take its laid-out DOM at
    // native size before tilting the paper, including its exact event styles.
    const copy = calendar.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    page.replaceChildren(copy);
    return () => page.replaceChildren();
  }, [flying, box.w, ref]);
  const land = progress(f, 86, 125);
  const reveal = progress(f, 82, 119);
  const dismiss = canvas ? progress(f, 247, 269) : 0;
  const detailIn = progress(f, 191, 217);
  const detail = detailIn * (1 - dismiss);
  const hide = canvas ? progress(f, 255, 270) : progress(f, 277, 296);
  const sheet = { x: 110, y: 200, w: 1700, h: 740 };
  const target = { x: sheet.x + box.x, y: sheet.y + box.y };
  const point = { x: target.x + 0.63 * box.w, y: target.y + 0.43 * box.h };
  const pull = progress(f, 0, 48);
  const travel =
    dock.w > 0
      ? interpolate(f, [266, 315], [0, 1], {
          easing: Easing.bezier(0.48, 0, 0.28, 1),
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;
  // Keep the native calendar layout while the paper changes size. The
  // receiving icon is measured in the same canvas, including Studio's zoom.
  const width = travel ? sheet.w * (dock.w / sheet.w) ** travel : sheet.w;
  const height = travel ? sheet.h * (dock.h / sheet.h) ** travel : sheet.h;
  const arc = Math.sin(Math.PI * travel);
  const left =
    mix(sheet.x + sheet.w / 2, dock.x + dock.w / 2, travel) - width / 2;
  const top =
    mix(sheet.y + sheet.h / 2, dock.y + dock.h / 2, travel) -
    height / 2 -
    92 * arc;
  const ink = dock.w > 0 ? progress(f, 286, 306) : 0;
  const settled = dock.w > 0 ? progress(f, 307, 315) : 0;
  const labels = canvas ? 1 - progress(f, 263, 281) : 1;
  const paper = dock.w > 0 ? progress(f, 266, 289) : 0;
  return (
    <Film style={{ background: "transparent" }}>
      <AbsoluteFill
        style={{
          background: "var(--paper)",
          borderRadius: 26 * paper,
          overflow: "hidden",
          opacity: canvas ? 1 - progress(f, 281, 290) : 1,
          transform: paper
            ? `translate(${(left + width / 2 - 960) * paper}px, ${(top + height / 2 - 540) * paper}px) rotate(${-7 * arc * paper}deg) scale(${mix(1, width / 1920, paper)}, ${mix(1, height / 1080, paper)})`
            : undefined,
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 110,
            top: 67,
            opacity: labels,
            translate: "0 " + -24 * (1 - labels) + "px",
          }}
        >
          <h2 className="nf-title" style={{ fontSize: 75 }}>
            这一周的课
          </h2>
        </div>
        <div
          style={{
            position: "absolute",
            right: 110,
            top: 105,
            fontSize: 27,
            color: "var(--film-muted)",
            opacity: labels,
          }}
        >
          绑定统一认证账号后，同步个人课表
        </div>
        <div className="nf-floor" style={{ opacity: labels }}>
          <span>虎溪校园 · 示例课表</span>
          <span>11 月 9 日 — 11 月 15 日</span>
        </div>
      </AbsoluteFill>
      <div
        className="nf-sheet film-calendar"
        style={{
          position: "absolute",
          left: sheet.x,
          top: sheet.y,
          width: sheet.w,
          height: sheet.h,
          opacity: flying ? 0 : 1,
        }}
      >
        <div
          ref={ref}
          style={{ width: sheet.w, height: sheet.h, position: "relative" }}
        >
          <ProductUi width={sheet.w}>
            <CalendarUi nextWeek size={1.23} />
          </ProductUi>
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "#1b3443",
              opacity: detail * 0.16,
            }}
          />
        </div>
      </div>
      {flying && (
        <div
          className="nf-sheet film-calendar"
          aria-hidden
          inert
          style={{
            position: "absolute",
            left,
            top,
            width,
            height,
            rotate: -7 * arc + "deg",
            borderRadius: mix(16, 4, travel),
            opacity: canvas ? 1 - progress(f, 315, 320) : 1,
            boxShadow: travel
              ? `0 ${(28 + 16 * arc) * (1 - settled)}px ${(65 - 24 * travel) * (1 - settled)}px #172b3d24, 0 2px 8px rgb(23 43 61 / ${0.07 * (1 - settled)})`
              : undefined,
          }}
        >
          <div
            ref={print}
            style={{
              width: sheet.w,
              height: sheet.h,
              position: "relative",
              transformOrigin: "0 0",
              transform: travel
                ? `scale(${width / sheet.w}, ${height / sheet.h})`
                : undefined,
              opacity: 1 - ink,
            }}
          />
          {ink > 0 && (
            <CalendarDays
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              strokeWidth={mix(0.55, 2, ink)}
              style={{
                position: "absolute",
                inset: 0,
                opacity: ink,
                color: "var(--foreground)",
              }}
            />
          )}
        </div>
      )}
      {f < 125 && (
        <AbsoluteFill
          style={{ clipPath: "inset(0 " + reveal * 100 + "% 0 0)" }}
        >
          <Wall />
          <div style={{ position: "absolute", left: 114, top: 80 }}>
            <Brand />
          </div>
          <div
            style={{
              position: "absolute",
              left: 118,
              top: 289,
              translate: -85 * reveal + "px 0",
            }}
          >
            <div className="nf-kicker">
              周一 {featuredCourse.start} · {featuredCourse.name}
            </div>
            <h1 className="nf-title" style={{ fontSize: 135, marginTop: 33 }}>
              下一节课，
              <br />
              <span style={{ color: "var(--blue)" }}>在哪上？</span>
            </h1>
          </div>
          <div className="nf-floor">
            <span>重庆大学 · 虎溪校园</span>
            <span>11 月 9 日，星期一</span>
          </div>
        </AbsoluteFill>
      )}
      {f < 130 && (
        <DoorPlate
          room={featuredCourse.room}
          style={{
            left: mix(mix(908, 994, pull), target.x, land),
            top:
              mix(mix(298, 324, pull), target.y, land) -
              80 * Math.sin(land * Math.PI),
            transform:
              "perspective(1800px) rotateY(" +
              mix(-15, 0, land) +
              "deg) rotateZ(" +
              mix(mix(-6, -4, pull), 0, land) +
              "deg) scale(" +
              mix(mix(1.45, 0.98, pull), box.w / 760, land) +
              ", " +
              mix(mix(1.45, 0.98, pull), box.h / 405, land) +
              ")",
            opacity: 1 - progress(f, 117, 129),
          }}
        />
      )}
      {f > 120 && (
        <div
          style={{
            position: "absolute",
            left: target.x - 3,
            top: target.y - 3,
            width: box.w + 6,
            height: box.h + 6,
            border: "4px solid #0b509a",
            borderRadius: 8,
            opacity: progress(f, 122, 136) * (1 - hide),
          }}
        />
      )}
      {f >= 178 && (
        <svg
          width="1920"
          height="1080"
          style={{
            position: "absolute",
            inset: 0,
            opacity: detail * (1 - hide),
          }}
          aria-hidden
        >
          <path
            d={
              "M " +
              (target.x + box.w) +
              " " +
              (target.y + box.h / 2) +
              " H 592 Q 618 " +
              (target.y + box.h / 2) +
              " 644 " +
              (target.y + box.h / 2 - 25) +
              " L 847 501 Q 865 480 884 480 H 974"
            }
            stroke="#13559b"
            strokeWidth="3"
            fill="none"
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - detail}
          />
        </svg>
      )}
      {f >= 185 && detail > 0 && (
        <div
          className="nf-sheet"
          style={{
            position: "absolute",
            left: mix(956, point.x, dismiss),
            top: mix(350, point.y - 130, dismiss),
            width: 720,
            transformOrigin: dismiss ? "0 130px" : "0 60%",
            transform: `translateY(${mix(29, 0, detailIn)}px) scale(${mix(0.92, 1, detailIn) * mix(1, 0.16, dismiss)})`,
            opacity: detailIn * (canvas ? 1 - progress(f, 255, 269) : 1),
          }}
        >
          <ProductUi width={400} zoom={1.8}>
            <EventDetail course />
          </ProductUi>
        </div>
      )}
      <Pointer
        clickAt={191 / 30}
        style={{
          left: mix(point.x + 215, point.x, progress(f, 156, 191)),
          top: mix(point.y + 102, point.y, progress(f, 156, 191)),
          opacity: progress(f, 152, 163) * (1 - progress(f, 210, 225)),
        }}
      />
    </Film>
  );
}
