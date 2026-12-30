# Evidence capture

Use this document when logs, screenshots, audio observations, or other evidence are needed to review an Issue or PR.

## Storage

Keep temporary material under:

```text
.agent-state/issues/<number>/logs/
.agent-state/issues/<number>/screenshots/
```

Keep evidence local by default. Commit only a small artifact that is necessary for review or future reference; put it beside a concise `README.md` describing the OS, scenario, commit, command, and result. Keep baseline and golden test files with their tests.

## Rules

- Report the command, environment, commit, and observed result. Distinguish automated results from manual browser/audio observations.
- Do not commit full build logs, repeated warnings, private data, secrets, machine-specific paths, or large image/video/audio collections.
- Use an Issue or PR attachment for concise review evidence when needed; use CI artifacts for large logs, videos, or dumps.
- A page opening or WASM build is not evidence that interactive playback, lifecycle cleanup, or audio quality is correct. Name the exact interaction and observable result.
- Keep test fixtures and regression baselines in the test tree rather than Issue evidence storage.

## Waveform check

Required when a change can affect the sound: the engine, an instrument, an effect, any other plugin, a preset, or compiler and plan output that changes what is played. A refactoring or optimization of these counts too; there the expected result is no change.

1. **Render offline.** Never play sound for this check. Render a short song that exercises the change, before and after it, or with the new option off and on. Keep everything else the same, including seeds. Include a passage that must not change.
2. **Look at the picture.** Draw both waveforms on the same time and level scale, with the note starts marked, and open the image. Zoom in where the change acts, such as attacks, joins, and releases. Add a view that shows the property that changed when the waveform alone does not, such as a spectrum or brightness over time for a filter.
3. **Measure.** Report the numbers that fit the change, such as RMS and peak, spectrum or brightness, pitch, and the time of the first differing sample. Always check for NaN or infinity, clipping, unexpected silence, and clicks (the largest step between neighboring samples at note starts and joins).
4. **Judge.** State whether the sound changed where and how it was intended, and stayed the same elsewhere. Explain each unexpected difference, or report it as unexplained. When no change is expected, sample-identical PCM before and after is enough, and no picture is needed.
5. **Report.** Post the result as a comment on the owning Issue: the commit, the song, what was compared, the numbers, what the picture shows, and the conclusion. Link that comment from the PR instead of repeating it. Show the image to the user, and keep the image and scripts out of the commit. After a later change that can affect the sound, repeat the check and post a new comment.

A matching hash across worker counts proves only that the result is stable, not that the sound is right. The waveform check does not replace listening; report listening separately. If the check was not done, report it as `NOT RUN` with the reason.
