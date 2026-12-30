# DiffSinger

A singing voice synthesizer plugin that runs OpenUtau DiffSinger v2 Japanese voicebanks on WebGPU in your browser. Voicebanks and vocoders are not bundled.

## Requirements {#requirements}

A WebGPU-enabled browser is required. Where WebGPU is unavailable, synthesis returns an error and does not fall back to CPU.

## Download the plugin {#install}

1. Click :icon-plugins: **Plugins** at the bottom of the list on the left.
2. Under **Available plugins**, click **Download** next to DiffSinger.
3. Once finished, it appears under **User**.

## Add a voicebank and vocoder {#voicebanks}

Open DiffSinger under **User** and click **Add a file**, or add files from the DiffSinger screen on a track.

| Slot | Files | Required |
|---|---|---|
| `voicebanks` | OpenUtau DiffSinger v2 Japanese voicebank (`.zip` or `.ouvb`) | Required |
| `vocoders` | External NSF-HiFiGAN vocoder (`.zip`, `.oudep`, or `.onnx`). Optional when the voicebank bundles its own vocoder | Optional |

> [!CAUTION]
> DiffSinger and OpenUtau voicebanks or vocoders are not official products of soraoto. Follow the license and terms of use provided by each author.

## Let it sing {#sing}

1. Choose DiffSinger as the track [instrument](sounds.md), then select the voicebank and speaker on its screen.
2. Enter [lyrics](lyrics.md), and adjust [pitch](singing-pitch.md) or [phoneme timing](lyrics.md#phonemes) as needed.

## Main controls {#controls}

| Parameter | What it does |
|---|---|
| `level` | Output level (applied immediately without re-rendering) |
| `gender` | Vocal formant character (negative sounds deeper, positive brighter) |
| `velocity` | Consonant speed (higher values make articulation crisper) |
| `breathiness` | Breathiness offset (when supported by the voicebank) |
| `tension` | Vocal tension offset (when supported by the voicebank) |
| `energy` | Energy offset (when supported by the voicebank) |
| `voicing` | Voicing offset (when supported by the voicebank) |
| `steps` | Number of diffusion or flow-matching steps (higher improves detail at the cost of render time) |
| `depth` | Shallow diffusion depth (when supported by the voicebank) |
| `language` | Phonemizer language (`auto` or `ja`) |
