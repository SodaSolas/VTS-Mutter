# VTS-Mutter

VTube Studio 插件。听某个应用或麦克风里的人声，让模型跟着对口型。

选应用的方式和 OBS 的“应用音频捕获”一样，只听选中的那一个，不需要虚拟声卡。

需要 Windows 10 2004 以上和 Node.js 22 以上，不用另外安装别的。判断人声和口型的两个小模型都已经带上，在本机运行，声音不会上传。

## 使用

1. 点仓库页面上的 Code → Download ZIP，解压到一个文件夹。
2. 在 VTube Studio 设置里打开插件 API，默认端口 8001。
3. 双击 `start.bat`，浏览器会打开 `http://localhost:8790`。
4. 第一次连接时，在 VTube Studio 的弹窗里点“允许”。
5. 在左边选一个应用、麦克风，或整台电脑的声音。

一般不用改模型设置：插件会写 `MouthOpen` 和 `MouthSmile`，也会写 `VoiceA`、`VoiceVolumePlusMouthOpen` 这些麦克风口型参数，模型的嘴用哪一套都能动。

没人说话时，插件会松手，嘴交还给面捕。应用关掉后会等它再次打开，自动接上。

嘴的动作按真人说话的节奏来：字与字之间只收小，停顿时才合上。

**直播或录像时**，嘴会比声音晚一点，实测约 0.18 秒。在 OBS 的“高级音频属性”里，把这个应用的“同步偏移”调到 150 毫秒左右，声音和嘴就对上了。

| 设置 | 作用 |
| --- | --- |
| 张嘴幅度 | 整体张得更大或更小。音量会自动适应，声音大小不用管 |
| 嘴角变化 | “衣”咧嘴、“乌”收圆的程度。`MouthSmile` 还连着笑眼或腮红的模型，觉得表情太多就调小 |
| 忽略小声 | 低于这个音量的声音不理会 |

## 限制

- 主要为说话设计。和弦、鼓点、键盘声一般不会让嘴动，但单独的乐器旋律有时会被当成人声，带伴奏的歌效果会打折。
- b、p、m 有一部分认不出来，这时嘴只会收小，不一定闭紧。
- 单独拖长的“鹅”“屋”容易认成“喔”，连着说话时好一些。
- 几个人同时说话时分不出是谁。
- 有些应用由另一个应用启动，又没有自己的窗口，这时会算在启动它的那个应用名下。
- 和别的插件同时写嘴部参数时，VTube Studio 只认先写的那个，界面上会提示。
- 已经在用 VTube Studio 自带的麦克风口型时，二选一就好。

设置在 `data/config.json`，授权令牌在 `data/token.txt`，不要把令牌发给别人。

## 开发

- `npm test` 运行测试，不出声，也不碰麦克风。
- `npm run demo` 用模拟的 VTube Studio 和合成人声看界面。
- `npm run score` 用 Windows 自带的中文语音念单字，给韵母识别打分。单字比连着说话难认，改动前后对比着看就行。

`native/capture.cs` 抓声音，首次启动时用 Windows 自带的编译器编译。`lib/voice.mjs` 用 [Silero VAD](https://github.com/snakers4/silero-vad) 判断有没有人在说话，`lib/analyzer.mjs` 算出频谱和音高，`lib/lips.mjs` 用一个小网络判断嘴在发哪个韵母，`lib/mouth.mjs` 把结果变成嘴的动作，`lib/runtime.mjs` 把它们和 VTube Studio 接起来。`public/mouth.js` 画界面上的那张嘴，只影响显示。

`lib/lips.bin` 是这个网络的参数，用 [FLEURS](https://huggingface.co/datasets/google/fleurs) 的中文真人朗读录音（CC BY 4.0，Google）训练，约 7 小时。拿没参与训练的句子考，连着说话时韵母认对 74%～78%。考题里的人和录音设备可能在训练里出现过，换成陌生的人和麦克风会低一些。每个音的起止时间是自动对齐的，不是人工标的，所以成绩本身也有误差。

`vendor/` 里的模型和运行库都是 MIT 许可，见 `vendor/LICENSES.txt`。

## 作者

[Saisaki](https://github.com/SodaSolas)
