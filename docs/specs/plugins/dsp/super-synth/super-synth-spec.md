# SuperSynth Product Specification

- Product: SuperSynth
- Product version: 9.0.0
- Plugin ABI: 1.0
- Status: Normative product specification
- Review state: Preset-owned grand-piano physical configuration approved by the user on 2026-09-27 for Issue [#7](https://github.com/puchinya/soraoto_dsl/issues/7); implementation in progress
- Owning implementation: `wasm/plugins/dsp/super-synth/`

## 1. Scope and authority

This document is normative for SuperSynth-specific product behavior. The shared soraotoDSL Plugin
contract remains authoritative for generic Plugin identity, compatibility, lifecycle, and ABI
behavior: [`../../../soraotoDSL/spec/03-plugin-model.md`](../../../soraotoDSL/spec/03-plugin-model.md)
and [`../../../soraotoDSL/spec/04-realtime-abi.md`](../../../soraotoDSL/spec/04-realtime-abi.md).

When a product rule conflicts with the shared Plugin contract, the shared contract wins. Stop the
affected change and return to requirements/design; do not resolve a public compatibility or ABI
conflict in implementation. The model catalog and model-level requirements are split into
[`super-synth-engine-models-spec.md`](super-synth-engine-models-spec.md).

## 2. Identity and compatibility

- SuperSynth V9 keeps Plugin ID `net.puchinya.soraotodsl.super-synth-v8` and Plugin ABI `1.0`.
- Display name is `SuperSynth v9`; product version is SemVer `9.0.0`.
- `compatible_plugin_ids` remains empty. This is an in-place release, not a replacement plugin or
  a migration release.
- The current 157 parameter IDs, paths, types, ranges, and enum values remain unchanged.
- Factory preset IDs, names, and order remain unchanged. Preset selection and parameter values are
  persisted through the shared DSL PluginConfigurationV1 contract; SuperSynth defines no separate
  persistent snapshot format.
- Metadata derived from product version, including `soraoto.preset_version`, is regenerated for
  `9.0.0`.

## 3. Canonical product sources

- `interface.soraoto` owns parameter declarations and `EngineModel` enum values.
- `presets.json` owns factory preset authoring values and identities, including every sound-affecting
  value in a complete `engine_config` for each `concert_grand` preset.
- `descriptor.json` and the metadata generators own tracked/generated Plugin descriptor metadata.
- `wasm/cmake/super_synth_metadata.py` strictly validates preset profiles and generates immutable
  profile data and ID mappings in `wasm/shared/generated/super-synth_grand_profiles.h`.
- `grand-revision6.json` owns the engine-9 physical data; `super_synth_revision6.py` validates it and
  generates `wasm/shared/generated/super-synth_grand_revision6.h`.
- `src/plugin.c` and `src/grand_keybank.h` own native real-time DSP;
  authored sound-tuning defaults do not remain in C or a separate fit header.
- Runtime `soraoto.plugin.v1` must agree with its source descriptor, and runtime `soraoto.interface`
  must embed the canonical interface source byte-for-byte.

The product specification does not duplicate all parameter declarations or factory preset values.
Use these canonical sources when exact values or identities matter.

## 4. Supported engine families

SuperSynth supports the ten stable `EngineModel` values in
[`interface.soraoto`](../../../../../wasm/plugins/dsp/super-synth/interface.soraoto). Their product
roles are:

| Value | Product role |
|---|---|
| `wavetable` | General-purpose morphing wavetable synthesizer with the shared oscillator, unison, sub/noise, filter, and modulation facilities. |
| `pluck` | Plucked-string voice with a waveguide string and resonant body/sympathetic contribution. |
| `piano` | Lighter modal struck-piano voice retained for `soft_piano` and compatibility. |
| `tine` | Struck tine/electric-key voice with resonant pickup, bell, and body components. |
| `bowed` | Bowed-string voice driven by pressure/friction with string, body, and sympathetic resonances. |
| `flute` | Breath/jet-driven air-column voice with bore partials and body resonance. |
| `reed` | Pressure-driven reed voice coupled to bore and body resonances. |
| `brass` | Pressure-driven lip voice coupled to mouthpiece, bore, and body resonances. |
| `vocal` | Glottal/formant voice with vowel morph, nasal, and chest color. |
| `concert_grand` | Full acoustic-grand physical model specified in §5 and calibrated under §6. |

These names identify the supported source families; they do not promise sample-identical acoustic
reproduction. The enum values and their meanings are product compatibility. Do not add, remove, or
repurpose a value without requirements/design review. The existing default remains `wavetable`.
Detailed current behavior and architecture ownership are documented in the model-specific spec and
design.

For ordinary piano routing, Web Player selects `concert_grand`; the explicit `soft_piano` factory
preset continues to use the lighter `piano` model. Preset identity and routing remain governed by
the canonical preset/catalog sources.

## 5. V9 concert-grand behavior

The normative mechanics, rates, note behavior, parameter timing and physical data of `concert_grand`
are in the [v3 amendment](physical-model-v3-amendment.md). It is a key-owned modal piano: all 88 keys
share one bridge and soundboard, and MIDI voices own only hammers.

It must also keep dampers, sustain and sostenuto, keyboard stereo radiation, controlled low bass
without sustained buzz, finite safe output over the supported range, and no fixed-fifth or bell-like
regression.

The rest of this section, up to the paragraph on reload, applies only to the archived revision 5
build (`SORAOTO_SUPERSYNTH_GRAND_REVISION5=ON`), except that Engine 2 keeps its stated behavior in
every build. Its behavior includes:

- dynamic hammer mass with nonlinear felt contact and velocity response;
- traveling-wave strings with register-dependent string count, unison, inharmonicity, and damping;
- explicit energy exchange between unison strings through a shared bridge junction;
- a stable, passive, reference-derived modal soundboard/radiation model;
- a shared passive sympathetic-string register with existing damper, sustain, and sostenuto behavior;
- two nonlinearly excited longitudinal modes per active low-register voice, smoothly faded out by MIDI 57;
- bridge/soundboard coupling and keyboard stereo radiation;
- damper, note release, sustain, and sostenuto response;
- controlled low-bass radiation without audible sustained buzz;
- finite, safe output across the supported pitch and velocity range;
- no synthetic fixed-fifth or bell-like regression.

The normal hammer/string path uses energy-consistent force and impedance scattering. Waveguide
clipping is not a normal stabilizer. The soundboard model is a stable effective bridge-to-radiation
proxy identified from derived Salamander metrics; the microphone recordings are not mechanical
bridge-force/bridge-velocity measurements and must not be described as the piano's measured
mechanical admittance.

Each `concert_grand` factory preset is a complete standalone `grand_piano_v1` revision-5 instrument
definition in `engine_config`. No piano-profile inheritance, partial configuration, missing-field C
fallback, runtime JSON parsing, or realtime allocation is used. Construction and calibration values
remain internal; existing public piano controls are high-level modifiers over the selected profile.
The Host applies DSL configuration, including factory preset and public parameters; SuperSynth
resolves the selected generated profile and rebuilds transient DSP caches/state as required. The
selected profile identity and `g_grand_config`, voice state, and soundboard state are runtime-derived
data, not Plugin-owned persistence.

#### Engine-9 parameter timing

The public parameter values and shared event-delivery metadata remain unchanged. The effective
timing below is specific to `concert_grand` (engine 9); it does not disable automation globally.
Requested values remain readable and are serialized through the existing Plugin configuration.
Effective per-note snapshots are transient runtime state.

- Unison (parameter ID 72) and primary stiffness/inharmonicity (ID 73) are sampled when a grand
  note is prepared, including retrigger, non-retrigger retarget, and voice steal. That note retains
  the sampled values and its string-ring geometry, fractional delays, and dispersion coefficients
  through note release. A later parameter event affects a subsequent note preparation; it does not
  retime an active note.
- Hammer hardness (ID 69) and hammer noise (ID 70) are sampled when that note's hammer is prepared.
  The existing velocity response remains active. Later changes affect subsequent hammer
  preparations and do not alter an existing note's hammer/noise filter state.
- Soundboard size (ID 74) is a shared configuration. A requested change takes effect at plugin
  initialization/reset, when an incompatible grand profile reset already clears grand state, or
  immediately before preparing a new grand note when no grand voice is active, including voices in
  release or held by pedals. While any grand voice is active, the requested value remains pending;
  a same-profile preset/program application does not bypass this boundary. Committing a changed
  value rebuilds the shared board cache and clears incompatible shared soundboard and sympathetic
  state exactly once. Committing an unchanged value does not clear tails. Other engine voices are
  unaffected.
- String damping (ID 71), soundboard mix (ID 75), sympathetic level (ID 76), stereo width (ID 77),
  sustain/sostenuto, expression, level, and pan retain their existing live behavior.
- Engine 2 (`piano`) retains its existing automation and note-retarget behavior.

No new public parameter, serialization field, Plugin export, or ABI state is introduced by this
timing policy.

The private preset-owned `engine_config.hammer.velocity_hardness_amount` controls how the validated
base hammer-hardness parameter changes effective felt hardness with note velocity. Let `h` be the
clamped public base hardness, `v` the clamped normalized note velocity, and `a` the profile-owned
amount in `[0,1]`; set `pivot = 61/127`. Revision 3 uses the historical piecewise mapping:
`h * (1 - a * ((pivot - v) / pivot))` when `v <= pivot`, and
`h + (1 - h) * a * ((v - pivot) / (1 - pivot))` when `v > pivot`; when `a == 0`, return `h`.
The mapping is continuous at the pivot and bounded in `[0,1]`. Its output controls felt exponent,
stiffness, passive contact loss, hammer mass, and the initial hammer velocity hardness factor. The
fixed launch intercept/slope remain `0.42 / 1.05`, and hammer-noise scaling continues to use base
hardness. The field is private preset configuration, not a public parameter or DSL field.

Revision 4 adds three private `concert_grand` hammer profile values:
`velocity_launch_scale_low` and `velocity_launch_scale_mid` in `[0.35,1]`, and
`velocity_hardness_scale_bass` in `[0,2]`. With normalized velocity `v`, pivot `61/127`, and
fixed smoothstep register gates `g_low`, `g_mid`, and `g_h` over MIDI ranges 33–42, 48–57, and
36–45 respectively, compute `v_launch = clamp(pivot + launch_scale*(v-pivot),0,1)`, where
`launch_scale = 1-g_low*(1-L)-g_mid*(1-M)`. Compute
`amount_eff = clamp(velocity_hardness_amount*(1+g_h*(H-1)),0,1)`. The existing hammer launch law
uses `v_launch`; felt hardness uses the original `v` and `amount_eff` both at note-on/retarget and
during active contact. The final output gain continues to use original note velocity. At `L=M=H=1`
the revision-3 path is taken exactly. These are private profile values, not public parameters, DSL
fields, or Plugin ABI state.

Revision 5 adds the required private `hammer.velocity_hardness_scale_treble` value `T` in `[0.5,2]`,
defaulting to `1`. From the clamped normalized key `key=clamp((pitch-21)/87,0,1)`, compute
`t=clamp((key-tenor_to_treble_start)/(tenor_to_treble_end-tenor_to_treble_start),0,1)` and the
independent smoothstep `g_t=t*t*(3-2*t)`. Preserve the existing linear `grand_zone_weights` used for
bridge and soundboard mixing. First compute the revision-4 effective hardness amount
`legacy_amount=clamp(velocity_hardness_amount*(1+g_bass*(bass_scale-1)),0,1)`, then
`effective_amount = legacy_amount` when `T==1`, otherwise
`clamp(legacy_amount*(1+g_t*(T-1)),0,1)`. At `T==1`, retain the revision-4 arithmetic and early-return
path exactly. Apply this amount through the existing felt mapping at note-on, retarget, and active
hammer contact. `T` is private preset data, not a public parameter, DSL field, or Plugin ABI change.

Revision 3 retains the velocity-independent passive string termination loss introduced in revision 2. Velocity
affects hammer excitation/hardness and the existing final velocity gain, while passive boundary decay
depends on pitch and the semantic string-damping control. Applying the same per-circulation scalar loss
at every pitch must not cause faster decay per second solely because higher notes have shorter string
periods. This decay-time normalization does not alter low-pass/HF filters, dispersion, bridge impedance,
soundboard, or radiation behavior.

On reload, the Host reapplies the persisted DSL PluginConfigurationV1; SuperSynth resolves the
factory profile and rebuilds transient caches and DSP state from that configuration. Plugin-owned
persistent snapshot/load state is absent. A test-only second complete grand profile demonstrates
that a new piano can be authored and generated without changing C source.

Changes for this V9 task target the `concert_grand` implementation and its behavior. Other engine
families remain documented and covered by their existing compatibility/regression evidence; do not
retune unrelated engine models or factory presets as part of piano calibration.

`soundboard_mix=0` remains a diagnostic bypass of the soundboard contribution. It is not a master
gain or spectral-balance workaround.

## 6. Real-piano calibration requirements

Use **Salamander Grand Piano V3 only** as the real-piano calibration source. It is Alexander Holm's
Yamaha C5 recording, published by FreePats under Creative Commons Attribution 3.0 Unported (CC BY
3.0). The best-quality package is
`SalamanderGrandPiano-SFZ+FLAC-V3+20200602.tar.gz` (SFZ+FLAC, 48 kHz, 24-bit). The source was
recorded in AB stereo with two AKG C414 microphones about 12 cm above the strings. Attribute the
source as “Salamander Grand Piano V3, Alexander Holm, FreePats” and link the [source page](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html)
and [CC BY 3.0 license](https://creativecommons.org/licenses/by/3.0/); do not imply endorsement.
Identify modifications when distributing modified reference artifacts. CC BY 3.0 permits analysis
and calibration use subject to its attribution and notice terms.

The source's SFZ structure defines playable MIDI notes 21–108 (A0–C8), 30 main pitch centers
sampled every minor third from A0 (`21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60,
63, 66, 69, 72, 75, 78, 81, 84, 87, 90, 93, 96, 99, 102, 105, 108`), and 16 velocity layers.
Preserve these exact MIDI velocity ranges; do not replace them with an invented linear split:

| Layer | MIDI velocity | Layer | MIDI velocity |
|---:|:---:|---:|:---:|
| 1 | 1–26 | 9 | 65–72 |
| 2 | 27–34 | 10 | 73–80 |
| 3 | 35–36 | 11 | 81–88 |
| 4 | 37–43 | 12 | 89–96 |
| 5 | 44–46 | 13 | 97–104 |
| 6 | 47–50 | 14 | 105–112 |
| 7 | 51–56 | 15 | 113–120 |
| 8 | 57–64 | 16 | 121–127 |

Create one direct-reference entry for each recorded pitch center and layer (30 × 16 = **480 cells**).
For full-range validation, render every key at one representative velocity per layer, calculated
from `round((lovel + hivel) / 2)`: `14, 31, 36, 40, 45, 49, 54, 61, 69, 77, 85, 93, 101, 109,
117, 124`. Evaluate all MIDI 21–108 keys at all 16 layers (88 × 16 = **1,408 render cells**).
Evaluate every adjacent semitone pair at every layer (87 × 16 = **1,392 comparisons**). Keep each
key/layer result visible; an aggregate score cannot hide a local failure.

At direct pitch centers, compare all layers against numeric metrics derived from the corresponding
Salamander source samples. At the 58 non-center keys, interpolate metrics between neighboring
pitch centers at the same layer; use one-sided reference behavior at keyboard edges. Never interpolate
or pitch-shift waveforms and represent the result as an original recording.

Measure harmonic ratios h2/h1 through h5/h1, spectral centroid, energy above 2 kHz, attack and early
brightness, inharmonic spectral spread, output RMS/energy and peak progression, transient/hammer
response, attack and decay behavior, stereo width/localization from the AB recording, and release /
damper response. Remove DC and align note onset; compare equivalent windows. Normalize only
shape-specific spectral windows. Do not normalize away level progression across velocity layers;
velocity response must change contact/brightness as well as level. At each direct Salamander pitch,
if the reference materially brightens from low to high velocity, the SuperSynth response must not
materially darken there. Check every direct pitch individually, including MIDI 21, 24, and 27; the
aggregate 75% brightness criterion cannot hide a direct-pitch inversion. Compare dynamic span at
each direct pitch, with an absolute synth-versus-reference span error no greater than 8 dB unless a
tighter evidence-backed design threshold is recorded. Calibrate in the approved order:
hammer/felt response, velocity hardness, hammer noise/attack, string harmonics, dispersion and
inharmonicity, damping/decay, unison, bridge, soundboard, low-register mode suppression,
release/damper, sustain/sostenuto, stereo radiation, preset defaults, and output gain last.

Use broad physically meaningful tolerances and evaluate each key/layer and continuity comparison
individually. Tuning may not improve an aggregate average while causing a new severe cell failure.
For this physical-model delta, each of the 1,408 full-range single-note cells includes note-on,
sustain, note-off, and release phases with hard checks for finite output, pitch, finite decay, and
stuck tails. Every such cell must peak below 0 dBFS in normal operation, and the emergency final
output guard must not activate in the matrix. The test threshold must not be set to the guard ceiling.
Raw audio remains in the private reference store and is excluded from Git and the distributed plugin.
Commit only numeric derived metrics and source provenance needed for reproducible regression. Do not
commit private Drive IDs/URLs, credentials, account identifiers, or absolute local paths. No other
real-piano source is calibration truth for this V9 work.

### Issue #7 physical-fit v4 recovery gates

The approved Issue #7 physical-fit v4 recovery is an implementation-only calibration procedure. It
does not change SuperSynth's public behavior, Plugin ABI, or any official quality threshold. It may
evaluate only the existing `initial_velocity_velocity_scale`, `velocity_hardness_amount`, and
`stiffness_soft` preset values inside the already approved ±10% box. Historical v3 measurements,
WAVs, and the v3 terminal failure remain immutable; v4 reuses their audio read-only and charges only
new captures against the approved 5,213-call cumulative ceiling.

Candidate eligibility is determined by the unchanged direct-reference hard gates over the seven
fixed MIDI stress cells. Non-finite output, output-guard activity, clipping, ambiguous capture, or
evidence-identity drift stops the recovery. A lower research loss cannot override a failed official
gate. Selection, the fixed 25-cell confirmation matrix, and four fixed headroom clips must pass
before the two-file production preset promotion. Twelve instrumented-test versus distributable
release audio pairs must meet the existing per-sample `1e-6` equivalence bound before the original
486-cell Stage3 and 1,423-cell Stage4 acceptance runs. Stage4 is gated on fresh Stage3 PASS.

## 7. Conformance

Identity, enum/model compatibility, preset/configuration selection, and runtime behavior require
deterministic regression evidence. Existing model and cross-cutting evidence includes:

- `plugin-interface-v1.test.js` for source and runtime interface/identity contract;
- `synth-quality.test.js`, `supersynth-core-quality.test.js`, `supersynth-v7-quality.test.js`, and
  `supersynth-v7-lifecycle.test.js` for general synth behavior and lifecycle;
- `instrument-presets.test.js` for catalog-to-engine assignments;
- `concert-grand-regression.test.js`, `salamander-reference-fixture.test.js`,
  `supersynth-v9-full-range-calibration.test.js`,
  `piano-realism-regression.test.js`, `piano-click-regression.test.js`, and
  `piano-voice-steal-regression.test.js` for piano-specific behavior;
- `playback-safety-regression.test.js` and `oversampling-quality.test.js` for cross-cutting safety
  and signal-quality behavior.

Grand profile conformance additionally requires positive and negative schema fixtures, exact array
length/range/finite-value validation, byte-identical repeated metadata/profile generation, factory
and program profile application, profile-switch clearing/cache invalidation, non-grand defaulting,
DSL preset-ID roundtrip, rejection of incomplete or unknown profiles, and an in-memory second-profile generation
test. The Salamander calibration tool must emit a validated profile and update only the selected
preset's `engine_config` when asked to write a profile.

The key-owned engine 9 is verified as stated in the [v3 amendment](physical-model-v3-amendment.md).

For the archived revision 5 build, engine-9 note-prepared parameter and shared soundboard commit timing requires the
focused `grand-parameter-lifecycle.test.js` regression described in the SuperSynth design. It must
verify snapshot stability, deferred/once-only shared-state clearing, requested-value round trips,
unchanged engine-2 behavior, and the controls that remain live.

Run the full-range physical lifecycle and acoustic gates against the production standard SIMD128
build. For every required cell, production output must remain finite and within pitch tolerance, stay
below 0 dBFS without activating the emergency output guard, release finitely after note-off, and leave
no stuck voice. Scalar/SIMD differential measurements and relative SIMD/CPU speed targets are
informational implementation diagnostics; they do not replace or block these production behavior
requirements.

Passing a build or launching the Web Player is not evidence of direct audio behavior. Report
deterministic test results separately from optional/manual listening evidence. Real-reference derived
targets must be reproducible. Existing V9 concert-grand thresholds must not be widened without
measured evidence and design review.

## 8. Versioning and change control

A product version bump does not by itself require a Plugin ID change. This approved Issue does not
bump Plugin ABI or DSL/preset version numbers; internal grand profile revision 3 is not a product
version or ABI change. Other public Plugin identity, ABI, parameter, enum, or preset-identity changes require
requirements/design review. A change to an engine's product role must update this product spec and
its model-specific spec before implementation. A conflict with the shared normative Plugin contract
blocks the conflicting work until design/specification resolution.
