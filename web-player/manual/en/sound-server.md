# Connect the sound server

With the soraoto sound server on your computer, you can use instruments that cannot run in a browser alone, such as VOICEVOX, which sings lyrics.

## Before you begin {#before}

- You need a Mac with Apple silicon and macOS 13 or later. There is no version for Windows yet.
- Use Chrome or Firefox. Safari cannot connect.
- The connection stays inside your computer. Notes and lyrics are not sent outside.
- It does not work on phones and tablets. They cannot run the server, and they cannot connect to one on your computer. To hear a song with these instruments on a phone, [export it as audio](export-audio.md) on the computer.

## Install the server {#install}

The server is free and comes from GitHub.

1. Open the [download page of the sound server](https://github.com/puchinya/soraoto_sound_server/releases/latest).
2. Under “Assets”, click “SoraotoSoundServer-macos.zip” to download it.
3. Open the downloaded file and move “SoraotoSoundServer” to the “Applications” folder.
4. Open “SoraotoSoundServer”. If macOS says that the app comes from the internet, click “Open”.

No window opens. When its icon is in the menu bar at the top of the screen, the server is running. Click the icon to see its state or to let it start at login. The server app itself is in Japanese.

More about the server and its source code are on the [page of the sound server](https://github.com/puchinya/soraoto_sound_server).

## Connect {#connect}

![The sound server in the list on the left](../figures/en/server.webp)

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Sound server**, click **Connect**. If the browser asks for permission, allow it.
3. In the window of the server, check that the number is the same as in soraoto, and click “許可する” (allow). If you do not see the window, click **Open the page to allow it**.

When it says **Connected**, you can use it. From then on, a server that you have allowed connects by itself.

## Let it sing {#sing}

1. Open “VOICEVOX” under **Sound server** and download a voice and the parts that make the singing. You have to read and accept their terms.
2. Choose VOICEVOX as the instrument of a [track with lyrics](lyrics.md).
3. Click :icon-play: **Play**.

The voice is made before it plays. The progress, and about how long it will take, is at the bottom of the screen.

> [!CAUTION]
> Before you publish a work, check the terms of each voice and the credit that it needs. The credit is shown when you download the voice.

## Change how much is made before playing {#buffer}

**Automatic** suits most songs. It starts when the song will probably play to its end without a gap. Choose a time yourself if you want to start sooner, or if the voice drops out.

1. Open **Audio** in :icon-settings: **Settings**.
2. Choose the seconds in **Voices to have before playing**. More is safer against gaps, less starts sooner.

If you are not sure, click **Measure** in **Measure the line to the sound server**. When it suggests a time, the button beside it sets that time.

Measuring uses up to 2 MB of data each time. The amount is shown while it measures and when it is done. Click **Stop** to end it early. It never starts by itself.

## Change the settings {#settings}

When it is connected, click **Connected** at the bottom of the screen. The settings of the sound server open.

**Data used** is what went to the sound server and came from it since you opened this page.

**Allowed sites** lists the browsers that may use this server. Click **Revoke** for one that you no longer use, and it cannot connect any more.

## When it does not connect {#trouble}

| Message | What to do |
|---|---|
| **Server not found** | [Start the server](sound-server.md#install), then click **Reconnect**. Check also that the **Port** is the one of the server |
| **The browser blocks it** | Allow access to the local network in the site settings of the browser |
| **Not allowed** | Connect again and allow it on the page of the server |
| **Not possible in this browser** | Open soraoto in Chrome or Firefox |
| **The versions do not fit** | Update the server and reload this page |
