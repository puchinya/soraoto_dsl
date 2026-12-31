# Add plugins

Besides the standard instruments and effects, you can add plugins made for soraoto.

## Download available plugins {#more}

Larger plugins, such as [DiffSinger](diffsinger.md), are downloaded only when you choose them.

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Available plugins**, click **Download** next to the plugin you want.
3. Click **Stop** to cancel while it is downloading.

Once finished, it appears under **User** and works offline. When a newer version is published, **Update** appears. Opening a song that uses a plugin you have not downloaded yet does not download it automatically; download it here first.

## Add a plugin {#add}

![Plugins in the list on the left](../figures/en/plugin-folder.webp)

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Click **Add a plugin** and choose a `.wasm` or `.soraotoplug` file.

It appears under **User**. Use it like the standard ones, as an [instrument](sounds.md) or an [effect](effects.md).

Click :icon-info: on the card to read about the vendor and the license. If the plugin comes with a guide to its use, you can read it there, too.

> [!CAUTION]
> Only plugins made for soraoto can be added here. To use VST3 and Audio Unit instruments, [connect the sound server](sound-server.md#vst). Use only plugins from a source that you know.

## Give a file to a plugin {#files}

If a plugin takes files of its own, open it under **User** and click **Add a file**.

## Update, switch off or delete {#manage}

Choose from ⋯ of the plugin.

| Entry | What it does |
|---|---|
| **About** | Shows the vendor, the version and how many songs use it |
| **Update** | Replaces it with a newer file |
| **Switch off** | Keeps it but does not use it |
| Delete | Removes the plugin. You can keep its files and presets |

Songs that use a plugin have errors while it is off or deleted. When it is back, they play again.
