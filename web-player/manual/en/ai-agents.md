# Let an AI agent help with a song

In a browser with WebMCP, the AI agent that you use can read and change the open song.

## See if you can use it {#check}

WebMCP is a new way for a page to offer its functions to an AI agent. You need a browser that supports it and an AI agent that works in that browser. Without them, nothing about soraoto changes. soraoto has no AI of its own.

## Browsers that support it {#browsers}

This is the state in December 2026. WebMCP is new, so it may change.

| Browser | State |
|---|---|
| Chrome 149 or later | Works as a feature on trial. The public site of soraoto needs no setting |
| The browser inside the ChatGPT desktop app | Supported. ChatGPT calls it “site tools”, and it depends on your account |
| Edge 150 or later | On trial. Not tested with soraoto |
| Firefox, Safari | Not supported |

In Chrome, you also need an AI agent that can use WebMCP tools. In the ChatGPT app, ChatGPT is that agent. With soraoto, we have only tested that the tools can be called in Chrome.

For the latest state, see the pages of [Chrome](https://developer.chrome.com/docs/ai/webmcp) and [ChatGPT](https://help.openai.com/en/articles/20001423-using-site-tools-in-the-chatgpt-desktop-app).

## Ask for something {#ask}

1. Open a song.
2. Tell the AI agent of the browser what you want.

For example, you can ask:

- “Make an 8-bar verse with drums and bass”
- “Make the drums of the chorus more intense”
- “Correct the errors in this song”

When the agent changes the song, the bottom of the screen says so.

## What it can and cannot do {#limits}

| It can | It cannot |
|---|---|
| Make, open, read and change songs | Delete or rename songs |
| Look for instruments and effects | Export files |
| Play and stop | Change settings or use Google Drive |

## Undo its changes {#undo}

:icon-undo: **Undo** works for the changes of an agent, too, one edit at a time. Before a big change, [keep a named version](history.md#name).

> [!CAUTION]
> The agent reads the open song. What happens with that content depends on the terms of the agent that you use.
