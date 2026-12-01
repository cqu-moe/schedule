import { AbsoluteFill, Easing, useCurrentFrame } from "remotion";
import { EmailUi, NotificationSetting, ProductUi } from "../product/ProductUi";
import { Pointer } from "../Pointer";
import { DoorPlate, Film, Wall, mix, progress } from "./Film";
import { useAnchor } from "./useAnchor";
import { CourseEnvelope } from "./CourseEnvelope";
import { featuredCourse } from "../product/timetable";

export function Change({ leadIn = 0 }: { leadIn?: number }) {
  const f = useCurrentFrame() - leadIn;
  const { ref, box } = useAnchor('[role="switch"]');
  const letter = useAnchor("table.card");
  const clicked = f >= 45;
  const open = progress(f, 96, 130);
  const leaveSetting = progress(f, 105, 119);
  const proof = progress(f, 119, 136);
  const focus = progress(f, 144, 172);
  const comparisonWidth = mix(letter.box.w, 925, focus);
  const withdraw = progress(f, 202, 218, Easing.inOut(Easing.sin));
  const wall = progress(f, 210, 244, Easing.inOut(Easing.sin));
  const formation = progress(f, 210, 253, Easing.linear);
  const field = leadIn ? progress(f, -23, 12) : 1;
  const captions = leadIn ? progress(f, -4, 16) : 1;
  const setting = { x: 113, y: 578 };
  const cursor = {
    x: setting.x + box.x + box.w * 0.55,
    y: setting.y + box.y + box.h * 0.55,
  };
  return (
    <Film style={{ background: "transparent" }}>
      <AbsoluteFill
        style={{
          background: "var(--paper)",
          opacity: field > 0 ? 1 : 0,
          clipPath:
            field < 1
              ? `inset(${530 * (1 - field)}px ${205 * (1 - field)}px ${440 * (1 - field)}px ${1300 * (1 - field)}px round ${18 * (1 - field)}px)`
              : undefined,
        }}
      >
        <Wall style={{ opacity: wall }} />
        <div
          style={{
            position: "absolute",
            left: 113,
            top: 94,
            opacity: captions * (1 - withdraw),
          }}
          className="nf-kicker"
        >
          {f < 120 ? "课表变更通知" : `调课示例 · ${featuredCourse.name}`}
        </div>
        <div
          style={{
            position: "absolute",
            left: 109,
            top: 258,
            opacity: captions * (1 - leaveSetting),
            translate: "0 " + (24 * (1 - captions) - 28 * leaveSetting) + "px",
          }}
        >
          <h2 className="nf-title" style={{ fontSize: 104 }}>
            换教室了？
          </h2>
          <div className="nf-note" style={{ marginTop: 29, width: 745 }}>
            开启邮件通知，课表同步时发现的变化
            <br />
            会发到你的邮箱。
          </div>
        </div>
        <div
          ref={ref}
          className="nf-sheet"
          style={{
            position: "absolute",
            left: setting.x,
            top: setting.y,
            width: 753,
            padding: "12px 32px",
            opacity: captions * (1 - leaveSetting),
          }}
        >
          <ProductUi width={388} zoom={1.75}>
            <NotificationSetting enabled={clicked} />
          </ProductUi>
        </div>
        <Pointer
          clickAt={(45 + leadIn) / 30}
          style={{
            left: mix(cursor.x - 85, cursor.x, progress(f, 21, 45)),
            top: mix(cursor.y + 95, cursor.y, progress(f, 21, 45)),
            opacity: progress(f, 17, 26) * (1 - progress(f, 59, 72)),
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 938,
            top: 120,
            width: 846,
            height: 810,
            opacity: 1 - withdraw,
            translate: `${32 * withdraw}px 0`,
          }}
        >
          <div
            ref={letter.ref}
            className="nf-mail-letter"
            style={{
              top: mix(250, 36, open),
              height: 649,
              opacity: progress(f, 98, 120) * (1 - progress(f, 144, 162)),
            }}
          >
            <ProductUi width={580} zoom={1.39}>
              <EmailUi />
            </ProductUi>
          </div>
          {f >= 144 && letter.box.w > 0 && (
            <div
              className="nf-sheet"
              style={{
                position: "absolute",
                left: mix(18 + letter.box.x, -50, focus),
                top: mix(36 + letter.box.y, 222, focus),
                width: comparisonWidth,
                opacity: progress(f, 144, 151),
              }}
            >
              <ProductUi
                width={letter.box.w / 1.39}
                zoom={comparisonWidth / (letter.box.w / 1.39)}
              >
                <EmailUi comparison />
              </ProductUi>
            </div>
          )}
        </div>
        {f > 107 && (
          <>
            <h2
              className="nf-title"
              style={{
                position: "absolute",
                left: 111,
                top: 248,
                fontSize: 77,
                opacity: proof * (1 - withdraw),
                translate: `0 ${-18 * withdraw}px`,
              }}
            >
              {f < 165 ? "原来的教室" : f < 187 ? "教室变更" : "这次换到"}
            </h2>
            <DoorPlate
              room={featuredCourse.exampleRoom}
              previous={featuredCourse.room}
              change={progress(f, 165, 191)}
              formation={formation}
              style={{ left: 110, top: 300, opacity: proof }}
            />
            <div
              className="nf-note"
              style={{
                position: "absolute",
                left: 121,
                top: 712,
                opacity: proof * (1 - withdraw),
                translate: `0 ${12 * withdraw}px`,
              }}
            >
              还是周一 {featuredCourse.start} 上课。
            </div>
          </>
        )}
        <div
          className="nf-floor"
          style={{ opacity: captions * (1 - withdraw) }}
        >
          <span>{featuredCourse.name} · 地点调整</span>
          <span>11 月 9 日，星期一</span>
        </div>
      </AbsoluteFill>
      <CourseEnvelope frame={leadIn ? f : Math.max(f, 12)} />
    </Film>
  );
}
