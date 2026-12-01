import { AbsoluteFill, useCurrentFrame } from "remotion";
import {
  ActionButton,
  Button,
} from "../../../frontend/node_modules/@cqu-moe/ui/dist/index.js";
import {
  CalendarDays,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Plus,
} from "../../../frontend/node_modules/lucide-react";
import { ProductUi } from "../product/ProductUi";
import { Pointer } from "../Pointer";
import { Film, mix, progress } from "./Film";
import { useAnchor } from "./useAnchor";
import { CourseEnvelope } from "./CourseEnvelope";

export function Subscribe({
  leadIn = 0,
  toMail = false,
}: {
  leadIn?: number;
  toMail?: boolean;
}) {
  const f = useCurrentFrame() - leadIn;
  const source = useAnchor("[data-copy-target] button");
  const client = useAnchor("[data-add-target]");
  const copied = f >= 75;
  const added = f >= 135;
  const flight = progress(f, 82, 124);
  const arrive = progress(f, 135, 149);
  const heading = leadIn ? progress(f, -18, 8) : 1;
  const sourceIn = leadIn ? progress(f, -25, 0) : 1;
  const clientIn = leadIn ? progress(f, -5, 25) : 1;
  const reading = toMail ? 1 - progress(f, 168, 191) : 1;
  const clientOut = toMail ? progress(f, 177, 202) : 0;
  const left = { x: 112, y: 431 };
  const right = { x: 1044, y: 391 };
  const copyPoint = {
    x: left.x + source.box.x + source.box.w * 0.63,
    y: left.y + source.box.y + source.box.h * 0.61,
  };
  const addPoint = {
    x: right.x + client.box.x + client.box.w * 0.64,
    y: right.y + client.box.y + client.box.h * 0.53,
  };
  const moveIn = progress(f, 40, 75);
  const follow = progress(f, 90, 135);
  const camera = 1 + 0.1 * (moveIn - flight);
  const pivot = mix(730, 1420, follow);
  return (
    <Film
      style={{
        background: "#153d6a",
        color: "#fffdf4",
      }}
    >
      <div className="nf-blue-grid" />
      <div
        style={{
          position: "absolute",
          left: 112,
          top: 117,
          opacity: heading * reading,
          translate: "0 " + (32 * (1 - heading) - 18 * (1 - reading)) + "px",
        }}
      >
        <div className="nf-kicker" style={{ color: "#dce8ef" }}>
          日历订阅
        </div>
        <h2 className="nf-title" style={{ fontSize: 104, marginTop: 23 }}>
          把课表放进自己的日历。
        </h2>
      </div>
      <AbsoluteFill
        style={{ transformOrigin: pivot + "px 608px", scale: camera }}
      >
        <div
          ref={source.ref}
          className="nf-source"
          style={{ left: left.x, top: left.y, opacity: sourceIn * reading }}
        >
          <div className="nf-source-bar">
            CQU Schedule <span>/</span> 我的订阅
          </div>
          <ProductUi width={476} zoom={1.54}>
            <div style={{ padding: "25px 24px 26px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <CalendarDays
                  data-subscription-icon
                  size={22}
                  style={{ opacity: leadIn ? progress(f, 15, 20) : 1 }}
                />
                <span className="dash-badge">全部</span>
                <strong style={{ fontSize: 19 }}>我的全部课表</strong>
              </div>
              <div
                style={{
                  color: "var(--muted-foreground)",
                  fontSize: 14,
                  margin: "9px 0 23px",
                }}
              >
                2026–2027 学年秋季学期
              </div>
              <div className="nf-product-actions">
                <Button>
                  <ExternalLink />
                  查看课表
                </Button>
                <span data-copy-target>
                  <ActionButton
                    variant="outline"
                    idleIcon={Copy}
                    state={copied ? "success" : "idle"}
                    labels={{
                      idle: "复制链接",
                      loading: "复制中",
                      success: "已复制",
                      error: "复制失败",
                    }}
                  />
                </span>
              </div>
            </div>
          </ProductUi>
        </div>
        <div
          className="nf-transfer-line"
          aria-hidden
          style={{ opacity: clientIn * reading }}
        >
          <svg viewBox="0 0 240 80">
            <path d="M0 44h202m-17-14 17 14-17 14" />
          </svg>
        </div>
        <div
          ref={client.ref}
          className="nf-client"
          style={{
            left: right.x,
            top: right.y,
            opacity: clientIn * (1 - clientOut),
            translate: 72 * (1 - clientIn) + "px " + 28 * clientOut + "px",
          }}
        >
          <div className="nf-client-bar">
            <CalendarDays size={30} /> 日历 <span>客户端示意</span>
          </div>
          <div
            className="nf-client-form"
            style={{
              opacity: 1 - arrive,
            }}
          >
            <div style={{ fontWeight: 680, fontSize: 38 }}>添加订阅日历</div>
            <div className="nf-link-field">
              <Link2 size={27} />
              {f >= 118 ? "…/calendar.ics" : "日历地址"}
            </div>
            <div data-add-target className="nf-add">
              <Plus size={25} /> 添加订阅
            </div>
          </div>
          {added && (
            <div
              className="nf-client-result"
              style={{
                opacity: arrive,
                minHeight: 170,
                translate: "0 " + mix(33, 0, arrive) + "px",
              }}
            >
              <div className="nf-day">
                <span>11 月</span>
                <b>09</b>
                <span>星期一</span>
              </div>
            </div>
          )}
        </div>
        {f >= 78 && f < 128 && (
          <div
            className="nf-file-token"
            style={{
              left: mix(copyPoint.x - 85, right.x + 170, flight),
              top:
                mix(copyPoint.y - 34, right.y + 158, flight) -
                118 * Math.sin(flight * Math.PI),
              rotate: mix(-8, 4, flight) + "deg",
              opacity: progress(f, 78, 85) * (1 - progress(f, 119, 128)),
            }}
          >
            <Link2 size={26} /> calendar.ics
          </div>
        )}
        <Pointer
          clickAt={(leadIn + (f < 105 ? 75 : 135)) / 30}
          style={{
            left: mix(
              mix(copyPoint.x - 126, copyPoint.x, moveIn),
              addPoint.x,
              follow,
            ),
            top:
              mix(
                mix(copyPoint.y + 140, copyPoint.y, moveIn),
                addPoint.y,
                follow,
              ) -
              32 * Math.sin(follow * Math.PI),
            opacity: progress(f, 37, 48) * (1 - progress(f, 147, 160)),
          }}
        />
      </AbsoluteFill>
      {added && !toMail && <CourseEnvelope frame={Math.min(f - 195, -30)} />}
      <div className="nf-blue-foot" style={{ opacity: clientIn * reading }}>
        {added ? (
          <>
            <Check size={26} /> 已添加「我的全部课表」
          </>
        ) : (
          "在日历客户端中粘贴订阅地址"
        )}
      </div>
    </Film>
  );
}
