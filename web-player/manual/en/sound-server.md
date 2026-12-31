# Connect the sound server

With the soraoto sound server on your computer, you can use instruments that cannot run in a browser alone, such as VOICEVOX, which sings lyrics, and VST3 and Audio Unit instruments.

## Before you begin {#before}

- You need a Mac with Apple silicon and macOS 13 or later, or a 64-bit (x64) PC with Windows 10 or 11.
- To connect inside the same computer, use Chrome or Firefox. Safari cannot connect. Notes and lyrics are not sent outside.
- Phones and tablets cannot run the server. They can use the one on your computer when you [connect from another device](sound-server.md#phone). That works in Safari, too.

## Install the server {#install}

The server is free and comes from GitHub. Open the [download page of the sound server](https://github.com/puchinya/soraoto_sound_server/releases/latest), and under “Assets”, download the file for your computer.

| Computer | File |
|---|---|
| Mac | “SoraotoSoundServer-macos.dmg” |
| Windows | “SoraotoSoundServer-windows-x64-setup.exe” |

To update, follow the same steps and replace the old version. On a Mac, quit the server first.

### Install on a Mac {#install-mac}

1. Open the downloaded “SoraotoSoundServer-macos.dmg”.
2. In the window that opens, drag “SoraotoSoundServer” to “Applications”.
3. Open “SoraotoSoundServer” in the “Applications” folder. If macOS says that the app comes from the internet, click “Open”.

No window opens. When its icon is in the menu bar at the top of the screen, the server is running.

### Install on Windows {#install-windows}

1. Open the downloaded “SoraotoSoundServer-windows-x64-setup.exe”.
2. If you see “Windows protected your PC”, make sure that the file came from the download page. Then click “More info” and “Run anyway”.
3. Follow the steps on the screen. If “Windows App Runtime”, which the server needs, is missing, it is downloaded automatically.
4. On the last screen, leave the option to launch “SoraotoSoundServer” selected and click “Finish”.

No window opens. When its icon is in the notification area at the bottom right of the screen, the server is running. If you do not see it, click “^”.

### The icon of the server {#icon}

Click the icon to see the state of the server, to let it start at login, or to keep the computer awake while it runs. The server app is in English and Japanese, and “Help” in it explains how to use it.

More about the server and its source code are on the [page of the sound server](https://github.com/puchinya/soraoto_sound_server).

## The two kinds of connection {#kinds}

It depends on where the server runs.

| Server | When | Protocol | Sound |
|---|---|---|---|
| **This computer** | You opened soraoto on the computer that runs the server | WebSocket | Not compressed |
| **Other computers** | You opened soraoto on another device, such as a phone | WebRTC | Compressed ([you choose how](sound-server.md#quality)) |

## Connect to this computer {#connect}

![The sound server in the list on the left](../figures/en/server.webp)

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Sound server**, click **Connect**. If the browser asks for permission, allow it.
3. The window of the server opens by itself. Check that the number is the same as in soraoto, and click “Allow”. If you do not see the window, right-click the [icon of the server](sound-server.md#icon) and choose “Show the permission window”.

When it says **Connected**, you can use it. From then on, a server that you have allowed connects by itself.

## Connect from a phone {#phone}

A phone or tablet can use the instruments of the computer that runs the server, also away from home.

1. On the computer, click the [icon of the server](sound-server.md#icon), open “Settings”, and turn on “Use WebRTC”. It is off at first.
2. Open “Add a device” and click “Show a QR code”.
3. Scan the QR code with the camera of the phone and open the link.
4. When it asks **Connect to this computer?**, tap **Connect**.

When it says **Connected**, you can use it. From then on it connects by itself, without a QR code.

- A QR code works for 5 minutes and for one device.
- At first, up to 2 devices can be connected at once. Choose from 1 to 5 in “Devices at once” of the server. A device that is not used for 180 days is removed.
- A computer that sleeps cannot be reached. Turn on “Prevent sleep while running” in the server.
- On an iPhone or iPad, we suggest [adding the app to the Home Screen](screen.md#phone). Safari may delete the data of sites that you do not open for a while.
- To connect an app on the Home Screen, scan the QR code and copy its link without opening it. Then use **Add with the link of a QR code** under **Sound server** in the app.
- If you [sync with Google Drive](sync.md), the computer also appears under **Other computers** on your other devices. There you tap **Connect** without a QR code.
- Only one tab of a browser can be connected at a time.

> [!CAUTION]
> Do not connect with a QR code or link from someone you do not know. Your notes and lyrics would go to their computer.

### Data and the relay {#relay}

The phone and the computer connect directly whenever they can. Notes, lyrics and sound are encrypted, and neither the operator nor a server on the way can read them.

Some networks allow no direct way and need a relay. To use it, enter an access code from the distributor in “Add a device” of the server. Direct connections work without a code.

The amount that the relay carries per month is limited. What goes the direct way is not counted and has no limit. While you are connected to another computer, **Check usage** beside **Relay** in the settings of the sound server shows the use of this month and the limit. **Relay** is only there when the computer has an access code. On the computer, “Add a device” of the sound server shows them. Counting takes a while, so the use is an estimate. Some time after the limit is reached the relay stops, and it works again in the next month.

### Choose between data and quality {#quality}

The sound of instruments on **Other computers** is compressed on its way. Choose how under **Sound compression** in the settings of the **Sound server**, for the **LAN** (in the same network) and for the **Internet** (such as away from home). The choice stays on this device.

| Choice | Sound | Data, about |
|---|---|---|
| **Lossless** | Stays the same | 6 MB per minute |
| **128 kbps** | Changes very little | 1 MB per minute |
| **96 kbps** | Changes a little | 0.7 MB per minute |

At first it is **96 kbps** for the **Internet** and **Lossless** for the **LAN**. Lossless sound that is there already is still used.

A file can [use lossless sound](export-audio.md#exact) whatever you choose here.

## Let it sing {#sing}

1. Open “VOICEVOX” under **Sound server** and download a voice and the parts that make the singing. You have to read and accept their terms.
2. Choose VOICEVOX as the instrument of a [track with lyrics](lyrics.md).
3. Click :icon-play: **Play**.

The voice is made before it plays. The server keeps it compressed in its memory until you quit the server. “Sound memory per device” in the server sets how much it keeps. The progress, and about how long it will take, is at the bottom of the screen.

> [!CAUTION]
> Before you publish a work, check the terms of each voice and the credit that it needs. The credit is shown when you download the voice.

## Use VST3 and Audio Unit instruments {#vst}

Tracks can play the VST3 (macOS, Windows) and Audio Unit (macOS) instruments on your computer. You need version 0.2.1 or later of the server.

1. Click the [icon of the server](sound-server.md#icon), open “Settings”, and turn on “Use VST3 plugins” or “Use Audio Unit (AU) plugins”. Both are off at first.
2. The instruments it finds are listed under **Sound server** in soraoto. Choose one as the instrument of a track.
3. On the screen of the instrument, choose a preset or turn the knobs to shape the sound. “Preview C4” plays the current sound at C4 for about two seconds.

On the same computer as the server, “Open Plugin Window” also opens the plugin's own window. It does not open from a phone or another device.

What you play in the plugin's own window, with its keyboard or its preview buttons, sounds through soraoto, with the effects and the volume of the track. The server has to support this.

- It does not sound while the song plays or is exported. Stop the song first.
- You hear it as long as the screen of the instrument is open in soraoto.
- What you play there does not go into the song.

- Only instruments work. Effect plugins do not.
- LFOs and arpeggiators that sync to the tempo follow the tempo, the meter, and the position in the song. So when you change the tempo or move notes to another place, their sound may be made again. The server has to support this.
- To play the song on another computer, that computer needs the same instrument.

> [!CAUTION]
> Each product has its own terms. Before you use a plugin from another device, check that its terms allow remote use.

## Change how much is made before playing {#buffer}

**Automatic** suits most songs. It starts when the song will probably play to its end without a gap. Choose a time yourself if you want to start sooner, or if the voice drops out.

1. Open **Audio** in :icon-settings: **Settings**.
2. Choose the seconds in **Voices to have before playing**. More is safer against gaps, less starts sooner.

If you are not sure, click **Measure** in **Measure the line to the sound server**. When it suggests a time, the button beside it sets that time.

Measuring uses up to 2 MB of data each time. The amount is shown while it measures and when it is done. Click **Stop** to end it early. It never starts by itself.

## Change the settings {#settings}

When it is connected, click **Connected** at the bottom of the screen. The settings of the sound server open. They have one box for **This computer** and one for **Other computers**. The one that you use is above the other and says **In use**.

**Route** is the way to another computer.

| Route | Meaning |
|---|---|
| **LAN** | Both are in the same network, such as at home |
| **Internet (direct)** | They are connected from outside without the relay |
| **Internet (relay)** | The data goes through the relay and counts for the access code |

The sites and devices that may use the server are in the “Allowed” tab of the sound server on the computer. Click “Remove permission” there for one that you no longer use, and it cannot connect any more.

> [!CAUTION]
> If you lost a device, remove its permission and also sign it out of the Google account that you sync with. As long as it can sync, it can add itself again.

**Remove** under **Other computers** removes a computer from this device. The computer still knows the device, so remove its permission in the server as well.

**Data used** at the bottom shows how much data was used since you opened this page. To open the folders with the settings and data of the server, use the menu of the sound server on the computer.

## When it does not connect {#trouble}

| Message | What to do |
|---|---|
| **Server not found** | [Start the server](sound-server.md#install), then click **Reconnect**. Check also that “Use WebSocket” is on in the server and that the **Port** is the same |
| **The browser blocks it** | Allow access to the local network in the site settings of the browser |
| **Not allowed** | Connect again and allow it in the window of the server |
| **Not possible in this browser** | Open soraoto in Chrome or Firefox |
| **The versions do not fit** | Update the server and reload this page |
| **Computer not found** | Check that the computer is on and that the server runs with “Use WebRTC” on. A computer that sleeps cannot be reached |
| **This device was revoked** | Scan a new QR code on the computer |
| **The QR code does not work** | It has ended or was used already. Show a new one |
| **Too many devices** | Disconnect another device, or allow more in “Devices at once” of the server |
| **No way to the computer** | Try another network, or enter an [access code](sound-server.md#relay) to use the relay |
| **The broker cannot be reached** | Check your connection. The app tries again by itself |
| **In use in another tab** | Close that tab, or click **Connect** in this one |
