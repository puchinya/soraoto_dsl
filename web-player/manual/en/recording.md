# Record

Record a microphone or an audio interface while the song plays. The result is an ordinary clip that you can [edit](audio-clips.md#arrange).

Recording uses a [linear track](audio-clips.md#linear), which has audio over the whole song. You can record one track at a time.

> [!TIP]
> Use headphones, so that the microphone does not pick up the song.

## Get ready {#prepare}

1. Press **R** (**Record enable**) under the track. If you do not see it, click **Volume** at the bottom left of the table. When the browser asks for the microphone, allow it.
2. In the editors, open :icon-mic: **Recording settings** and choose the **Input device** and the **Channel**.
3. Sing or play, and watch the **Input level**. Aim for about -12 dB at the loudest place.

![Recording settings: 1 input device, 2 input level, 3 offset of the next recording](../figures/en/record-settings.webp)

Change the level at the microphone or the audio interface. If you see **0 dB clipped**, turn it down, because clipped sound cannot be repaired. Press the sign to clear it.

The input is in use only while **R** is on. Press it again to let go of the microphone.

## Start and stop {#record}

1. Move the playhead to where you want to begin.
2. Press :icon-record: **Record** in the bar at the top, or [[R]].
3. Press it again to stop. [[Space]] and [[Esc]] stop, too.

If no track is ready, **Recording settings** opens first. Check the input, then press again. Without a linear track, you are asked whether to make one.

- With **Count-in of one bar** on, one bar is counted before it begins.
- What was on the track before is silent while you record over it.
- You can still change volume, pan, mute and solo while recording, but not the content of the song.
- Recording stops at the end of the song.
- One [[Mod+Z]] takes a recording back.

## Record several times and choose {#takes}

Recording over earlier sound does not delete it. The new sound becomes a [take](audio-clips.md#takes), and the newest one plays.

With :icon-loop: **Cycle this section** on, the same place repeats, and each time through becomes a take. Then choose the best parts of each.

## Correct the timing {#late}

Because of the equipment, recorded sound may come in a little late against the song. After you stop, correct it with **Recording offset** above the editor.

1. Play the recording with the song.
2. If it sounds late, move it earlier with :icon-add:. If it sounds early, move it later with :icon-less:. Each press moves it by 10 ms. Type a number to set it to the millisecond.

![Three takes of a cycle recording, and the strip that corrects the offset](../figures/en/record-late.webp)

Takes recorded together move together. To move only one, choose **This take only**. The value is also used for the next recording with the same devices.

To show it again after closing it, choose a clip or a take, then **Correct the recording offset** in the :icon-dots: menu.

### Measure the offset {#measure}

**Measure…** in **Recording settings** plays 8 short sounds from the speaker and takes them up with the microphone. It asks before it makes any sound. Take off your headphones and turn the volume down before you begin.

## Hear yourself while recording {#monitor}

Take one side of the headphones off to hear your voice without any delay.

**Input monitoring** sends the input to your headphones. You hear it a little late and without effects. Do not turn it on with speakers, as they would feed back.

## When recording does not work {#trouble}

After you have put it right, press **Try again** in **Recording settings**.

| Message | What to do |
|---|---|
| **The microphone cannot be used** | Allow the microphone with the icon in the address bar or in the settings of the browser. Also check that the system lets the browser use it |
| **No input device was found** | Connect a microphone or an audio interface |
| **The input device could not be opened** | Close other apps that use the microphone |
| “The browser processes the sound…” | Voices and instruments may sound different. Use another browser or input device |
| “The song broke off for a moment…” | The computer could not keep up. The recording is still in time with the song. See [The sound breaks up](dropouts.md) |

### When the tab closed while recording {#left}

The sound is saved on your device while you record. When you open the app again, it says **A recording was left behind**. Choose **Add to the song** or **Save as a file**. The last second or so may be missing.

What you record is not sent anywhere. For songs that you [sync with Google Drive](sync.md), it also goes into your own Drive, like the other files.
