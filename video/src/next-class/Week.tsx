import { AbsoluteFill, useCurrentFrame } from "remotion";
import { CalendarUi, EventDetail, ProductUi } from "../product/ProductUi";
import { Pointer } from "../Pointer";
import { Brand, DoorPlate, Film, Wall, mix, progress } from "./Film";
import { useAnchor } from "./useAnchor";

export function Week() {
  const f = useCurrentFrame();
  const { ref, box } = useAnchor('[data-film-event="monday-circuits"]');
  const land = progress(f, 86, 125);
  const reveal = progress(f, 82, 119);
  const detail = progress(f, 191, 217);
  const hide = progress(f, 277, 296);
  const sheet = { x: 110, y: 200, w: 1700 };
  const target = { x: sheet.x + box.x, y: sheet.y + box.y };
  const point = { x: target.x + 0.63 * box.w, y: target.y + 0.43 * box.h };
  const pull = progress(f, 0, 48);
  return (
    <Film>
      <div style={{ position: "absolute", left: 110, top: 67 }}>
        <h2 className="nf-title" style={{ fontSize: 75 }}>
          这一周的课和考试
        </h2>
      </div>
      <div
        style={{
          position: "absolute",
          right: 110,
          top: 105,
          fontSize: 27,
          color: "var(--film-muted)",
        }}
      >
        绑定统一认证账号后，同步个人课表
      </div>
      <div
        ref={ref}
        className="nf-sheet film-calendar"
        style={{
          position: "absolute",
          left: sheet.x,
          top: sheet.y,
          width: sheet.w,
          height: 740,
        }}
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
      <div className="nf-floor">
        <span>重庆大学 · 演示课表</span>
        <span>11 月 9 日 — 11 月 15 日</span>
      </div>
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
            <div className="nf-kicker">周一 14:00 · 电路原理</div>
            <h1 className="nf-title" style={{ fontSize: 135, marginTop: 33 }}>
              下一节课，
              <br />
              <span style={{ color: "var(--blue)" }}>在哪上？</span>
            </h1>
          </div>
          <div className="nf-floor">
            <span>重庆大学 · 演示课表</span>
            <span>11 月 9 日，星期一</span>
          </div>
        </AbsoluteFill>
      )}
      {f < 130 && (
        <DoorPlate
          room="C103"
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
      {f >= 185 && (
        <div
          className="nf-sheet"
          style={{
            position: "absolute",
            left: 956,
            top: 350,
            width: 720,
            transformOrigin: "0 60%",
            transform:
              "translateY(" +
              mix(29, 0, detail) +
              "px) scale(" +
              mix(0.92, 1, detail) +
              ")",
            opacity: detail,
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
