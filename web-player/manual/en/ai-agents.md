# Let an AI agent help with a song

In a browser with WebMCP, the AI agent that you use can read the open song, examine its sound and change it.

## See if you can use it {#check}

WebMCP is a new way for a page to offer its functions to an AI agent. You need a browser that supports it and an AI agent that works in that browser. Without them, nothing about Soraoto changes. Soraoto has no AI of its own.

## Browsers that support it {#browsers}

This is the state in December 2026. WebMCP is new, so it may change.

| Browser | State |
|---|---|
| Chrome 149 or later | Works as a feature on trial. The public site of Soraoto needs no setting |
| The browser inside the ChatGPT desktop app | Supported. ChatGPT calls it “site tools”, and it depends on your account |
| Edge 150 or later | On trial. Not tested with Soraoto |
| Firefox, Safari | Not supported |

In Chrome, you also need an AI agent that can use WebMCP tools. In the ChatGPT app, ChatGPT is that agent. With Soraoto, we have only tested that the tools can be called in Chrome.

For the latest state, see the pages of [Chrome](https://developer.chrome.com/docs/ai/webmcp) and [ChatGPT](https://help.openai.com/en/articles/20001423-using-site-tools-in-the-chatgpt-desktop-app).

## Ask for something {#ask}

1. Open a song.
2. Tell the AI agent of the browser what you want.

For example, you can ask:

- “Make an 8-bar verse with drums and bass”
- “Make the drums of the chorus more intense”
- “Correct the errors in this song”
- “Look for bars that are not full and notes that are too short”
- “Check whether the chorus sounds muddy, and fix it”
- “Check whether the melody of the chorus is too much like the verse”
- “Try a few sounds for the bass and choose one”
- “Make a song like the opening of an anime”
- “Find a guitar sound for the backing of a rock song”
- “Let VOICEVOX of the sound server sing these lyrics”

How good the song is, how correct its source is and how long it takes depend greatly on the AI model that the agent uses. If you do not like the results, try another model, too.

When the agent changes the song, the bottom of the screen says so.

## Let it examine the sound {#evaluate}

The agent can make the sound of the whole song without playing it aloud. It then gets numbers for the loudness, the balance of low and high sounds, the stereo width, tracks that get in each other's way, and more. After a change, it can compare the new sound with the old one. An AI that can hear also listens to parts of the song.

It can examine the melody and the arrangement, too: shapes of notes that come again, where phrases end, where notes outside of a chord go, tracks in the same range, and how the sections build up. It names the bars. The ends of phrases and the like are guessed from the notes and are not mistakes.

It can also look at the effects of a track one by one. Ask for it like this: “Find out which effect of the vocal makes it sound muddy.”

It can also estimate how clearly the words come through. Ask for it like this: “Check whether the other tracks cover the words in the chorus.” It looks for weak consonants and for places where other tracks cover the voice. This is an estimate from the sound and does not promise that people understand the words. Consonants are only examined in Japanese lyrics written in kana.

With a singing instrument that tells its phonemes, such as [DiffSinger](diffsinger.md) or VOICEVOX, it can also see which sounds were sung, and when. Ask for it like this: “Check that the words are read correctly.” It finds words that could not be read and stayed silent, and words with another reading.

It can examine a singing voice note by note, too: how far the pitch is from the written one, when each note begins to sing, breaks, vibrato, and uneven volume. After a change it measures again. Ask for it like this: “Check the pitch of the vocal in the chorus and fix what stands out.” The pitch cannot be measured on tracks that play chords, or in voices without a clear pitch, such as a whisper.

- While the sound is made, the bottom of the screen shows how far it is. Press **Stop** to end it.
- You can edit the song meanwhile. When you start to play or export it, the work of the agent stops.
- The sound stays in the browser of this device only while the song is open. It is gone when you close the song.
- The agent can also make the sound of a change before it changes the song, and compare. Your open song stays as it is meanwhile.
- The voices of a [sound server](sound-server.md) may differ a little each time, even for the same song. The agent can make the sound once more to tell this from the effect of a change.
- For the same bars of the same song, the sound that was made before is used again. A song with instruments of a sound server is made anew each time, as nobody can tell whether it would still sound the same. The agent is told which of the two happened. It is not told whether an instrument itself used an earlier voice again.
- The agent can also compare sections. Ask for it like this: “How does the melody of the chorus differ from the verse?” It gets the values of the chorus and the difference to the verse apart from each other, and sees which tracks do not play in one of them.
- The numbers are no marks for good or bad. If you do not like a change, undo it.

## Answer its questions {#answer}

When something is a matter of taste, the agent may ask you on the screen. The question appears at the bottom right, and you can go on editing the song.

1. If there are sounds to compare, press :icon-play: **Play**. The same bars play again and again.
2. Press the buttons A and B to change between the sounds. They change at the same position.
3. Choose the better one, or **About the same**. If you have a reason or a wish, write it in **Comment**.
4. Press **Answer**.

- “The loudness is matched” means that the louder sound was made softer, so that a difference in loudness does not mislead you.
- The song stops while you compare.
- To answer later, press **Fold away**. **Open** at the bottom of the screen brings the question back.
- If you do not want to answer, press **Do not answer**.
- If you see “Tell the agent that you have answered”, tell the agent so. It has stopped waiting.
- The agent gets your answer and your comment.

## What it can and cannot do {#limits}

| It can | It cannot |
|---|---|
| Make, open, read and change songs. Read samples without opening them | Delete or rename songs |
| Look for instruments and effects, and try sounds. It can choose presets by their role, genre, range and more. It can also use instruments of the [sound server](sound-server.md) that the song does not use yet | Export files |
| Play and stop | Change settings, use Google Drive, connect the sound server, or add files such as voice models |
| Examine the sound and the notes, and compare with an earlier sound | Promise that a song is good |
| Ask what you prefer | Decide your taste for you |
| Put a song back to what it was when it was examined | Drop your own changes without asking |

## Undo its changes {#undo}

:icon-undo: **Undo** works for the changes of an agent, too, one edit at a time. Before a big change, [keep a named version](history.md#name).

> [!CAUTION]
> The agent reads the open song and the list of the instruments that you can use. When it examines the sound, it may get the sound of the song, too. What happens with that content depends on the terms of the agent that you use.
