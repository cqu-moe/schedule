import { Audio } from "@remotion/media";
import { Series, staticFile, useVideoConfig } from "remotion";
import { Week } from "./Week";
import { Subscribe } from "./Subscribe";
import { Change } from "./Change";
import { Close } from "./Close";
import "./subscribe.css";
import "./mail.css";

export function NextClass() {
  const { fps } = useVideoConfig();
  return (
    <>
      <Audio src={staticFile("next-class.wav")} premountFor={fps} />
      <Series>
        <Series.Sequence
          name="门牌落入周课表"
          durationInFrames={300}
          premountFor={fps}
        >
          <Week />
        </Series.Sequence>
        <Series.Sequence
          name="将订阅带到日历"
          offset={-12}
          durationInFrames={207}
          premountFor={fps}
        >
          <Subscribe leadIn={12} />
        </Series.Sequence>
        <Series.Sequence
          name="邮件里的新教室"
          durationInFrames={255}
          premountFor={fps}
        >
          <Change />
        </Series.Sequence>
        <Series.Sequence
          name="回到教室门前"
          durationInFrames={150}
          premountFor={fps}
        >
          <Close />
        </Series.Sequence>
      </Series>
    </>
  );
}
