# VTS-Mutter

VTube Studio 插件。听某个应用或麦克风里的人声，让模型跟着对口型。

选应用的方式和 OBS 的“应用音频捕获”一样，只听选中的那一个，不需要虚拟声卡。

需要 Windows 10 2004 以上和 Node.js 22 以上，没有其他依赖。

## 使用

1. 在 VTube Studio 设置里打开插件 API，默认端口 8001。
2. 双击 `start.bat`，浏览器会打开 `http://localhost:8790`。
3. 第一次连接时，在 VTube Studio 的弹窗里点“允许”。
4. 在左边选一个应用、麦克风，或整台电脑的声音。

一般不用改模型设置：插件会写 `MouthOpen` 和 `MouthSmile`，也会写 `VoiceA`、`VoiceVolumePlusMouthOpen` 这些麦克风口型参数，模型的嘴用哪一套都能动。

没人说话时，插件会松手，嘴交还给面捕。应用关掉后会等它再次打开，自动接上。

| 设置 | 作用 |
| --- | --- |
| 张嘴幅度 | 整体张得更大或更小。音量会自动适应，声音大小不用管 |
| 嘴角变化 | “衣”咧嘴、“乌”收圆的程度。`MouthSmile` 还连着笑眼或腮红的模型，觉得表情太多就调小 |
| 忽略小声 | 低于这个音量的声音不理会 |

## 限制

- 带伴奏的歌效果会打折。插件会压低左右两侧的乐器，但居中的主奏乐器和单声道的伴奏仍可能被当成人声。干声、说话、语音通话最合适。
- 几个人同时说话时分不出是谁。
- 有些应用由另一个应用启动，又没有自己的窗口，这时会算在启动它的那个应用名下。
- 和别的插件同时写嘴部参数时，VTube Studio 只认先写的那个，界面上会提示。
- 已经在用 VTube Studio 自带的麦克风口型时，二选一就好。

设置在 `data/config.json`，授权令牌在 `data/token.txt`，不要把令牌发给别人。

## 开发

- `npm test` 运行测试，不出声，也不碰麦克风。
- `npm run demo` 用模拟的 VTube Studio 和合成人声看界面。
- `npm run score` 用 Windows 自带的中文语音给韵母识别打分。

`native/capture.cs` 抓声音，首次启动时用 Windows 自带的编译器编译。`lib/analyzer.mjs` 判断是不是人声、是哪个韵母，`lib/mouth.mjs` 把结果变成嘴的动作，`lib/runtime.mjs` 把它们和 VTube Studio 接起来。

## 作者

[Saisaki](https://github.com/SodaSolas)
