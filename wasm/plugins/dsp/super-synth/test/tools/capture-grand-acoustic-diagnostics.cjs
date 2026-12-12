'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {PluginHarness, paramDef} = require('../../../../../test/helpers/plugin-harness.cjs');
const salamander = require('./analyze-issue7-physical-identification.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../../../../../');
const ARCHIVE_SHA256 = 'b7760e168494cf095344e217b0af013fc449ad033abbbdf1c65211cf11dc038b';
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const WAV_HEADER_BYTES = 56;
const CONTACT_FIELDS = Object.freeze({
  sampleIndex: 0, noteId: 1, activeBefore: 2, activeAfter: 3, activeLanes: 4,
  stringCount: 5, validMask: 6, guardHits: 7, force: 8, compressionBefore: 9,
  compressionAfter: 10, hammerVelocityBefore: 11, hammerVelocityAfter: 12,
  incidentVelocity: 13, relativeVelocity: 14, impedanceSum: 15, elasticForce: 16,
  energyResidual: 17, frozenHardness: 18, bridgeVelocity: 19, bridgeForce: 20,
  boardReturnVelocity: 21, laneBase: 22, laneStride: 9,
});
const CONTACT_VALID = Object.freeze({solvePresent: 1, resultValid: 2, bridgeValid: 4});
const TAP_SPECS = Object.freeze([
  {id: 0, name: 'final', file: 'final.wav', sampleRate: 48000, channels: 2, host: true, channelOrder: ['L', 'R'], units: 'normalized output'},
  {id: 1, name: 'transverse', file: 'transverse.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'wave velocity'},
  {id: 2, name: 'bridge_force', file: 'bridge_force.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'model force'},
  {id: 3, name: 'bridge_radiated', file: 'bridge_radiated.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'radiated bridge velocity'},
  {id: 4, name: 'longitudinal', file: 'longitudinal.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'radiation source'},
  {id: 5, name: 'contact_transient', file: 'contact_transient.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'radiation source'},
  {id: 6, name: 'dry_mix', file: 'dry_mix.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'voice source before pan/filter'},
  {id: 7, name: 'hammer_force', file: 'hammer_force.wav', sampleRate: 96000, channels: 1, host: false, channelOrder: ['mono'], units: 'model force'},
  {id: 8, name: 'voice_pre_filter', file: 'voice_pre_filter.wav', sampleRate: 96000, channels: 2, host: false, channelOrder: ['L', 'R'], units: 'voice signal before filter'},
  {id: 9, name: 'voice_post_filter', file: 'voice_post_filter.wav', sampleRate: 96000, channels: 2, host: false, channelOrder: ['L', 'R'], units: 'voice contribution after filter and amplitude'},
  {id: 10, name: 'board_pre_radiation', file: 'board_pre_radiation.wav', sampleRate: 96000, channels: 2, host: false, channelOrder: ['L', 'R'], units: 'soundboard radiation input'},
  {id: 11, name: 'board_post_radiation', file: 'board_post_radiation.wav', sampleRate: 96000, channels: 2, host: false, channelOrder: ['L', 'R'], units: 'soundboard contribution after radiation gain'},
  {id: 12, name: 'board_drive_bmt', file: 'board_drive_bmt.wav', sampleRate: 96000, channels: 3, host: false, channelOrder: ['B', 'M', 'T'], units: 'board drive including sympathetic return'},
  {id: 13, name: 'pre_decimation', file: 'pre_decimation.wav', sampleRate: 96000, channels: 2, host: false, channelOrder: ['L', 'R'], units: 'post-saturation stereo'},
  {id: 14, name: 'pre_guard', file: 'pre_guard.wav', sampleRate: 48000, channels: 2, host: true, channelOrder: ['L', 'R'], units: 'stereo before output guard'},
]);
const CELLS = Object.freeze([
  ...[32, 80, 120].map(velocity => ({pitch: 36, velocity, seconds: 10})),
  ...[32, 80, 120].map(velocity => ({pitch: 60, velocity, seconds: 5})),
  ...[32, 80, 120].map(velocity => ({pitch: 84, velocity, seconds: 5})),
].map(cell => Object.freeze({...cell, id: `m${String(cell.pitch).padStart(3, '0')}_v${String(cell.velocity).padStart(3, '0')}`})));
const BUDGET_AMENDMENT = Object.freeze({
  cumulativeChargedBefore: 3302, cumulativeCapBefore: 5264,
  diagnosticCaptures: 9, amendedCumulativeCap: 5273,
  reservedCalls: 1962, acceptanceCalls: 0,
});

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256'), stream = fs.createReadStream(file);
    stream.on('data', bytes => hash.update(bytes));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
function writeAll(fd, bytes, position = null) {
  let offset = 0;
  while (offset < bytes.length) {
    const written = fs.writeSync(fd, bytes, offset, bytes.length - offset,
      position == null ? null : position + offset);
    if (written <= 0) throw new Error('CAPTURE_WAV_WRITE_STALLED');
    offset += written;
  }
}
function floatWavHeader(frames, sampleRate, channels) {
  if (!Number.isSafeInteger(frames) || frames < 0 || frames > 0x3fffffff
      || !Number.isInteger(sampleRate) || sampleRate < 1
      || !Number.isInteger(channels) || channels < 1 || channels > 3) {
    throw new Error('CAPTURE_WAV_SHAPE_INVALID');
  }
  const dataBytes = frames * channels * 4;
  const header = Buffer.alloc(WAV_HEADER_BYTES);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(WAV_HEADER_BYTES - 8 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii'); header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * channels * 4, 28);
  header.writeUInt16LE(channels * 4, 32); header.writeUInt16LE(32, 34);
  header.write('fact', 36, 'ascii'); header.writeUInt32LE(4, 40); header.writeUInt32LE(frames, 44);
  header.write('data', 48, 'ascii'); header.writeUInt32LE(dataBytes, 52);
  return header;
}
class FloatWavWriter {
  constructor(file, sampleRate, channels) {
    this.file = file; this.sampleRate = sampleRate; this.channels = channels; this.frames = 0;
    fs.mkdirSync(path.dirname(file), {recursive: true});
    this.fd = fs.openSync(file, 'wx', 0o600);
    writeAll(this.fd, floatWavHeader(0, sampleRate, channels));
  }
  write(channelArrays) {
    if (!Array.isArray(channelArrays) || channelArrays.length !== this.channels
        || channelArrays.some(channel => !(channel instanceof Float32Array))) throw new Error('CAPTURE_WAV_CHANNEL_SHAPE');
    const frames = channelArrays[0].length;
    if (channelArrays.some(channel => channel.length !== frames)) throw new Error('CAPTURE_WAV_FRAME_MISMATCH');
    const bytes = Buffer.allocUnsafe(frames * this.channels * 4);
    let offset = 0;
    for (let frame = 0; frame < frames; frame++) {
      for (let channel = 0; channel < this.channels; channel++) {
        bytes.writeFloatLE(channelArrays[channel][frame], offset); offset += 4;
      }
    }
    writeAll(this.fd, bytes); this.frames += frames;
  }
  close() {
    if (this.fd == null) return;
    writeAll(this.fd, floatWavHeader(this.frames, this.sampleRate, this.channels), 0);
    fs.closeSync(this.fd); this.fd = null;
  }
}
function readFloatWav(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.toString('ascii', 0, 4) !== 'RIFF'
      || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('CAPTURE_WAV_RIFF_INVALID');
  let offset = 12, format = null, factFrames = null, data = null;
  while (offset + 8 <= bytes.length) {
    const tag = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4), body = offset + 8;
    if (body + size > bytes.length) throw new Error(`CAPTURE_WAV_CHUNK_TRUNCATED:${tag}`);
    if (tag === 'fmt ') format = {encoding: bytes.readUInt16LE(body), channels: bytes.readUInt16LE(body + 2), sampleRate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14)};
    if (tag === 'fact' && size >= 4) factFrames = bytes.readUInt32LE(body);
    if (tag === 'data') data = {offset: body, size};
    offset = body + size + (size & 1);
  }
  if (!format || !data || format.encoding !== 3 || format.bits !== 32 || !format.channels
      || data.size % (format.channels * 4) !== 0) throw new Error('CAPTURE_WAV_FLOAT_FORMAT_INVALID');
  const frames = data.size / (format.channels * 4);
  if (factFrames != null && factFrames !== frames) throw new Error('CAPTURE_WAV_FACT_MISMATCH');
  const channels = Array.from({length: format.channels}, () => new Float32Array(frames));
  let cursor = data.offset;
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < format.channels; channel++) {
    channels[channel][frame] = bytes.readFloatLE(cursor); cursor += 4;
  }
  return {sampleRate: format.sampleRate, channels, frames};
}
function countNonFinite(channels) {
  let count = 0;
  for (const channel of channels) for (const value of channel) if (!Number.isFinite(value)) count++;
  return count;
}
function exportNames(e) {
  const required = [
    'soraoto_supersynth_acoustic_capture_begin_block',
    'soraoto_supersynth_acoustic_capture_tap_count', 'soraoto_supersynth_acoustic_capture_tap_value',
    'soraoto_supersynth_acoustic_capture_contact_count', 'soraoto_supersynth_acoustic_capture_contact_value',
    'soraoto_supersynth_acoustic_capture_internal_frames', 'soraoto_supersynth_acoustic_capture_host_frames',
    'soraoto_supersynth_acoustic_capture_overflow_count', 'soraoto_supersynth_acoustic_capture_nonfinite_count',
    'soraoto_supersynth_acoustic_capture_duplicate_voice_frames', 'soraoto_supersynth_acoustic_capture_oversample_factor',
    'soraoto_supersynth_acoustic_capture_block_start_low', 'soraoto_supersynth_acoustic_capture_block_start_high',
    'soraoto_supersynth_acoustic_capture_reset_seed',
  ];
  const missing = required.filter(name => typeof e[name] !== 'function');
  if (missing.length) throw new Error(`CAPTURE_EXPORTS_MISSING:${missing.join(',')}`);
}
function readContactRow(e, index) {
  const get = field => e.soraoto_supersynth_acoustic_capture_contact_value(index, field);
  return {
    sampleIndex: Math.round(get(CONTACT_FIELDS.sampleIndex)), noteId: Math.round(get(CONTACT_FIELDS.noteId)),
    activeBefore: Math.round(get(CONTACT_FIELDS.activeBefore)), activeAfter: Math.round(get(CONTACT_FIELDS.activeAfter)),
    activeLanes: Math.round(get(CONTACT_FIELDS.activeLanes)), stringCount: Math.round(get(CONTACT_FIELDS.stringCount)),
    validMask: Math.round(get(CONTACT_FIELDS.validMask)), guardHits: Math.round(get(CONTACT_FIELDS.guardHits)),
    force: get(CONTACT_FIELDS.force), compressionBefore: get(CONTACT_FIELDS.compressionBefore),
    compressionAfter: get(CONTACT_FIELDS.compressionAfter), hammerVelocityBefore: get(CONTACT_FIELDS.hammerVelocityBefore),
    hammerVelocityAfter: get(CONTACT_FIELDS.hammerVelocityAfter), incidentVelocity: get(CONTACT_FIELDS.incidentVelocity),
    relativeVelocity: get(CONTACT_FIELDS.relativeVelocity), impedanceSum: get(CONTACT_FIELDS.impedanceSum),
    elasticForce: get(CONTACT_FIELDS.elasticForce), energyResidual: get(CONTACT_FIELDS.energyResidual),
    frozenHardness: get(CONTACT_FIELDS.frozenHardness), bridgeVelocity: get(CONTACT_FIELDS.bridgeVelocity),
    bridgeForce: get(CONTACT_FIELDS.bridgeForce), boardReturnVelocity: get(CONTACT_FIELDS.boardReturnVelocity),
    lanes: Array.from({length: 3}, (_, lane) => Array.from({length: CONTACT_FIELDS.laneStride}, (_, field) =>
      get(CONTACT_FIELDS.laneBase + lane * CONTACT_FIELDS.laneStride + field))),
  };
}
class BlockContinuity {
  constructor({sourceHead, captureWasmSha256, oversampleFactor = 2}) {
    this.sourceHead = sourceHead; this.captureWasmSha256 = captureWasmSha256;
    this.oversampleFactor = oversampleFactor; this.nextSample = 0;
  }
  accept(block) {
    if (block.sourceHead !== this.sourceHead || block.captureWasmSha256 !== this.captureWasmSha256) throw new Error('CAPTURE_BLOCK_PROVENANCE_MISMATCH');
    if (block.startSample !== this.nextSample) throw new Error('CAPTURE_BLOCK_SAMPLE_DISCONTINUITY');
    if (block.oversampleFactor !== this.oversampleFactor || block.internalFrames !== block.hostFrames * this.oversampleFactor) throw new Error('CAPTURE_BLOCK_RATE_MISMATCH');
    if (block.overflowCount !== 0 || block.duplicateVoiceFrames !== 0) throw new Error('CAPTURE_TRACE_OVERFLOW_OR_DUPLICATE_VOICE');
    this.nextSample += block.internalFrames;
  }
}
function traceBlockMeta(e, {hostFrames, sourceHead, captureWasmSha256}) {
  return {
    sourceHead, captureWasmSha256,
    hostFrames: e.soraoto_supersynth_acoustic_capture_host_frames(),
    internalFrames: e.soraoto_supersynth_acoustic_capture_internal_frames(),
    overflowCount: e.soraoto_supersynth_acoustic_capture_overflow_count(),
    nonfiniteCount: e.soraoto_supersynth_acoustic_capture_nonfinite_count(),
    duplicateVoiceFrames: e.soraoto_supersynth_acoustic_capture_duplicate_voice_frames(),
    oversampleFactor: e.soraoto_supersynth_acoustic_capture_oversample_factor(),
    startSample: e.soraoto_supersynth_acoustic_capture_block_start_high() * 0x100000000
      + e.soraoto_supersynth_acoustic_capture_block_start_low(),
    expectedHostFrames: hostFrames,
  };
}
function processCaptureBlock(harness, frames, options = {}) {
  if (typeof harness.e.soraoto_supersynth_acoustic_capture_begin_block !== 'function') throw new Error('CAPTURE_BEGIN_BLOCK_EXPORT_MISSING');
  harness.e.soraoto_supersynth_acoustic_capture_begin_block(frames);
  return harness.process(frames, options);
}
function drainBlock(harness, hostFrames, continuity, provenance) {
  const e = harness.e, meta = traceBlockMeta(e, {...provenance, hostFrames});
  if (meta.hostFrames !== hostFrames || meta.internalFrames !== hostFrames * meta.oversampleFactor)
    throw new Error(`CAPTURE_TRACE_FRAME_COUNT_MISMATCH:${meta.hostFrames}/${hostFrames}/${meta.internalFrames}/${meta.oversampleFactor}`);
  if (meta.oversampleFactor !== 2) throw new Error('CAPTURE_X2_OVERSAMPLING_NOT_ACTIVE');
  for (const tap of TAP_SPECS) {
    const expected = tap.host ? hostFrames : meta.internalFrames;
    if (e.soraoto_supersynth_acoustic_capture_tap_count(tap.id) !== expected) throw new Error(`CAPTURE_TAP_FRAME_COUNT_MISMATCH:${tap.name}`);
  }
  const contactCount = e.soraoto_supersynth_acoustic_capture_contact_count();
  const contacts = Array.from({length: contactCount}, (_, index) => readContactRow(e, index));
  continuity.accept(meta);
  const taps = new Map();
  for (const tap of TAP_SPECS) {
    const frames = tap.host ? meta.hostFrames : meta.internalFrames;
    const channels = Array.from({length: tap.channels}, () => new Float32Array(frames));
    for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < tap.channels; channel++)
      channels[channel][frame] = e.soraoto_supersynth_acoustic_capture_tap_value(tap.id, frame, channel);
    taps.set(tap.id, channels);
  }
  return {meta, taps, contacts};
}
function csvValue(value) {
  if (value == null || !Number.isFinite(value)) return '';
  return String(value);
}
function contactCsvHeader() {
  const columns = [
    'internal_sample_index', 'time_seconds_at_96k', 'note_id', 'contact_active_before', 'contact_active_after',
    'applied_force', 'compression_before', 'compression_after', 'hammer_velocity_before', 'hammer_velocity_after',
    'incident_velocity', 'relative_velocity', 'impedance_sum', 'elastic_force', 'energy_residual',
    'frozen_hardness', 'guard_hits', 'active_lanes_mask', 'string_count', 'bridge_velocity', 'bridge_force',
    'board_return_velocity',
  ];
  for (let lane = 0; lane < 3; lane++) columns.push(`lane_${lane}_active`, `lane_${lane}_contact_Z`, `lane_${lane}_bridge_Z`,
    `lane_${lane}_contact_incident_a`, `lane_${lane}_contact_incident_b`, `lane_${lane}_contact_outgoing_a`,
    `lane_${lane}_contact_outgoing_b`, `lane_${lane}_bridge_incident`, `lane_${lane}_bridge_pretermination_reflection`,
    `lane_${lane}_bridge_terminated_return`);
  return `${columns.join(',')}\n`;
}
function contactCsvRow(row) {
  const hasResult = (row.validMask & CONTACT_VALID.resultValid) !== 0;
  const values = [row.sampleIndex, (row.sampleIndex / 96000).toFixed(9), row.noteId, row.activeBefore, row.activeAfter,
    row.force, row.compressionBefore, row.compressionAfter, row.hammerVelocityBefore, row.hammerVelocityAfter,
    row.incidentVelocity, hasResult ? row.relativeVelocity : null, row.impedanceSum,
    hasResult ? row.elasticForce : null, hasResult ? row.energyResidual : null, row.frozenHardness,
    row.guardHits, row.activeLanes, row.stringCount,
    (row.validMask & CONTACT_VALID.bridgeValid) ? row.bridgeVelocity : null,
    (row.validMask & CONTACT_VALID.bridgeValid) ? row.bridgeForce : null,
    (row.validMask & CONTACT_VALID.bridgeValid) ? row.boardReturnVelocity : null];
  for (let lane = 0; lane < 3; lane++) {
    const active = (row.activeLanes & (1 << lane)) !== 0;
    values.push(active ? 1 : 0, ...row.lanes[lane].map(value => active ? value : null));
  }
  return `${values.map(csvValue).join(',')}\n`;
}
class ContactCsvWriter {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), {recursive: true}); this.fd = fs.openSync(file, 'wx', 0o600);
    writeAll(this.fd, Buffer.from(contactCsvHeader(), 'utf8'));
    this.first100MsSamples = 9600; this.activeSeen = false; this.separationSeen = false;
    this.tailSample = null; this.closedTrace = false; this.rows = 0; this.invalidRows = 0;
  }
  write(rows) {
    for (const row of rows) {
      if (this.closedTrace) break;
      if (row.activeBefore || row.activeAfter) this.activeSeen = true;
      const withinWindow = row.sampleIndex < this.first100MsSamples;
      if (withinWindow || !this.separationSeen) {
        writeAll(this.fd, Buffer.from(contactCsvRow(row), 'utf8')); this.rows++;
        if ((row.validMask & CONTACT_VALID.solvePresent) !== 0
            && (row.validMask & CONTACT_VALID.resultValid) === 0) this.invalidRows++;
      }
      if (!this.separationSeen && row.activeBefore && !row.activeAfter) {
        this.separationSeen = true; this.tailSample = row.sampleIndex + 1;
      }
      if (!withinWindow && this.separationSeen && row.sampleIndex >= this.tailSample) this.closedTrace = true;
      if (!withinWindow && !this.activeSeen && !this.separationSeen) this.closedTrace = true;
    }
  }
  close() { if (this.fd != null) { fs.closeSync(this.fd); this.fd = null; } }
}
function cellFor(pitch, velocity) {
  const cell = CELLS.find(value => value.pitch === pitch && value.velocity === velocity);
  if (!cell) throw new Error(`CAPTURE_CELL_NOT_AUTHORIZED:${pitch}/${velocity}`);
  return cell;
}
function requireAuthorizedBudgetCap(cap) {
  if (cap !== BUDGET_AMENDMENT.amendedCumulativeCap)
    throw new Error(`BLOCKED_ACOUSTIC_BUDGET_AMENDMENT_REQUIRED:exact cap ${BUDGET_AMENDMENT.amendedCumulativeCap} is not present`);
  return BUDGET_AMENDMENT;
}
function budgetAfterCell(ordinal) {
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > BUDGET_AMENDMENT.diagnosticCaptures)
    throw new Error('CAPTURE_BUDGET_CELL_ORDINAL_INVALID');
  return {...BUDGET_AMENDMENT, thisCellOrdinal: ordinal,
    cumulativeChargedAfterThisCell: BUDGET_AMENDMENT.cumulativeChargedBefore + ordinal};
}
async function prepareReferenceData({archivePath, outputRoot, cells = CELLS}) {
  const archive = archivePath || salamander.locateGoogleDriveArchive();
  if (!archive || !fs.existsSync(archive)) throw new Error('BLOCKED_REFERENCE_ARCHIVE_UNAVAILABLE');
  const archiveHash = await sha256File(archive);
  if (archiveHash !== ARCHIVE_SHA256) throw new Error('BLOCKED_REFERENCE_ARCHIVE_HASH_MISMATCH');
  const extractionRoot = path.join(outputRoot, 'reference', 'salamander-extracted');
  const extracted = salamander.extractReferenceFiles(archive, cells, extractionRoot);
  const sfzPath = path.join(extracted.referenceDir, salamander.SFZ_NAME);
  const sfzBytes = fs.readFileSync(sfzPath), sfzSha256 = sha256(sfzBytes);
  const sfzMember = 'SalamanderGrandPiano-SFZ+FLAC-V3+20200602/SalamanderGrandPiano-V3+20200602.sfz';
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT,
    'wasm/plugins/dsp/super-synth/test/reference/salamander-grand-piano-v3-file-hashes.json'), 'utf8'));
  if (sourceManifest.source?.archiveSha256 !== ARCHIVE_SHA256
      || sourceManifest.source?.primarySfzSha256 !== sfzSha256) throw new Error('BLOCKED_REFERENCE_SFZ_MEMBER_HASH_MISMATCH');
  const sampleHashes = new Map((sourceManifest.packageFiles || []).filter(row => row.kind === 'audio-sample')
    .map(row => [row.path, row.sha256]));
  const parsed = salamander.parseSfz(sfzBytes.toString('utf8'));
  const references = {};
  for (const cell of cells) {
    const mapping = salamander.sampleForCell(extracted.referenceDir, parsed, cell.pitch, cell.velocity);
    const sampleBytes = fs.readFileSync(mapping.sample);
    const relativeSample = path.relative(extracted.referenceDir, mapping.sample).split(path.sep).join('/');
    const member = path.posix.join(path.posix.dirname(sfzMember), relativeSample);
    const sampleSha256 = sha256(sampleBytes);
    if (sampleHashes.get(relativeSample) !== sampleSha256) throw new Error(`BLOCKED_REFERENCE_FLAC_MEMBER_HASH_MISMATCH:${cell.id}`);
    const decodedWav = execFileSync('rtk', ['run', 'flac', '-d', '-c', '--silent', mapping.sample], {maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});
    const decoded = salamander.decodeWav24Stereo(decodedWav);
    const cellRoot = path.join(outputRoot, 'reference', cell.id);
    fs.mkdirSync(cellRoot, {recursive: true});
    fs.writeFileSync(path.join(cellRoot, 'salamander-source.flac'), sampleBytes, {flag: 'wx', mode: 0o600});
    const decodedWriter = new FloatWavWriter(path.join(cellRoot, 'salamander-native-decoded.wav'), decoded.sampleRate, 2);
    decodedWriter.write([decoded.left, decoded.right]); decodedWriter.close();
    const decodedPath = path.join(cellRoot, 'salamander-native-decoded.wav');
    const transformations = {global: parsed.globalOps, region: mapping.region};
    references[cell.id] = {
      pitch: cell.pitch, velocity: cell.velocity, region: transformations,
      sfzMember, sfzSha256, sampleMember: member, sampleSha256, sampleBytes: sampleBytes.length,
      decodedSampleRate: decoded.sampleRate, decodedFrames: decoded.left.length,
      decodedWavSha256: await sha256File(decodedPath),
      evaluatorAlignedReference: 'NOT FOUND in the configured read-only reference package; Salamander native PCM only',
    };
  }
  return {archiveName: path.basename(archive), archiveSha256: archiveHash, sfzMember, sfzSha256, references};
}
function safeDatasetRoot(sourceHead) {
  if (!/^[0-9a-f]{40}$/.test(sourceHead)) throw new Error('CAPTURE_SOURCE_HEAD_INVALID');
  const root = path.resolve(REPO_ROOT, 'build', 'issue7-acoustic-diagnostics', sourceHead);
  const expectedPrefix = `${path.resolve(REPO_ROOT, 'build')}${path.sep}`;
  if (!root.startsWith(expectedPrefix)) throw new Error('CAPTURE_OUTPUT_PATH_ESCAPE');
  return root;
}
function currentHead() {
  return execFileSync('rtk', ['git', 'rev-parse', 'HEAD'], {cwd: REPO_ROOT, encoding: 'utf8'}).trim();
}
function effectivePresetSnapshot(descriptor = null) {
  const allPresets = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'wasm/plugins/dsp/super-synth/presets.json'), 'utf8'));
  const preset = allPresets.concert_grand;
  if (!preset) throw new Error('CAPTURE_CONCERT_GRAND_PRESET_MISSING');
  const declared = descriptor?.parameters || [];
  const parameters = Object.fromEntries(declared.map(def => [def.path,
    Object.hasOwn(preset, def.path) ? preset[def.path] : def.default]).sort(([a], [b]) => a.localeCompare(b)));
  return {preset: 'concert_grand', parameterCount: declared.length, parameters,
    engineConfig: preset.engine_config, resetSeedHex: '0x7f4a7c15', pedals: {sustain: false, sostenuto: false}, externalEffects: 'none'};
}
function writeReferenceNotice(root, references) {
  const provenance = path.join(REPO_ROOT, 'wasm/plugins/dsp/super-synth/test/reference/salamander-provenance');
  for (const file of ['ATTRIBUTION.md', 'LICENSE.txt', 'CALIBRATION_README.txt'])
    fs.copyFileSync(path.join(provenance, file), path.join(root, file), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(root, 'README.md'), [
    '# Issue #7 acoustic diagnostics', '',
    'Private diagnostic WAVs are raw 32-bit float captures. No acoustic PASS is claimed.',
    `Source archive SHA-256: \`${references.archiveSha256}\`.`,
    'Each per-cell reference WAV is the native Salamander SFZ sample decoded from the authenticated FLAC without gain, pan, tuning, envelope, trimming, or normalization.',
    'The effective SFZ region and transformations are recorded in the cell manifest. Evaluator-aligned PCM was not found; no substitute was fabricated.',
    'Credit: Salamander Grand Piano V3 by Alexander Holm; package distributed by FreePats. See LICENSE.txt and ATTRIBUTION.md.', '',
  ].join('\n'), {flag: 'wx', mode: 0o600});
}
function readTapBlockToWriters(block, writers) {
  for (const tap of TAP_SPECS) writers.get(tap.id).write(block.taps.get(tap.id));
}
function captureHarnessConfig(captureWasmPath) {
  const captureBuildDir = path.resolve(path.dirname(path.dirname(path.dirname(path.dirname(captureWasmPath)))));
  return {captureBuildDir, wasmRelative: path.relative(captureBuildDir, captureWasmPath)};
}
async function captureCell({cell, outputRoot, captureWasmPath, captureWasmSha256, sourceHead, diagnosticWasmSha256, releaseWasmSha256, reference, completedCellCount}) {
  const cellRoot = path.join(outputRoot, cell.id);
  fs.mkdirSync(cellRoot, {recursive: false, mode: 0o700});
  fs.cpSync(path.join(outputRoot, 'reference', cell.id), path.join(cellRoot, 'reference'),
    {recursive: true, errorOnExist: true, preserveTimestamps: true});
  const writers = new Map(TAP_SPECS.map(tap => [tap.id, new FloatWavWriter(path.join(cellRoot, tap.file), tap.sampleRate, tap.channels)]));
  const csv = new ContactCsvWriter(path.join(cellRoot, 'contact.csv'));
  const previousBuildDir = process.env.SORAOTO_WASM_BUILD_DIR;
  const {captureBuildDir, wasmRelative} = captureHarnessConfig(captureWasmPath);
  let harness;
  const continuity = new BlockContinuity({sourceHead, captureWasmSha256});
  let totalNonFinite = 0, blockCount = 0, outputGuardHits = 0, parameterSnapshot = null;
  let processed = 0, captureError = null;
  try {
    process.env.SORAOTO_WASM_BUILD_DIR = captureBuildDir;
    harness = new PluginHarness(REPO_ROOT, wasmRelative, {sampleRate: 48000, maxFrames: 128});
    exportNames(harness.e);
    if (harness.e.soraoto_supersynth_acoustic_capture_reset_seed() !== 0x7f4a7c15) throw new Error('CAPTURE_RESET_SEED_MISMATCH');
    harness.applyPreset('concert_grand');
    parameterSnapshot = effectivePresetSnapshot(harness.descriptor);
    if (!paramDef(harness.descriptor, 'oversample')) throw new Error('CAPTURE_OVERSAMPLE_PARAMETER_MISSING');
    harness.e.soraoto_plugin_reset();
    if (harness.e.soraoto_supersynth_acoustic_capture_internal_frames() !== 0) throw new Error('CAPTURE_RESET_TRACE_NOT_EMPTY');
    const totalHostFrames = cell.seconds * 48000;
    while (processed < totalHostFrames) {
      const frames = Math.min(128, totalHostFrames - processed);
      const events = processed === 0 ? [{kind: 1, noteId: 107, pitch: cell.pitch, velocity: cell.velocity / 127, offset: 0}] : [];
      processCaptureBlock(harness, frames, {events});
      const block = drainBlock(harness, frames, continuity, {sourceHead, captureWasmSha256});
      readTapBlockToWriters(block, writers); csv.write(block.contacts);
      totalNonFinite += block.meta.nonfiniteCount; blockCount++;
      processed += frames;
    }
    outputGuardHits = harness.e.soraoto_supersynth_guard_hit_count();
    if (processed !== totalHostFrames || continuity.nextSample !== totalHostFrames * 2) throw new Error('CAPTURE_TOTAL_SAMPLE_COUNT_MISMATCH');
  } catch (error) {
    captureError = error;
  } finally {
    if (harness) harness.close();
    if (previousBuildDir == null) delete process.env.SORAOTO_WASM_BUILD_DIR;
    else process.env.SORAOTO_WASM_BUILD_DIR = previousBuildDir;
    for (const writer of writers.values()) writer.close();
    csv.close();
  }
  if (captureError) {
    const partialFiles = {};
    for (const tap of TAP_SPECS) {
      const file = path.join(cellRoot, tap.file);
      if (fs.existsSync(file)) partialFiles[tap.file] = {bytes: fs.statSync(file).size, sha256: await sha256File(file)};
    }
    fs.writeFileSync(path.join(cellRoot, 'capture-failure.json'), `${JSON.stringify({
      schemaVersion: 1, cell: cell.id, sourceHead, captureWasmSha256, hostFramesCompleted: processed,
      internalFramesCompleted: continuity.nextSample, blockCount, outputGuardHits,
      error: captureError.message, partialFiles,
    }, null, 2)}\n`, {flag: 'wx', mode: 0o600});
    throw captureError;
  }
  const files = {};
  for (const tap of TAP_SPECS) {
    const file = path.join(cellRoot, tap.file), bytes = fs.statSync(file).size;
    files[tap.file] = {sha256: await sha256File(file), bytes, frames: (bytes - WAV_HEADER_BYTES) / (tap.channels * 4),
      sampleRate: tap.sampleRate, channels: tap.channels, channelOrder: tap.channelOrder, units: tap.units,
      nonfiniteSamples: countNonFinite(readFloatWav(fs.readFileSync(file)).channels)};
  }
  const contactCsv = await contactCsvMetadata(cellRoot);
  const manifest = {
    schemaVersion: 1, cell: {id: cell.id, pitchMidi: cell.pitch, velocity: cell.velocity, velocityNormalized: cell.velocity / 127,
      noteOnHostSample: 0, heldForHostFrames: cell.seconds * 48000, noteOff: 'none during capture'},
    sourceHead, builds: {captureWasmSha256, diagnosticWasmSha256, releaseWasmSha256},
    budget: {c08Terminal: true, ...budgetAfterCell(completedCellCount)},
    effectiveParameterSnapshot: parameterSnapshot,
    timing: {hostRate: 48000, internalRate: 96000, hostBlockFrames: 128, oversampleFactor: 2,
      actualInternalFrames: continuity.nextSample, outputFrames: cell.seconds * 48000, resetSeed: '0x7f4a7c15'},
    tapProvenance: Object.fromEntries(TAP_SPECS.map(tap => [tap.file, {tap: tap.name, rate: tap.sampleRate, channels: tap.channels,
      channelOrder: tap.channelOrder, units: tap.units, frames: files[tap.file].frames}])),
    guardHits: outputGuardHits, nonfiniteTraceValues: totalNonFinite,
    invalidContactRows: csv.invalidRows, blockCount, contactTrace: {rows: csv.rows, first100MsSamples: Math.min(9600, continuity.nextSample),
      separationObserved: csv.separationSeen, completeThroughSeparation: csv.separationSeen},
    reference: reference || null, files, contactCsv,
    observedErrors: {traceOverflow: 0, duplicateVoiceFrames: 0},
  };
  fs.writeFileSync(path.join(cellRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {flag: 'wx', mode: 0o600});
  return {cell: cell.id, directory: cellRoot, bytes: Object.values(files).reduce((sum, file) => sum + file.bytes, 0), manifest};
}
function directoryBytes(root) {
  let total = 0;
  for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) total += directoryBytes(file);
    else if (entry.isFile()) total += fs.statSync(file).size;
  }
  return total;
}
async function contactCsvMetadata(cellRoot) {
  const file = path.join(cellRoot, 'contact.csv');
  return {bytes: fs.statSync(file).size, sha256: await sha256File(file)};
}
function zipPaths(root, archive, items, allowOversized = false) {
  if (fs.existsSync(archive)) throw new Error(`CAPTURE_ARCHIVE_EXISTS:${path.basename(archive)}`);
  execFileSync('rtk', ['run', 'zip', '-q', '-r', archive, ...items], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
  const size = fs.statSync(archive).size;
  if (size > MAX_ARCHIVE_BYTES && !allowOversized) throw new Error(`CAPTURE_ARCHIVE_OVER_100MIB:${path.basename(archive)}:${size}`);
  return {path: archive, bytes: size, sha256: crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex')};
}
function writeArchives(outputRoot) {
  const archiveRoot = path.join(outputRoot, 'archives'); fs.mkdirSync(archiveRoot, {recursive: true});
  const archives = [];
  for (const pitch of [36, 60, 84]) {
    const group = pitch === 36 ? 'C2' : pitch === 60 ? 'C4' : 'C6';
    const cells = CELLS.filter(cell => cell.pitch === pitch).map(cell => cell.id);
    const common = ['README.md', 'ATTRIBUTION.md', 'LICENSE.txt', 'CALIBRATION_README.txt', 'reference-manifest.json'];
    const groupArchive = zipPaths(outputRoot, path.join(archiveRoot, `${group}.zip`), [...common, ...cells], true);
    if (groupArchive.bytes <= MAX_ARCHIVE_BYTES) archives.push(groupArchive);
    else {
      fs.rmSync(groupArchive.path);
      for (const cell of cells) archives.push(zipPaths(outputRoot, path.join(archiveRoot, `${group}-${cell}.zip`), [...common, cell]));
    }
  }
  return archives;
}
async function writeDeliveryManifest({outputRoot, sourceHead, rows, captureReport, archives, referenceSet}) {
  const archiveFiles = archives.map(file => ({name: path.basename(file.path), bytes: file.bytes, sha256: file.sha256}));
  const readmePath = path.join(outputRoot, 'README.md');
  const readme = {name: 'README.md', bytes: fs.statSync(readmePath).size, sha256: await sha256File(readmePath)};
  const cellManifests = rows.map(row => ({cell: row.cell, bytes: row.bytes, ...row.manifest}));
  const manifest = {
    schemaVersion: 1, sourceHead, coverage: rows.map(row => row.cell),
    protocol: {preset: 'concert_grand', hostRate: 48000, internalRate: 96000,
      hostBlockFrames: 128, oversampleFactor: 2, oneFreshInstancePerCell: true,
      noteOnHostSample: 0, heldNoteDurationsSeconds: {m036: 10, m060: 5, m084: 5},
      velocities: [32, 80, 120], tapsCapturedTogether: true, retries: 0},
    builds: cellManifests[0].builds,
    effectiveParameterSnapshot: cellManifests[0].effectiveParameterSnapshot,
    reference: {archiveName: referenceSet.archiveName, archiveSha256: referenceSet.archiveSha256,
      sfzMember: referenceSet.sfzMember, sfzSha256: referenceSet.sfzSha256,
      coverage: referenceSet.references,
      evaluatorAlignedReference: 'NOT FOUND in the configured read-only reference package; no substitute fabricated'},
    budget: captureReport.budget, cells: cellManifests, archives: archiveFiles, readme,
    acousticAcceptance: 'NOT CLAIMED', stage3: 'NOT RUN', stage4: 'NOT RUN',
  };
  const manifestPath = path.join(outputRoot, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {flag: 'wx', mode: 0o600});
  const manifestFile = {name: 'manifest.json', bytes: fs.statSync(manifestPath).size, sha256: await sha256File(manifestPath)};
  const sumFiles = [...archiveFiles, readme, manifestFile].sort((a, b) => a.name.localeCompare(b.name));
  const sumsPath = path.join(outputRoot, 'SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, `${sumFiles.map(file => `${file.sha256}  ${file.name}`).join('\n')}\n`,
    {flag: 'wx', mode: 0o600});
  const sums = {name: 'SHA256SUMS.txt', bytes: fs.statSync(sumsPath).size, sha256: await sha256File(sumsPath)};
  return {manifest, deliveryFiles: [...archiveFiles, readme, manifestFile, sums]};
}
function parseArgs(argv) {
  const args = {extractReferenceOnly: false, captureNineCells: false, approvedAcousticCallCap: null};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--extract-reference-only') args.extractReferenceOnly = true;
    else if (key === '--capture-nine-cells') args.captureNineCells = true;
    else if (key === '--approved-acoustic-call-cap') args.approvedAcousticCallCap = Number(argv[++i]);
    else if (key === '--capture-wasm') args.captureWasm = argv[++i];
    else if (key === '--diagnostic-wasm') args.diagnosticWasm = argv[++i];
    else if (key === '--release-wasm') args.releaseWasm = argv[++i];
    else if (key === '--archive') args.archive = argv[++i];
    else throw new Error(`CAPTURE_ARGUMENT_UNKNOWN:${key}`);
  }
  if (args.extractReferenceOnly === args.captureNineCells) throw new Error('CAPTURE_SELECT_EXACTLY_ONE_MODE');
  return args;
}
async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv), sourceHead = currentHead(), outputRoot = safeDatasetRoot(sourceHead);
  if (args.extractReferenceOnly) {
    fs.mkdirSync(outputRoot, {recursive: true, mode: 0o700});
    const references = await prepareReferenceData({archivePath: args.archive, outputRoot});
    writeReferenceNotice(outputRoot, references);
    const report = {sourceHead, archiveSha256: references.archiveSha256, sfzSha256: references.sfzSha256,
      coverage: Object.keys(references.references), references: references.references,
      evaluatorAlignedPcm: 'NOT FOUND in read-only input locations; Salamander native PCM prepared'};
    fs.writeFileSync(path.join(outputRoot, 'reference-manifest.json'), `${JSON.stringify(report, null, 2)}\n`, {flag: 'wx', mode: 0o600});
    return {mode: 'reference-only', sourceHead, outputRoot, coverage: report.coverage, archiveSha256: report.archiveSha256};
  }
  requireAuthorizedBudgetCap(args.approvedAcousticCallCap);
  if (!args.captureWasm || !args.diagnosticWasm || !args.releaseWasm) throw new Error('CAPTURE_BUILD_PATHS_REQUIRED');
  for (const file of [args.captureWasm, args.diagnosticWasm, args.releaseWasm]) if (!fs.existsSync(file)) throw new Error(`CAPTURE_BUILD_MISSING:${file}`);
  if (fs.existsSync(outputRoot)) throw new Error('CAPTURE_DATASET_FOR_SOURCE_HEAD_ALREADY_EXISTS');
  fs.mkdirSync(outputRoot, {recursive: true, mode: 0o700});
  const [captureWasmSha256, diagnosticWasmSha256, releaseWasmSha256] = await Promise.all([
    sha256File(args.captureWasm), sha256File(args.diagnosticWasm), sha256File(args.releaseWasm)]);
  const referenceSet = await prepareReferenceData({archivePath: args.archive, outputRoot});
  writeReferenceNotice(outputRoot, referenceSet);
  const rows = [];
  for (let index = 0; index < CELLS.length; index++) {
    const cell = CELLS[index];
    rows.push(await captureCell({cell, outputRoot, captureWasmPath: path.resolve(args.captureWasm),
      captureWasmSha256, sourceHead, diagnosticWasmSha256, releaseWasmSha256,
      reference: referenceSet.references[cell.id], completedCellCount: index + 1}));
  }
  const captureReport = {sourceHead, cells: rows.map(row => ({cell: row.cell, bytes: row.bytes,
    guardHits: row.manifest.guardHits, invalidContactRows: row.manifest.invalidContactRows,
    traceNonFiniteValues: row.manifest.nonfiniteTraceValues})),
    budget: {...BUDGET_AMENDMENT,
      cumulativeChargedAfterDiagnostics: BUDGET_AMENDMENT.cumulativeChargedBefore + BUDGET_AMENDMENT.diagnosticCaptures},
    acousticAcceptance: 'NOT CLAIMED', stage3: 'NOT RUN', stage4: 'NOT RUN'};
  fs.writeFileSync(path.join(outputRoot, 'diagnostic-capture-report.json'), `${JSON.stringify(captureReport, null, 2)}\n`, {flag: 'wx', mode: 0o600});
  const archives = writeArchives(outputRoot);
  const delivery = await writeDeliveryManifest({outputRoot, sourceHead, rows, captureReport, archives, referenceSet});
  return {mode: 'nine-cell-capture', sourceHead, outputRoot,
    cells: rows.map(row => ({cell: row.cell, bytes: row.bytes})), archives,
    deliveryFiles: delivery.deliveryFiles};
}

if (require.main === module) {
  main().then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}

module.exports = {ARCHIVE_SHA256, MAX_ARCHIVE_BYTES, WAV_HEADER_BYTES, CONTACT_FIELDS, CONTACT_VALID, BUDGET_AMENDMENT,
  TAP_SPECS, CELLS, FloatWavWriter, readFloatWav, countNonFinite, BlockContinuity,
  traceBlockMeta, processCaptureBlock, drainBlock, readContactRow, exportNames, contactCsvHeader, contactCsvRow, ContactCsvWriter, cellFor,
  prepareReferenceData, effectivePresetSnapshot, captureHarnessConfig, safeDatasetRoot, parseArgs, contactCsvMetadata,
  writeDeliveryManifest,
  requireAuthorizedBudgetCap, budgetAfterCell, main};
