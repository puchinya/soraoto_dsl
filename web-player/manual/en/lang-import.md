# Bring in other files

`import` lets a song use the `let` and `macro` of a shared module, or a plugin that you added.

```syntax
import "file name"
import plugin Name from plugin-id
import plugin Name from "place"
```

## Shared modules {#modules}

```syntax
import "Riffs.soraoto"
```

- You can use its `let` and `macro` by name, as if they were in the song.
- If the song has one with the same name, that one counts.
- If two modules have a `let` with the same name, using it is an error. A `let` of that name in the song solves this.
- What a module itself imports does not come along. Use `import` for it in the song, too.

How to make and use modules on the screen is in [Use variables and macros in other songs](modules.md).

## What a module can contain {#contents}

A module can contain only `let`, `macro` and `import`. A track or a section in it is an error. Two modules cannot import each other.

## Plugins {#plugins}

```syntax
import plugin MySynth from com.example.my-synth

track Lead { sound: MySynth }
```

The name after `import plugin` then works as an instrument or effect. You can choose any name. The plugin ID is fixed for each plugin. To see it, right-click the plugin in the list on the left and choose **About**. The instruments and effects that come with the app need no `import`. If you use one of their names, the imported one counts.

| Place | What it brings in |
|---|---|
| `plugin-id` (no quotes) | [A plugin that you added](plugins.md). Looks for the `.soraotoplug` first, then the `.wasm` |
| `"./Plugins/plugin-id.soraotoplug"` or `"./Plugins/plugin-id.wasm"` | The same plugin, by its place |
| `"server:id"` | An instrument of the [sound server](sound-server.md) |

When you choose an instrument or effect on the screen, the `import plugin` line is added for you.

When you write up to `from ` in the source, the IDs of the plugins that you added are offered. Choose one with the up and down arrow keys and press Enter.

## The state of a plugin {#state}

A plugin with its own screen can keep more in the song than its controls. What you do on that screen goes into the song in this form.

```syntax
sound: MySynth {
  level: 0.5
  state { … }
  files { "name": "place of the file" }
  slots { slotName { "name": "place of the file" } }
}
```

| Item | Contents |
|---|---|
| `state { }` | Values that the plugin decides: numbers, texts, `true`, `false`, `null`, `[ ]`, `{ }`, `bytes("…")` |
| `files { }` | Files that the plugin uses |
| `slots { }` | Files in the slots that the plugin offers |

The contents differ for each plugin, so change them on its screen and not by hand. For a plugin that does not have them, these three are an error.

## Related pages {#related}

- [Where a name can be used](lang-names.md): which one counts when names are the same
- [Instruments and effects](lang-devices.md): presets and controls
