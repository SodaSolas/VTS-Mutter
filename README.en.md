<img src="docs/icon.png" width="96" alt="">

# VTS-Mutter

[中文](README.md) | English

A VTube Studio plugin. It listens to the voice in one app or a microphone and lip-syncs your model to it.

Choosing an app works like Application Audio Capture in OBS: it hears only the app you pick, with no virtual audio cable.

You need 64-bit Windows 10 version 2004 or later. The two small models that detect speech and mouth shapes are included and run on your computer. No audio is uploaded.

The app and its installer come in English and Chinese. The first time you open it, it follows your Windows language. The **中文** / **English** button in the top left switches at any time. Mouth shapes were trained on Mandarin speech, and other languages haven't been tested.

![The VTS-Mutter interface and several mouth shapes](docs/preview.png)

## Getting started

1. Download `VTS-Mutter-Setup` from [Releases](https://github.com/SodaSolas/VTS-Mutter/releases) and double-click it to install. You don't need to install Node.js.
2. In VTube Studio's settings, turn on the plugin API. The default port is 8001.
3. Open VTS-Mutter. Your browser shows `http://localhost:8790`. The first time it connects, click Allow in VTube Studio.
4. On the left, choose a microphone, an app, or all sound from the computer.

The installer is signed with a self-signed certificate (`CN=Saisaki`), which Windows doesn't recognise. If you see "Windows protected your PC", click "More info", then "Run anyway". While the plugin is running, its icon is in the system tray; right-click it to quit.

The plugin checks GitHub for a new version at startup and every 12 hours. It only tells you about it, and downloads nothing until you click **Update**. To stop the checks, turn off **Check for new versions automatically** at the bottom of the page.

If you'd rather not install it, install Node.js 22 or later, download the code (Code → Download ZIP), unzip it and double-click `start.bat`. It works the same way.

You usually don't need to change your model's settings. The plugin writes `MouthOpen` and `MouthSmile`, as well as microphone lip-sync parameters such as `VoiceA` and `VoiceVolumePlusMouthOpen`, so the mouth moves whichever set your model uses.

When nobody is speaking, the plugin lets go and face tracking controls the mouth again. If the app you chose closes, the plugin waits for it to open again and reconnects by itself.

The mouth follows the rhythm of natural speech: it only narrows between syllables and closes at pauses.

**When streaming or recording**, the mouth is slightly behind the sound, about 0.18 seconds when measured. In OBS, open Advanced Audio Properties and set that app's Sync Offset to about 150 ms to line them up. To keep the mouth closer to the sound, set **Mouth response** to **Faster** and take about 30 ms off the offset. The mouth parameters in VTube Studio's model settings have their own smoothing, and lowering it also reduces the delay.

| Setting | What it does |
| --- | --- |
| Mouth opening | Makes the mouth open more or less overall. It adapts to volume by itself, so loudness doesn't matter |
| Mouth corners | How far the mouth widens for "ee" and rounds for "oo". Turn it down if `MouthSmile` also drives smiling eyes or blush on your model and the expression is too strong |
| Vowel calibration | Off by default. Turn it up if Chinese synthetic voices saying 屋, 书, 鹅 or 车 often get the mouth shape for 喔 (o). Turn it down if 喔 itself gets worse. It only adjusts the probabilities of vowels that are easily confused, with no retraining |
| Mouth response | Steadier is the default. With Faster, the mouth closes about 0.08 seconds sooner, opens about 0.02 seconds sooner and runs about 0.03 seconds ahead of Steadier on average over long sentences, with choppier movement. It doesn't change how speech is detected |
| Ignore quiet sound | Sounds below this volume are ignored |

## Personal calibration

The page offers this the first time you open it. You can skip it and do it later with **Personal calibration**. Choose the microphone you normally use and, somewhere quiet, read each prompt at your usual volume, then click **Next**. The prompts are Mandarin words in Chinese characters, whichever language the app is in, so you need to be able to read them. To calibrate a synthetic voice, first choose its app on the left, then have it read the prompts. The source you start with stays selected as the current input.

The first round estimates the model's bias for each vowel from seven groups of sounds. The second round checks the result with different prompts. The progress bar only shows that enough speech was heard; it doesn't check what you said. If you misread something, click **Read this group again**. The option to apply the calibration appears only if, on the second round, average vowel accuracy was above 30% before calibration, doesn't drop after it, and log loss improves by more than 0.005. The result describes this one reading, not accuracy in everyday speech.

Only one personal calibration is kept, and a new one replaces it only when you click **Apply calibration**. It is tied to the microphone's device ID, the app's program name or whole-computer audio, so it can't tell apart different speakers on the same source. While it is on, it is used instead of the general vowel calibration. Your readings are processed in memory and never saved as recordings. **Delete calibration** removes the calibration from your computer.

## If something goes wrong

At the bottom of the page, click **Export log** and send the text file to the author, or post it in [Issues](https://github.com/SodaSolas/VTS-Mutter/issues) (which are public). It contains your Windows version, microphone names, the app you chose, model name, settings, the volume and mouth shape for each of the last 120 seconds, and the times when Windows reported a break in the sound (`audio-gap`). Audio, window titles, your authorization token and your Windows user name are left out, and the plugin never uploads the log itself. If the page won't open, the log is in `data/log.txt` in the install folder.

## Limitations

- It is designed mainly for speech. Chords, drums and typing usually don't move the mouth, but a solo instrumental melody is sometimes taken for a voice, and songs with backing music work less well.
- Some b, p and m sounds are missed. The mouth then narrows but may not close fully.
- A long 鹅 or 屋 on its own is easily taken for 喔. Connected speech works better.
- When several people talk at once, it can't tell who is who.
- Some apps are started by another app and have no window of their own. They are listed under the app that started them.
- If another plugin writes the mouth parameters at the same time, VTube Studio only accepts whichever came first. The page tells you when this happens.
- If you already use VTube Studio's own microphone lip sync, use one or the other.

Settings are in `data/config.json` and the authorization token is in `data/token.txt`. Don't share the token.

## Development

- `npm test` runs the tests. It makes no sound and doesn't use the microphone.
- `npm run demo` shows the interface with a simulated VTube Studio and a synthetic voice.
- `npm run setup` builds the installer into `dist/` (needs Inno Setup 6). It is signed if the Windows certificate store has a `CN=Saisaki` code-signing certificate, and left unsigned otherwise. When publishing, use `v` plus the version number as the tag and upload `update.json` together with the installer; without it, older versions won't see the update.
- `npm run score` has Windows' built-in Chinese voice read single characters and measures accuracy with calibration off and at 100%. The original 23 characters and 21 held-out ones are scored separately. Results on synthetic single characters don't represent real connected speech.

`native/capture.cs` captures audio and is compiled with Windows' built-in compiler on first run. `lib/voice.mjs` detects speech with [Silero VAD](https://github.com/snakers4/silero-vad), `lib/analyzer.mjs` computes the spectrum and pitch, `lib/lips.mjs` uses a small network to tell which vowel the mouth is making, `lib/mouth.mjs` turns that into mouth movement, and `lib/runtime.mjs` connects it all to VTube Studio. `public/mouth.js` only draws the mouth on the page.

`lib/lips.bin` holds that network's weights, trained on about 7 hours of Mandarin read speech from [FLEURS](https://huggingface.co/datasets/google/fleurs) (CC BY 4.0, Google). On sentences not used in training, it gets 74% to 78% of vowels right in connected speech. The speakers and equipment in the test may also appear in the training data, so expect somewhat lower accuracy with new people and microphones. Sound timings were aligned automatically rather than by hand, so the scores themselves have some error.

English text for the page is in `public/en.js`; the tests fail if a sentence is missing there.

The models and libraries in `vendor/` are MIT licensed; see `vendor/LICENSES.txt`.

## Author

[Saisaki](https://github.com/SodaSolas)
