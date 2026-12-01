import { useCurrentFrame } from "remotion";
import { Mail as MailIcon } from "../../../frontend/node_modules/lucide-react";
import { EmailUi, NotificationSetting, ProductUi } from "../product/ProductUi";
import { Pointer } from "../Pointer";
import { DoorPlate, Film, Wall, mix, progress } from "./Film";
import { useAnchor } from "./useAnchor";

function Envelope({ open }: { open: number }) {
  return (
    <div
      className="nf-envelope"
      style={{
        translate: "0 " + 490 * open + "px",
        rotate: mix(-5, 2, open) + "deg",
      }}
    >
      <div className="nf-envelope-back" />
      <div
        className="nf-envelope-flap"
        style={{
          transform: "perspective(800px) rotateX(" + 178 * open + "deg)",
        }}
      />
      <div className="nf-envelope-front">
        <div className="nf-address">
          <MailIcon size={32} />
          <div>
            <strong>CQU Schedule</strong>
            <span>课表变更通知</span>
          </div>
        </div>
        <div className="nf-postage">
          <MailIcon size={49} strokeWidth={1.4} />
        </div>
        <svg aria-hidden className="nf-postmark" viewBox="0 0 150 66">
          <path d="M0 15q25 -12 50 0t50 0t50 0M0 31q25 -12 50 0t50 0t50 0M0 47q25 -12 50 0t50 0t50 0" />
        </svg>
      </div>
    </div>
  );
}

export function Change() {
  const f = useCurrentFrame();
  const { ref, box } = useAnchor('[role="switch"]');
  const letter = useAnchor("table.card");
  const clicked = f >= 45;
  const open = progress(f, 96, 130);
  const proof = progress(f, 110, 136);
  const focus = progress(f, 144, 172);
  const comparisonWidth = mix(letter.box.w, 925, focus);
  const material = progress(f, 228, 253);
  const setting = { x: 113, y: 578 };
  const cursor = {
    x: setting.x + box.x + box.w * 0.55,
    y: setting.y + box.y + box.h * 0.55,
  };
  return (
    <Film>
      <Wall style={{ opacity: material }} />
      <div
        style={{
          position: "absolute",
          left: 113,
          top: 94,
          opacity: 1 - material,
        }}
        className="nf-kicker"
      >
        {f < 120 ? "课表变更通知" : "11 月 9 日 · 电路原理"}
      </div>
      <div
        style={{
          position: "absolute",
          left: 109,
          top: 258,
          opacity: 1 - proof,
          translate: "0 " + -28 * proof + "px",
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
          opacity: 1 - proof,
        }}
      >
        <ProductUi width={388} zoom={1.75}>
          <NotificationSetting enabled={clicked} />
        </ProductUi>
      </div>
      <Pointer
        clickAt={45 / 30}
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
          opacity: 1 - material,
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
        {open < 1 && <Envelope open={open} />}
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
              opacity: proof * (1 - material),
            }}
          >
            {f < 165 ? "原来的教室" : f < 187 ? "教室变更" : "这次换到"}
          </h2>
          <DoorPlate
            room="C205"
            previous="C103"
            change={progress(f, 165, 191)}
            material={material}
            style={{ left: 110, top: 300, opacity: proof }}
          />
          <div
            className="nf-note"
            style={{
              position: "absolute",
              left: 121,
              top: 712,
              opacity: proof * (1 - material),
            }}
          >
            还是周一 14:00 上课。
          </div>
        </>
      )}
      <div className="nf-floor" style={{ opacity: 1 - material }}>
        <span>电路原理 · 地点调整</span>
        <span>示例邮件</span>
      </div>
    </Film>
  );
}
