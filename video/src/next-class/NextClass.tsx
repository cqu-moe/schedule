import { Audio } from "@remotion/media";
import { useRef } from "react";
import { AbsoluteFill, Sequence, staticFile, useVideoConfig } from "remotion";
import { Week } from "./Week";
import { Subscribe } from "./Subscribe";
import { Change } from "./Change";
import { Close } from "./Close";
import "./subscribe.css";
import "./mail.css";

export function NextClass() {
  const { fps } = useVideoConfig();
  const canvas = useRef<HTMLDivElement>(null);
  return (
    <AbsoluteFill ref={canvas}>
      <Audio
        name="B 版配乐与动作拟音"
        src={staticFile("next-class.wav")}
        premountFor={fps}
      />
      <Sequence
        name="门牌与周课表"
        durationInFrames={321}
        style={{ zIndex: 2 }}
        premountFor={fps}
      >
        <Week canvas={canvas} />
      </Sequence>
      <Sequence
        name="周课表收入订阅卡"
        from={255}
        durationInFrames={255}
        style={{ zIndex: 1 }}
        premountFor={fps}
      >
        <Subscribe leadIn={45} toMail />
      </Sequence>
      <Sequence
        name="日程折成通知信封"
        from={435}
        durationInFrames={315}
        style={{ zIndex: 3 }}
        premountFor={fps}
      >
        <Change leadIn={60} />
      </Sequence>
      <Sequence
        name="回到教室门前"
        from={750}
        durationInFrames={150}
        premountFor={fps}
      >
        <Close />
      </Sequence>
    </AbsoluteFill>
  );
}
