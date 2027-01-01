# Share reverb and echo with a bus

Put a reverb or an echo on one bus and send several tracks to it. They then sound as if they were in the same room.

## Make a bus {#bus}

1. Click “＋ Bus” at the right end of the :icon-mixer: **Mixer**.
2. Choose **Room**, **Hall**, **Stereo echo** or another kind.
3. Enter a name.

## Send a track to it {#send}

![The routing, with the level of the send and the table of all routing](../figures/en/routing.webp)

1. Click the head of the track and open :icon-route: **Routing**.
2. Under **All routing**, click ＋ in the column of the bus.
3. Under **Sends**, set the level with the knob. Higher is deeper.

When in doubt, begin near -15 dB and stop where you only just notice it. That sounds natural.

| Where it is sent from | When to use it |
|---|---|
| **Post** | The reverb goes down with the volume of the track. This is the usual way |
| **Pre** | The level does not depend on the volume of the track. Use it to keep only the reverb |

> [!TIP]
> A reverb or echo on a bus needs its mix at 100%. The buses from the menu begin that way.

## Split the outputs of an instrument {#outputs}

You can shape one part of an instrument in a channel of its own, for example to compress only the kick. This works with instruments that have several outputs, such as [SoraotoDrums](soraotodrums.md#outputs).

1. Click the header of the track and open :icon-track: **Track settings**.
2. Under **Multi-output**, choose where the sound goes. **New bus** makes a bus and connects it.
3. Set the effects and the volume of that bus.

The sound no longer plays in the track itself. Choose **Main** to bring it back.

## Turn a sound down while another plays {#ducking}

If the bass goes down for the moment of each kick, the two do not clash, and the lows are clear. This is called ducking.

1. Click the head of the track to turn down, such as the bass, and open :icon-route: **Routing**.
2. Under **Ducking**, choose the sound that triggers it from **Go down while this plays**. For drums, you can choose only the kick.
3. Set the **Amount**. Try about -3 to -6 dB first.

Attack is how fast it goes down, and release is how fast it comes back. A long release gives a pumping effect.
