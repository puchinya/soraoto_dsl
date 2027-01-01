# Add plugins

Besides the standard instruments and effects, you can add plugins made for Soraoto.

## Download available plugins {#more}

Larger plugins, such as [DiffSinger](diffsinger.md), are downloaded only when you choose them.

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Available plugins**, click **Download** next to the plugin you want.
3. Click **Stop** to cancel while it is downloading.

Once finished, it appears under **User** and works offline. When a newer version is published, **Update** appears. Opening a song that uses a plugin you have not downloaded yet does not download it automatically. Click **Download (name)** beside the error, or download it here.

## Add a plugin {#add}

![Plugins in the list on the left](../figures/en/plugin-folder.webp)

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Click **Add a plugin** and choose a `.wasm` or `.soraotoplug` file. It can also be [in Google Drive](sync.md#pick).

It appears under **User**. Use it like the standard ones, as an [instrument](sounds.md) or an [effect](effects.md).

Click :icon-info: on the card to open the information about the plugin. **About** in the list opens the same screen.

## Read about a plugin {#info}

Only **Import** is open at first. Click another heading to open it. What a plugin does not have is not shown.

| Part | What it has |
|---|---|
| **Import** | The name to use in a song, the ID, and the `import` line to write. **Copy** copies it, and **Add to the song** adds it to the open song. If the song has it already, you see the name in that song |
| **How to use it** | The guide that comes with the plugin |
| **Parameters** | The range, the default, whether it can be automated, and a description. You can search them, or show **Only what can be automated**. :icon-copy: copies a parameter as a song writes it, such as `level: 1` |
| **State** | What is kept in the song or on this device |
| **Presets**, **Files**, **Commands**, **Outputs** | The sounds to choose from, the files you can add, what the plugin can do, and its extra outputs |
| **Details** | The vendor, the format, the size, the SHA-256 and more |
| **Licenses** | The licenses of the plugin and of what is in it |

Switch a list with :icon-list: and :icon-cards:. It starts as a list on a computer and as cards on a phone.

> [!CAUTION]
> Only plugins made for Soraoto can be added here. To use VST3 and Audio Unit instruments, [connect the sound server](sound-server.md#vst). Use only plugins from a source that you know.

## Give a file to a plugin {#files}

If a plugin takes files of its own, open it under **User** and click **Add a file**. Here and on the screen of the plugin, you can also choose [a file from Google Drive](sync.md#pick).

## Update, switch off or delete {#manage}

Choose from ⋯ of the plugin.

| Entry | What it does |
|---|---|
| **About** | Shows the [information about the plugin](plugins.md#info) |
| **Update from a file on this device…** | Replaces it with a newer file |
| **Update from a file in Google Drive…** | Replaces it with a newer file from Google Drive |
| **Switch off** | Keeps it but does not use it |
| Delete | Removes the plugin. You can keep its files and presets |

Songs that use a plugin have errors while it is off or deleted. When it is back, they play again.
