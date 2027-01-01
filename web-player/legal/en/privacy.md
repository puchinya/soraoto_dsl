# Privacy Policy

Effective date: 2026-12-26  
Last revised: 2027-01-01

## Summary

Soraoto does not send your songs or settings in a form that the operator could read, or keep them on a server of the operator. They stay on your device and, if you connect them, in your own Google Drive and on the computer with your sound server. There is no advertising and nothing that analyzes how you use the app.

## Storage on your device

Songs and their history, shared modules, settings, plugins that you added with their files and presets, the state of the sync, and the names and keys of sound servers that you connected to are kept in IndexedDB in your browser. The chosen language, and a mark that this browser has kept something before, are kept in localStorage. The files of the app are kept in the browser too, so that it works without a network.

Removing the data of this site from the browser deletes all of this. Keep backups of the songs you need, for example by saving them to files.

## Permission for the microphone and MIDI devices

When you choose where the sound goes, the browser asks for permission to use the microphone, because only then does it tell the names of the outputs. In this case the microphone is stopped at once; nothing is recorded or sent.

The browser also asks for the microphone when you record. It is in use only while a track is enabled for recording. What you record is saved on your device and is not sent to the operator. If you sync the song with Google Drive, it is also saved in your own Drive, like the other files of the song. Sound that is taken up to measure the recording offset is not saved.

When you connect a MIDI device, the browser asks for that permission, and what you play is used only on your device. All of this happens only when you ask for them.

## The log

The log of what the app does is kept only in the memory of your device and is not sent.

## Google Drive (optional)

The app connects to Google Drive only when you choose to. Your browser talks to Google directly, not through a server of the operator. The app asks for these two permissions, and not for access to your whole Drive.

- `https://www.googleapis.com/auth/drive.file`: to read and write files that this app made, and to read files that you choose. Songs, shared modules, and exported audio that you choose to save to Google Drive are stored in the folder "Soraoto" in My Drive. Files that you choose on the page of Google are copied to your device. The originals are not changed.
- `https://www.googleapis.com/auth/drive.appdata`: to read and write a place only for this app. Settings and the files of your songs are stored there. If you sync “Sound servers”, the names of the computers and the keys with which your other devices register there are stored, too. If you choose to sync “Plugins and files”, the plugins that you added, their files and presets are stored there, too.

To tell accounts apart, the app obtains the identifier that Google assigns and your email address, and keeps them on your device. The email address is sent only to Google, to connect the same account the next time you open the app and when you connect again after the permission has ended. It is removed from your device when you disconnect. The app does not obtain your name. The access key is kept only in memory and is never stored.

Information received from Google is used only for this sync and to bring in the files that you choose. It is not sold, used for advertising or AI training, or passed on. The use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Connecting to a sound server (optional)

Only when you choose to connect, the notes and lyrics of a song go to the sound server on your computer, and the sound comes back. Within the same computer, nothing leaves it.

From another device, the app finds the computer through a "broker" that the operator runs on Cloudflare.

- What the device and the sound server say to each other is encrypted from end to end. Neither the operator nor Cloudflare can read it.
- The broker handles a random number that stands for the computer, IP addresses and the times of connections, to connect the two and to prevent misuse. It does not receive the names of devices, songs or the keys of the encryption.
- To connect directly, the device and the sound server learn each other's IP address. They may contact a STUN server of Cloudflare for this.
- When there is no direct way, the encrypted data goes through a relay (TURN) of Cloudflare. This happens only if an access code issued by the operator was entered in the sound server.
- For an access code, the operator records information that tells whom it was issued to, the date of issue, its end, its limit and the amount of data relayed. The amounts per day are kept for up to 12 months and are used only to prevent misuse and to manage the cost.
- The sound server records the names of connected devices and the amount of data of each connection on your computer. They are not sent to the operator.

## AI agents of the browser (optional)

In browsers that support it, an AI agent that you use can call functions of this app. It can read the list of songs and the song that is open, and it can make and change songs. It cannot delete songs or use Google Drive. What the agent does with what it reads follows the terms of its provider. The app sends nothing to an agent that did not ask.

## Network records

This site is delivered by Cloudflare. As with any website, Cloudflare may process technical information such as IP addresses under its own terms. Communication with Google is subject to the terms and privacy policy of Google.

## Deleting data and disconnecting

- Data on your device is deleted when you remove the data of this site in your browser.
- You can delete the files in your Drive yourself. The place only for this app can be deleted under "Manage apps" in the settings of Google Drive.
- You can remove a sound server with "Forget" in the app and with "Revoke" in the sound server. To have the record of an access code deleted, write to the contact below.
- You can disconnect in the settings of the app or of your Google account. Files in Drive remain.

## Changes

When this policy changes, this page shows the new text and the date of the revision.

## Operator and contact

Operator: puchinya  
Contact: [support@soraoto.app](mailto:support@soraoto.app)
