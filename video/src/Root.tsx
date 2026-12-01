import { MyComposition } from "./Composition";
import { Composition, Folder } from "remotion";
import { AccountScene } from "./AccountScene";
import { CalendarScene } from "./CalendarScene";
import { SubscribeScene } from "./SubscribeScene";
import { MailScene } from "./MailScene";
import { ClosingScene } from "./ClosingScene";
import { NextClass } from "./next-class/NextClass";
import { Week } from "./next-class/Week";
import { Subscribe } from "./next-class/Subscribe";
import { Change } from "./next-class/Change";
import { Close } from "./next-class/Close";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ScheduleIntro"
        component={NextClass}
        durationInFrames={900}
        fps={30}
        width={1920}
        height={1080}
      />
      <Folder name="Scenes">
        <Composition
          id="RoomToWeek"
          component={Week}
          durationInFrames={300}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="CopyToCalendar"
          component={Subscribe}
          durationInFrames={195}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="RoomChange"
          component={Change}
          durationInFrames={255}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="NewDoor"
          component={Close}
          durationInFrames={150}
          fps={30}
          width={1920}
          height={1080}
        />
      </Folder>
      <Folder name="Original">
        <MyComposition />
        <Composition
          id="Account"
          component={AccountScene}
          durationInFrames={159}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="Calendar"
          component={CalendarScene}
          durationInFrames={249}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="Subscribe"
          component={SubscribeScene}
          durationInFrames={204}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="Mail"
          component={MailScene}
          durationInFrames={264}
          fps={30}
          width={1920}
          height={1080}
        />
        <Composition
          id="Closing"
          component={ClosingScene}
          durationInFrames={120}
          fps={30}
          width={1920}
          height={1080}
        />
      </Folder>
    </>
  );
};
