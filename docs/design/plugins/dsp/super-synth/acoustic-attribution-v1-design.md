# Issue #7 acoustic attribution v1

## Purpose and boundary

This is a bounded, test-only diagnostic for the brightness and neighboring-pitch observations in PR #8 review comment `#7519032189`. It follows the owner-approved Implementation Contract `#7519131193` (`ISSUE7_ACOUSTIC_ATTRIBUTION_V1_APPROVED`). It does not change DSP, presets, the plugin ABI, the normative specification, or the existing 1.25 brightness and pitch gates. Results are evidence for review, not product acceptance.

The production input pin is `5492f7e866005c46ce0d357e46974e8ffbbf0a0a`. The runner records its own source HEAD and SHA-256 separately, as well as both WASM hashes, build-cache identities, and the toolchain file hash. Before rendering it checks that the pinned production source, preset, interface, and CMake inputs have not drifted.

## Fixed render matrix

The matrix contains 30 cases in pitch-major, velocity-minor order, followed by C4:

- MIDI 80/81/82, 92/93/94, and 104/105/106 at integer MIDI velocities 14, 54, and 109, converted exactly as `velocity / 127`.
- MIDI 60 at literal normalized velocities 0.25, 0.55, and 0.90.
- Every case uses a new PluginHarness instance for each build, 48 kHz host rate, a 128-frame maximum block, 76,800 host frames, and deterministic note ID 1. The pitch cases receive note-off at host frame 28,800; C4 remains held for the full render.
- Both builds apply the same reset, `concert_grand` preset, and zero overrides for `voice_drift`, `lfo1_pitch`, `chorus_mix`, `sustain_pedal`, and `sostenuto_pedal`. All declared parameter values and the effective oversampling setting are read back and compared.
- The production build has guard and acoustic-capture instrumentation disabled. Its guard telemetry is explicitly `NOT_AVAILABLE` when the export is absent. The diagnostic build requires all capture exports and guard telemetry, x2 observed internal rate, complete continuity, 15/15 taps, finite output, zero guard hits, and no trace overflow or duplicate voice frames.
- Exactly one production and one diagnostic render are permitted per case. The runner records each attempt before its first audio block and stops on the first failure. It does not retry or resume.

## Capture and parity

The runner reuses `PluginHarness`, `processCaptureBlock`, `drainBlock`, `BlockContinuity`, `FloatWavWriter`, and `ContactCsvWriter`. It saves raw float32 WAVs for `final`, `transverse`, `bridge_force`, `bridge_radiated`, `longitudinal`, `contact_transient`, `dry_mix`, `hammer_force`, `voice_pre_filter`, `voice_post_filter`, `board_pre_radiation`, `board_post_radiation`, `board_drive_bmt`, `pre_decimation`, and `pre_guard`, plus contact/lane CSV and per-case provenance. It does not call reference-data or C08 helpers and does not touch canonical ledgers or counters.

After each pair, the runner compares the RIFF data payloads byte-for-byte. These are raw IEEE float32 stereo samples, so `+0` and `-0` differ. RMS or another tolerance cannot satisfy parity. The analyzer independently rechecks all file hashes and the same PCM parity before interpreting spectra.

## Pitch attribution

The unchanged piano pitch estimator analyzes the production final output with its own default same-note windows and records its actual window bounds, fitted f0 and inharmonicity B, confidence, usable partials, and uncertainty. Neighbor cases are retained as controls around MIDI 81, 93, and 105.

Independent Hann spectra use each tap's native rate, one full held-note window, 160 ms windows at 20 ms hops, and the pitch estimator's exact windows. Reports include nominal resolution (`1 / window duration`), the approximate Hann main-lobe width, local interpolated peak frequency, a declared uncertainty heuristic, signal-to-sideband prominence, relative level, and rejected peaks. Peaks must meet 8 dB local prominence and a -66 dB relative floor. A candidate within four nominal resolution bins of another eligible candidate is `AMBIGUOUS_UNRESOLVED`; it is excluded from accepted peaks and that state is propagated to every consumer. Zero padding does not improve the stated native resolution. Modes are tracked only within the same harmonic and across adjacent resolved windows. Cross-tap, neighbor-note, and estimator-window comparisons join on matching time bounds and report unmatched windows. A bounded stationary-frequency tone with an exponential power envelope is compared to a moving-frequency tone on training and held-out windows; residuals are normalized by the reported peak uncertainty with a native-resolution floor. Cross-harmonic motion is considered coherent only when aligned per-window f0 residuals agree within propagated frequency uncertainty. These are diagnostic models, not confidence intervals. Aggregate transverse samples do not identify separate string lanes.

Each center-pitch finding has exactly one terminal classification: coherent partial-frequency motion, stationary same-harmonic candidate amplitudes exchanging rank, pitch-estimator-only discrepancy, or `INCONCLUSIVE`. A rank exchange across different harmonics cannot establish a mode change. No dominant-harmonic switch is described as beating or unison; those claims remain `NOT_INFERRED`. The report includes full-held, exact estimator-window, sliding-window, transverse, bridge-radiated, final, and neighboring-note comparisons, with coverage and unresolved candidates visible.

## C4 velocity attribution

The brightness metric remains the existing left-channel normalized derivative-RMS ratio from 0–160 ms, with the unchanged 1.25 threshold. The analyzer also compares the three literal velocities over matched 0–30, 30–80, and 80–160 ms windows.

For C4, hammer and bridge force are analyzed as pulse-aligned full nonzero support with a rectangular window, no time taper, and one shared zero-padded FFT grid. The report includes positive/negative/absolute peaks, support duration, signed/absolute impulse, and shape-normalized 0–8 kHz spectral centroid and 2–8 kHz power fraction. Force signals do not receive H2/H1 metrics. Contact CSV before/after flags include sample bounds, duration, transition overlap/gap, hammer-end separation, and the measured cadence uncertainty; when the timestamp column is empty, time is derived from the sample index and observed internal rate.

All three C4 velocities are compared over matched 0–30, 30–80, and 80–160 ms windows across bridge force, transverse, bridge-radiated, dry mix, voice pre/post-filter, board pre/post-radiation, and final output. Per-tap spectra are normalized within that tap; raw values across taps are not treated as transfer gains. The unchanged left-channel normalized derivative-RMS hard/soft ratio remains separate from the 1.25 gate. Invalid and below-floor values remain explicit, and shorter contact duration alone is not treated as evidence of correct excitation.

## Tests and execution

The Node test file uses only synthetic signals and mock render callbacks. It checks the fixed matrix, attempt accounting and first-failure stop, exact float32 parity including signed zero, required tap/contact/continuity/guard failures, partial-manifest ID/order/provenance handling, safe canonical output paths, WAV hashes/shapes, missing-window alignment, same-harmonic stationary modes exchanging amplitude rank, moving chirps, unresolved close-peak exclusion, force-pulse FFT normalization, cadence-aware contact duration/impulse, and normalized derivative-RMS scaling. It performs no WASM rendering. Partial reports require `--allow-partial`, include only complete parity-valid pairs, and list both absent and non-analyzable case IDs.

The capture and analysis outputs are written under fresh `/private/tmp` paths. The private Drive package is copied through the designated local Google Drive sync folder into a new source-HEAD-named directory. The package is marked complete only after the local synced files pass size and SHA-256 readback. No raw audio, local account path, or private Drive URL belongs in the public PR report.

## Results

Execution counts, actual case coverage, parity, terminal findings, Drive readback hashes, and any blockers are recorded in `docs/status/plugins/dsp/super-synth/super-synth-status.md` after the run. No production acceptance or merge is implied.
