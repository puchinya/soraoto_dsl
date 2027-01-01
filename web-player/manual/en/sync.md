# Sync with Google Drive

Back up your songs automatically and go on with them on another device.

## Connect {#connect}

![The settings for storage and sync](../figures/en/sync-settings.webp)

1. Open :icon-settings: **Settings** and choose **Storage and sync**.
2. Click **Connect Google Drive**.
3. In the window that opens, choose your Google account and allow everything that is asked for.

In the app that you [added to the Home Screen](screen.md#phone) of an iPhone or iPad, no window opens and the same screen changes instead. Tap **Continue with Google**. When you are done, you return to where you were. Your song is saved, but playback stops and you can no longer undo earlier edits.

Connect the other devices with the same account. From then on, songs that you change are sent automatically, and changes from other devices arrive automatically.

The app reads and writes files that it made, and reads [files that you choose](sync.md#pick). It does not touch your other files in Drive.

## Choose what to sync {#what}

| Setting | What it is | At first |
|---|---|---|
| **Songs and shared modules** | They go to the folder “Soraoto” in My Drive | On |
| **Plugins and files** | Plugins that you added, their files, and your presets | Off |
| **Sound servers** | The names of [computers that you connect to](sound-server.md#phone) and the key to register with them. The key of this device alone is not sent | On |
| **Settings** | Settings for editing and display, without language, sizes of the areas and audio | On |

A song with [audio files](audio-clips.md) gets a folder with its name inside “Soraoto”. The song and the folder “audio” are in it. Files that you put into “audio” in Drive yourself do not go into the song by themselves. Choose them with **Add an audio file** and **From Google Drive…**.

The history of a song stays on each device.

## Open the folder in Google Drive {#folder}

You can open the folder with your songs in a new tab of the browser.

- The folder “Soraoto”: click ⋯ to the right of **Projects** in the list on the left and choose **Open the Google Drive folder**. **Open the folder** under **Storage and sync** opens it, too.
- The folder of a song: choose **Show in Google Drive** from ⋯ of the song.

You cannot choose them while you are not connected or while **Songs and shared modules** is off. If the page of another account opens, change to the connected account at the top right of Google Drive.

## Use files from Google Drive {#pick}

A button that takes a file shows **From this device…** and **From Google Drive…**.

1. Choose **From Google Drive…**.
2. Choose the files in the window that opens.

You can bring in songs, audio files, plugins and their files, and presets. Buttons on the screen of a plugin that take a file work in the same way.

- If you are not connected, you sign in first. After that, your songs are synced as well.
- The files that you choose are copied. The originals do not change.
- A banner at the top shows how far a large file is. **Stop** ends it.
- A song that is synced already is opened and does not come twice.
- For audio files, the window begins in the folder “audio” of the song, if there is one.

The app that you added to the Home Screen of an iPhone or iPad does not show **From Google Drive…**. Open Soraoto in Safari, or choose the file from Google Drive in the Files app.

You can also [save exported audio to Google Drive](export-audio.md#drive).

## See the state {#state}

The state is at the bottom of the screen on a computer, and in the list on the left on every device. When you have to connect again, a [banner at the top](screen.md#banner) tells you as well.

| State | Meaning |
|---|---|
| **Synced** | Everything has been sent |
| **Syncing** | Sending or receiving |
| **Waiting to send** | There are changes to send |
| **Offline** | No connection. It goes on by itself later |
| **Connect again** | The permission of Google has ended. Click to connect again |
| **Cannot sync** | See [The songs do not sync](not-synced.md) for the reason |

The permission of Google ends after about an hour. Changes after that wait on the device and are sent when you connect again.

To connect again, click **Connect again** in the banner at the top once. A small window opens and closes by itself. In the app on the Home Screen, the screen changes and comes back by itself. If Google has to check something with you, the sign-in screen stays: click **Continue with Google**.

## When two devices change the same song {#both}

| What changed | Result |
|---|---|
| The same song or shared module | Both are kept. The one from the other device becomes a song with another name |
| Edited on one, moved to the trash on the other | The edited one is kept |
| Presets, files and settings | The newer one is used |
| Settings of a device that connects for the first time | Those in Google Drive are used, if there are any |

If both are kept, open and compare them, and move the one that you do not need to the trash.

## Stop syncing {#leave}

Click **Disconnect** under **Storage and sync**. The songs on the device and the files in Drive stay.
