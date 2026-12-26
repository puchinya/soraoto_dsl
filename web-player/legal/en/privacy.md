# Privacy Policy

Effective date: 2026-12-26  
Last revised: 2026-12-26

## Summary

soraoto does not send your songs or settings to a server of the operator, or keep them there. They stay on your device and, if you connect it, in your own Google Drive. There is no advertising and nothing that analyzes how you use the app.

## Storage on your device

Songs and their history, shared modules, settings, plugins that you added with their files and presets, and the state of the sync are kept in IndexedDB in your browser. The chosen language is kept in localStorage. The files of the app are kept in the browser too, so that it works without a network.

Removing the data of this site from the browser deletes all of this. Keep backups of the songs you need, for example by saving them to files.

## Permission for the microphone and MIDI devices

When you choose where the sound goes, the browser asks for permission to use the microphone, because only then does it tell the names of the outputs. The microphone is stopped at once; nothing is recorded or sent. When you connect a MIDI device, the browser asks for that permission, and what you play is used only on your device. Both happen only when you ask for them.

## The log

The log of what the app does is kept only in the memory of your device and is not sent.

## Google Drive (optional)

The app connects to Google Drive only when you choose to. Your browser talks to Google directly, not through a server of the operator. The app asks for these two permissions, and not for access to your whole Drive.

- `https://www.googleapis.com/auth/drive.file`: to read and write files that this app made. Songs and shared modules are stored in the folder "soraotoDSL" in My Drive.
- `https://www.googleapis.com/auth/drive.appdata`: to read and write a place only for this app. Settings and the files of your songs are stored there. If you choose to sync “Plugins and files”, the plugins that you added, their files and presets are stored there, too.

To tell accounts apart, the app obtains the identifier that Google assigns and your email address, and keeps them on your device. The email address is sent only to Google, to connect the same account by itself the next time you open the app. It is removed from your device when you disconnect. The app does not obtain your name. The access key is kept only in memory and is never stored.

Information received from Google is used only for this sync. It is not sold, used for advertising or AI training, or passed on. The use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## AI agents of the browser (optional)

In browsers that support it, an AI agent that you use can call functions of this app. It can read the list of songs and the song that is open, and it can make and change songs. It cannot delete songs or use Google Drive. What the agent does with what it reads follows the terms of its provider. The app sends nothing to an agent that did not ask.

## Network records

This site is delivered by Cloudflare. As with any website, Cloudflare may process technical information such as IP addresses under its own terms. Communication with Google is subject to the terms and privacy policy of Google.

## Deleting data and disconnecting

- Data on your device is deleted when you remove the data of this site in your browser.
- You can delete the files in your Drive yourself. The place only for this app can be deleted under "Manage apps" in the settings of Google Drive.
- You can disconnect in the settings of the app or of your Google account. Files in Drive remain.

## Changes

When this policy changes, this page shows the new text and the date of the revision.

## Operator and contact

Operator: puchinya  
Contact: [support@soraoto.app](mailto:support@soraoto.app)
