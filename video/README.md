# CQU Schedule · 下一节课，在哪上？

30 秒产品短片，1920 × 1080，30 fps。跟着周一上午的高等数学，从第一教学楼 D1246 的门牌找到周课表里的那一格，把它订进自己的日历，再从一封调课示例邮件读到新教室 D1144。配乐采用 ElevenLabs Music v2 生成的 B 版纯音乐，也可以静音观看。

## 预览和导出

从仓库根目录安装锁定的前端组件和视频依赖。

```sh
pnpm --dir frontend install --frozen-lockfile
cd video
pnpm install --frozen-lockfile
pnpm run prepare:ui
pnpm run dev --no-open --port=3038
```

在 [Remotion Studio](http://localhost:3038/ScheduleIntro) 可以逐帧查看主片。四段镜头各有独立时间线，最初的介绍片及其配乐可在 [Original](http://localhost:3038/ScheduleIntroOriginal) 中对照。

```sh
pnpm run lint
pnpm run check
pnpm run render
```

成片在 `out/cqu-schedule-intro.mp4`，独立封面在 `out/cqu-schedule-intro-cover.png`。导出脚本使用项目锁定的 Chrome Headless Shell，首次运行会下载浏览器。封面和验证步骤需要本机有 `ffmpeg` 与 `ffprobe`。封面直接取自成片最后一帧，封装后会核对音视频数据。导出目录由 Git 忽略。

## 分镜

| 时间 | 画面与动作 |
| --- | --- |
| 0–4 秒 | 蓝色教学楼门牌由近拉远，落进周一 10:30 的高等数学日程格。落点由日历元素的位置决定。 |
| 4–9 秒 | 点击高等数学，详情卡从课程格向右展开，显示 10:30–12:10 和 D1246，随后收回原格。 |
| 9–10.7 秒 | 整张周课表从纸面抬起，缩成「我的全部课表」旁的日历图标。落点取自订阅卡上的实际图标。 |
| 10.7–15.6 秒 | 在订阅卡中复制链接，添加到日历客户端。11 月 9 日的日程里出现高等数学和教室 D1246。 |
| 15.6–17 秒 | 这条日程从客户端浮起，展开纸面，沿折痕合成通知信封。 |
| 17–25 秒 | 信封打开，调课邮件中的「原安排／调整后」放大。D1246 中的 2 和 6 向上滚出，1 和 4 从下方进入同一字位。邮件和说明退场后，D1144 下方的蓝线展开成门牌，蓝底经过的笔画逐渐显为白色。 |
| 25–30 秒 | 新教室的门牌向右移出画面，露出 CQU Schedule 标志、中文片名和网址。第 27 秒，片名随和弦居中定格，停留至片末。末帧用作封面。 |

周课表收入图标的镜头参考了 Lieflat 示范片中甘特图缩成导出卡片的段落，以及 Lens 10「Shrink into」。日程折成信封借鉴了 Lens 09「Carry / morph」，让上一镜的物件在下一镜里承担新的作用。门牌、纸张、镜头与声音均为本片制作。[参考仓库与示范片](https://github.com/larashero3-dotcom/lieflat-code-video)

## 界面和声音

- `src/next-class/NextClass.tsx` 是主时间线。动作按 120 BPM 编排，每拍 15 帧，帧号从零开始。复制、添加订阅、开启通知与教室换号分别落在第 375、435、540 和 660 帧。
- 周课表使用仓库锁定的 FullCalendar 和产品事件样式。详情、复制按钮、开关与邮件复用现有视频适配及项目设计组件。邮件正文和对照表由 `src/services/schedule-email.ts` 的真实模板生成。
- 周课表、日程和邮件共用 `src/product/timetable.ts` 中的演示安排。课程时间沿用学校节次，教室采用虎溪校园的编号格式。右侧日历客户端是操作示意，实际订阅按客户端自己的频率刷新。变更通知来自开启通知后课表同步发现的调整。
- `src/next-class/fonts/` 随片附带 Inter 和 Noto Sans SC 字体子集及 OFL 授权。门牌、文字与界面均由浏览器按输出尺寸绘制。
- `audio/next-class/` 保存选定的 B 版原曲，以及分别为门牌轻碰、添加订阅和开信封生成的三条 ElevenLabs 拟音。门牌的主碰声落在第 4 秒，订阅轻点落在第 14.5 秒，抽信纸的声音从第 19.7 秒开始。
- 音乐沿用试听时的 −4.14 dB 音量，在最后一句前多留六拍。片名在第 27 秒定格，和弦继续衰减到片尾。运行 `python3 scripts/next-class-score.py` 可用 FFmpeg 和 NumPy 从原始素材重建 `public/next-class.wav`。预览和导出直接使用此立体声混音。

## 验证成片

`pnpm run check` 从编译后的 `ScheduleIntro` 渲染关键帧，保存在 `out/check/`。`pnpm run render` 会生成封面、解码成片，并用独立渲染的 PNG 逐帧核对画面。结果写入 MP4 同目录的 `.check.json`。前端 CI 另行核对生成的产品素材，并用 `pnpm run check:video out/ci-calendar.mp4 249 135` 验证从第 135 帧开始的 249 帧。
