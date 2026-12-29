# Connect the sound server

With the soraoto sound server on your computer, you can use instruments that cannot run in a browser alone, such as VOICEVOX, which sings lyrics.

## Before you begin {#before}

- You need a Mac with Apple silicon and macOS 13 or later, or a 64-bit (x64) PC with Windows 10 or 11.
- To connect inside the same computer, use Chrome or Firefox. Safari cannot connect. Notes and lyrics are not sent outside.
- Phones and tablets cannot run the server. They can use the one on your computer when you [connect from outside](sound-server.md#phone). That works in Safari, too.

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

Click the icon to see the state of the server, to let it start at login, or to keep the computer awake while it runs. The server app itself is in Japanese.

More about the server and its source code are on the [page of the sound server](https://github.com/puchinya/soraoto_sound_server).

## Connect {#connect}

![The sound server in the list on the left](../figures/en/server.webp)

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Sound server**, click **Connect**. If the browser asks for permission, allow it.
3. In the window of the server, check that the number is the same as in soraoto, and click “許可する” (allow). If you do not see the window, click **Open the page to allow it**.

When it says **Connected**, you can use it. From then on, a server that you have allowed connects by itself.

## Connect from a phone {#phone}

A phone or tablet can use the instruments of the computer that runs the server, also away from home.

1. On the computer, click the [icon of the server](sound-server.md#icon), open “スマホとつなぐ” (connect a phone), and click “QRコードを表示” (show the QR code).
2. Scan the QR code with the camera of the phone and open the link.
3. When it asks **Connect to this computer?**, tap **Connect**.

When it says **Connected**, you can use it. From then on it connects by itself, without a QR code.

- A QR code works for 5 minutes and for one device.
- Up to 5 devices can be connected at once. A device that is not used for 180 days is removed.
- A computer that sleeps cannot be reached. Turn on “起動中はスリープしない” (stay awake) in the server.
- On an iPhone or iPad, we suggest [adding the app to the Home Screen](screen.md#phone). Safari may delete the data of sites that you do not open for a while.
- To connect an app on the Home Screen, scan the QR code and copy its link without opening it. Then use **Paste the link of a QR code** under **Sound server** in the app.
- If you [sync with Google Drive](sync.md), the computer also appears under **Other computers** on your other devices. There you tap **Connect** without a QR code.
- Only one tab of a browser can be connected at a time.

> [!CAUTION]
> Do not connect with a QR code or link from someone you do not know. Your notes and lyrics would go to their computer.

### Data and the relay {#relay}

The phone and the computer connect directly whenever they can. Notes, lyrics and sound are encrypted, and neither the operator nor a server on the way can read them.

Some networks allow no direct way and need a relay. To use it, enter an access code from the distributor in “スマホとつなぐ” of the server. Direct connections work without a code.

The amount that the relay carries per month is limited. What goes the direct way is not counted and has no limit. **Relay** in the settings of the sound server shows the use of this month and the limit. Counting takes a while, so the use is an estimate. Some time after the limit is reached the relay stops, and it works again in the next month.

**Compress data** uses less data when you are connected to another computer. The sound stays the same.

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

**Route** is the way to another computer.

| Route | Meaning |
|---|---|
| **same network** | Both are in the same network, such as at home |
| **direct** | They are connected without the relay. This also appears in the same network when the browser cannot tell |
| **relay** | The data goes through the relay and counts for the access code |

**Allowed sites and devices** lists the browsers that may use this server. Click **Revoke** for one that you no longer use, and it cannot connect any more.

> [!CAUTION]
> If you lost a device, also sign it out of the Google account that you sync with. As long as it can sync, it can add itself again.

**Forget** under **Other computers** removes a computer from this device. The computer still knows the device, so revoke it in the server as well.

## When it does not connect {#trouble}

| Message | What to do |
|---|---|
| **Server not found** | [Start the server](sound-server.md#install), then click **Reconnect**. Check also that the **Port** is the one of the server |
| **The browser blocks it** | Allow access to the local network in the site settings of the browser |
| **Not allowed** | Connect again and allow it on the page of the server |
| **Not possible in this browser** | Open soraoto in Chrome or Firefox |
| **The versions do not fit** | Update the server and reload this page |
| **Computer not found** | Check that the computer is on and that the server runs. A computer that sleeps cannot be reached |
| **This device was revoked** | Scan a new QR code on the computer |
| **The QR code does not work** | It has ended or was used already. Show a new one |
| **Too many devices** | Disconnect another device. Up to 5 can be connected at once |
| **No way to the computer** | Try another network, or enter an [access code](sound-server.md#relay) to use the relay |
| **The broker cannot be reached** | Check your connection. The app tries again by itself |
| **In use in another tab** | Close that tab, or click **Connect** in this one |
