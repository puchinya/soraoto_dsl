'use strict';

const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const {PluginHarness,paramDef,normalize}=require('../../../../test/helpers/plugin-harness.cjs');

const ROOT=path.resolve(__dirname,'../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128;

function check(value,message){if(!value)throw new Error(message);}
function near(actual,expected,message,epsilon=2e-6){
  check(Number.isFinite(actual)&&Math.abs(actual-expected)<=epsilon,
    `${message}: got ${actual}, expected ${expected}`);
}
function makeHarness(){return new PluginHarness(ROOT,FILE,{sampleRate:48000,maxFrames:BLOCK});}
function setMany(h,values){for(const [name,value] of Object.entries(values))h.setPlain(name,value);}
function parameterEvents(h,values){
  return Object.entries(values).map(([name,value])=>{
    const def=paramDef(h.descriptor,name);
    check(def,`parameter ${name} not found`);
    return {id:Number(def.id),normalized:normalize(def,value),offset:0};
  });
}
function prepareGrand(h){
  h.applyPreset('concert_grand');
  setMany(h,{engine_model:'concert_grand',voice_mode:'poly',voice_drift:0,
    voice_lfo_spread:0,voice_age_motion:0,voice_timbre_spread:0,voice_pan_spread:0,
    chorus_mix:0,oversample:'x1',dynamic_voice_limit:false,polyphony_limit:32,
    sustain_pedal:false,sostenuto_pedal:false,amp_release:.01,
    piano_hammer_hardness:.25,piano_hammer_noise:.12,piano_string_unison:.2,
    piano_inharmonicity:.1,piano_soundboard_size:.65});
}
function exportsReady(h){
  for(const name of ['soraoto_supersynth_grand_lifecycle_diagnostic',
    'soraoto_supersynth_grand_lifecycle_test_profile_transition',
    'soraoto_supersynth_grand_contact_voice_index_for_note',
    'soraoto_supersynth_grand_contact_voice_value'])
    check(typeof h.e[name]==='function',`guard export missing ${name}`);
}
function life(h,field){return h.e.soraoto_supersynth_grand_lifecycle_diagnostic(field);}
function requestedParameterNormalized(h,name){
  const def=paramDef(h.descriptor,name),snapshot=h.controlQuery(4);
  const entry=(snapshot.values||[]).find(value=>Number(value.parameter_id)===Number(def.id));
  check(entry,`parameter snapshot missing ${name}`);
  return Number(entry.value?.normalized);
}
function voiceValue(h,noteId,field){
  const index=h.e.soraoto_supersynth_grand_contact_voice_index_for_note(noteId)|0;
  check(index>=0,`grand note ${noteId} not found`);
  return h.e.soraoto_supersynth_grand_contact_voice_value(index,field);
}
function snapshot(h,noteId){
  return [7,8,9,10].map(field=>voiceValue(h,noteId,field));
}
function noteOn(h,noteId,pitch=60){
  return h.process(BLOCK,{events:[{kind:1,noteId,pitch,velocity:.82,offset:0}]})[0];
}
function noteOff(h,noteId,pitch=60){
  return h.process(BLOCK,{events:[{kind:2,noteId,pitch,velocity:0,offset:0}]})[0];
}
function reset(h){
  h.e.soraoto_plugin_stop_processing();
  h.e.soraoto_plugin_reset();
  check((h.e.soraoto_plugin_start_processing()|0)===0,'plugin restarts after reset');
}
function sameAudio(a,b,message){
  for(let channel=0;channel<2;channel++){
    check(a[channel].length===b[channel].length,`${message}: frame count`);
    for(let i=0;i<a[channel].length;i++)
      check(Object.is(a[channel][i],b[channel][i]),`${message}: channel ${channel} frame ${i}`);
  }
}
function maximumAudioDifference(a,b){
  check(a[0].length===b[0].length&&a[1].length===b[1].length,'audio comparison frame count');
  let difference=0;
  for(let channel=0;channel<2;channel++)for(let i=0;i<a[channel].length;i++)
    difference=Math.max(difference,Math.abs(a[channel][i]-b[channel][i]));
  return difference;
}
function differentAudio(a,b,message,minimum=1e-8){
  const difference=maximumAudioDifference(a,b);
  check(difference>minimum,`${message}: max difference ${difference}`);
}
function readEngine2PreLifecycleReference(){
  const buildDir=process.env.SORAOTO_WASM_BUILD_DIR;
  const mode=process.env.ISSUE7_ENGINE2_REFERENCE_MODE;
  check(typeof buildDir==='string'&&path.isAbsolute(buildDir),
    'SORAOTO_WASM_BUILD_DIR must be set to the configured CTest build directory');
  check(mode==='scalar'||mode==='simd',
    `ISSUE7_ENGINE2_REFERENCE_MODE must be set by CTest; got ${mode}`);
  const configuredMode=fs.readFileSync(
    path.join(buildDir,'super-synth-engine2-reference-mode.txt'),'utf8').trim();
  check(configuredMode===mode,
    `CTest engine-2 reference mode ${mode} does not match configured build mode ${configuredMode}`);
  const stem=path.join(__dirname,'reference',`engine2-pre-lifecycle-${mode}`);
  const manifest=JSON.parse(fs.readFileSync(`${stem}.json`,'utf8'));
  const compressed=fs.readFileSync(`${stem}.f32le.gz`);
  const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
  check(manifest.mode===mode,`pre-lifecycle reference mode ${manifest.mode} does not match ${mode}`);
  check(hash(compressed)===manifest.compressedSha256,`pre-lifecycle ${mode} compressed reference SHA mismatch`);
  const samples=zlib.gunzipSync(compressed);
  check(hash(samples)===manifest.uncompressedSha256,`pre-lifecycle ${mode} decoded reference SHA mismatch`);
  const streams=new Map(manifest.streams.map(stream=>[`${stream.parameter}:${stream.case}`,stream]));
  return {manifest,samples,streams};
}
function compareWithPreLifecycleEngine2(audio,reference,key){
  const stream=reference.streams.get(key);
  check(stream,`pre-lifecycle engine-2 stream missing: ${key}`);
  check(audio[0].length===stream.frameCount&&audio[1].length===stream.frameCount,
    `pre-lifecycle engine-2 frame count mismatch: ${key}`);
  let maximum=0,sumSquares=0;
  for(let frame=0;frame<stream.frameCount;frame++)for(let channel=0;channel<2;channel++){
    const sampleOffset=(stream.offsetFrames+frame)*8+channel*4;
    const expected=reference.samples.readFloatLE(sampleOffset);
    const delta=Math.abs(audio[channel][frame]-expected);
    maximum=Math.max(maximum,delta);sumSquares+=delta*delta;
  }
  const rms=Math.sqrt(sumSquares/(stream.frameCount*2));
  check(maximum<=reference.manifest.numericalComparison.sameModeMaxAbsoluteTolerance,
    `engine-2 ${key} differs from pre-lifecycle ${reference.manifest.mode} reference: max=${maximum}, rms=${rms}`);
  return {maximum,rms};
}
function collectActiveNoteAudio(h,noteId,pitch,additionalBlocks=159){
  const chunks=[noteOn(h,noteId,pitch)];
  for(let block=0;block<additionalBlocks;block++)chunks.push(h.process(BLOCK,{})[0]);
  const channels=[new Float32Array(chunks.length*BLOCK),new Float32Array(chunks.length*BLOCK)];
  for(let block=0;block<chunks.length;block++)for(let channel=0;channel<2;channel++)
    channels[channel].set(chunks[block][channel],block*BLOCK);
  return channels;
}
function collectTrailingAudio(h,blocks){
  const chunks=[];
  for(let block=0;block<blocks;block++)chunks.push(h.process(BLOCK,{})[0]);
  const channels=[new Float32Array(chunks.length*BLOCK),new Float32Array(chunks.length*BLOCK)];
  for(let block=0;block<chunks.length;block++)for(let channel=0;channel<2;channel++)
    channels[channel].set(chunks[block][channel],block*BLOCK);
  return channels;
}

function verifyNoteSnapshotsAndLiveEngine2(){
  const baseline=makeHarness(),changed=makeHarness(),omitted=makeHarness();
  const engine2Reference=readEngine2PreLifecycleReference();
  const engine2ReferenceResults=[];
  try{
    prepareGrand(baseline);prepareGrand(changed);prepareGrand(omitted);
    for(const h of [baseline,changed,omitted])exportsReady(h);
    const oldValues={piano_hammer_hardness:.15,piano_hammer_noise:.25,
      piano_string_unison:.35,piano_inharmonicity:.45};
    const initial={piano_hammer_hardness:.85,piano_hammer_noise:.75,
      piano_string_unison:.65,piano_inharmonicity:.55};
    setMany(baseline,initial);
    setMany(changed,oldValues);
    setMany(omitted,oldValues);
    const event={kind:1,noteId:101,pitch:60,velocity:.82,offset:0};
    const baselineAudio=baseline.process(BLOCK,{events:[event]})[0];
    const changedAudio=changed.process(BLOCK,{params:parameterEvents(changed,initial),events:[event]})[0];
    const omittedAudio=omitted.process(BLOCK,{events:[event]})[0];
    sameAudio(baselineAudio,changedAudio,
      'same-offset parameter and note ordering');
    differentAudio(baselineAudio,omittedAudio,
      'negative control without the same-offset parameter event must not match the NEW baseline');
    for(const h of [baseline,changed]){
      const observed=snapshot(h,101);
      initialOrderCheck(observed,initial,'note-on snapshot');
    }
    initialOrderCheck(snapshot(omitted,101),oldValues,'omitted-event negative-control snapshot');
    for(const [name,value] of Object.entries(initial))
      near(requestedParameterNormalized(changed,name),
        normalize(paramDef(changed.descriptor,name),value),
        `${name} requested value remains visible in parameter readback`);
    const updated={piano_hammer_hardness:.9,piano_hammer_noise:.85,
      piano_string_unison:.8,piano_inharmonicity:.75};
    setMany(changed,updated);
    initialOrderCheck(snapshot(changed,101),initial,'active note must retain its snapshot');
    for(const [name,value] of Object.entries(updated))
      near(requestedParameterNormalized(changed,name),
        normalize(paramDef(changed.descriptor,name),value),
        `${name} updated requested value remains visible during the prepared voice`);
    sameAudio(baseline.process(BLOCK,{} )[0],changed.process(BLOCK,{})[0],
      'engine-9 output must ignore live changes to snapshotted controls');
    noteOn(changed,102,67);
    initialOrderCheck(snapshot(changed,101),initial,'older voice snapshot after a new note');
    initialOrderCheck(snapshot(changed,102),updated,'new note adopts current parameters');

    const legato=makeHarness();
    try{
      prepareGrand(legato);legato.setPlain('voice_mode','legato');
      noteOn(legato,201,60);
      const changedOnce={piano_hammer_hardness:.7,piano_hammer_noise:.6,
        piano_string_unison:.65,piano_inharmonicity:.55};
      setMany(legato,changedOnce);noteOn(legato,202,64);
      initialOrderCheck(snapshot(legato,202),changedOnce,'non-retrigger legato retarget snapshot');
      const changedAgain={piano_hammer_hardness:.4,piano_hammer_noise:.3,
        piano_string_unison:.35,piano_inharmonicity:.25};
      setMany(legato,changedAgain);legato.setPlain('legato_retrigger',true);noteOn(legato,203,67);
      initialOrderCheck(snapshot(legato,203),changedAgain,'retriggered legato snapshot');
    }finally{legato.close();}

    const steal=makeHarness();
    try{
      prepareGrand(steal);steal.setPlain('polyphony_limit',1);
      noteOn(steal,301,60);
      const stolenInto={piano_hammer_hardness:.82,piano_hammer_noise:.72,
        piano_string_unison:.62,piano_inharmonicity:.52};
      setMany(steal,stolenInto);noteOn(steal,302,65);
      initialOrderCheck(snapshot(steal,302),stolenInto,'voice-steal replacement snapshot');
    }finally{steal.close();}
  }finally{baseline.close();changed.close();omitted.close();}

  const engine2ControlValues=[
    ['piano_hammer_hardness',.15,.85],['piano_hammer_noise',.15,.85],
    ['piano_string_unison',.15,.85],['piano_inharmonicity',.15,.85],
    ['piano_soundboard_size',.15,.85]
  ];
  const renderEngine2=(name,initialValue,updatedValue)=>{
    const h=makeHarness();
    try{
      h.applyPreset('soft_piano');
      setMany(h,{engine_model:'piano',voice_drift:0,voice_lfo_spread:0,
        voice_age_motion:0,voice_timbre_spread:0,voice_pan_spread:0,
        chorus_mix:0,oversample:'x1'});
      h.setPlain(name,initialValue);noteOn(h,501,60);
      for(let i=0;i<4;i++)h.process(BLOCK,{});
      h.setPlain(name,updatedValue);
      return collectTrailingAudio(h,96);
    }finally{h.close();}
  };
  for(const [name,oldValue,newValue] of engine2ControlValues){
    const baseline=renderEngine2(name,oldValue,oldValue);
    engine2ReferenceResults.push({stream:`${name}:unchanged`,
      ...compareWithPreLifecycleEngine2(baseline,engine2Reference,`${name}:unchanged`)});
    sameAudio(baseline,renderEngine2(name,oldValue,oldValue),
      `engine-2 ${name} baseline stream is deterministic`);
    const changed=renderEngine2(name,oldValue,newValue);
    engine2ReferenceResults.push({stream:`${name}:changed`,
      ...compareWithPreLifecycleEngine2(changed,engine2Reference,`${name}:changed`)});
    differentAudio(baseline,changed,
      `engine-2 ${name} independently changes an already-active matched stream`);
  }

  const renderEngine9Live=(name,initialValue,updatedValue)=>{
    const h=makeHarness();
    try{
      prepareGrand(h);h.setPlain(name,initialValue);
      h.process(BLOCK,{events:[
        {kind:1,noteId:801,pitch:48,velocity:.76,offset:0},
        {kind:1,noteId:802,pitch:60,velocity:.82,offset:0},
        {kind:1,noteId:803,pitch:64,velocity:.7,offset:0}]});
      for(let i=0;i<48;i++)h.process(BLOCK,{});
      h.setPlain(name,updatedValue);
      return collectTrailingAudio(h,96);
    }finally{h.close();}
  };
  for(const [name,oldValue,newValue] of [
    ['piano_string_damping',.1,.9],['piano_soundboard_mix',0,.95],
    ['piano_sympathetic',0,.95],['piano_stereo_width',.05,.95]]){
    const baseline=renderEngine9Live(name,oldValue,oldValue);
    sameAudio(baseline,renderEngine9Live(name,oldValue,oldValue),
      `engine-9 ${name} matched active-note stream is deterministic`);
    differentAudio(baseline,renderEngine9Live(name,oldValue,newValue),
      `engine-9 ${name} changes an already-active matched stream`);
  }

  const renderPedalTail=(name,value)=>{
    const h=makeHarness();
    try{
      prepareGrand(h);h.setPlain('amp_release',.015);noteOn(h,811,60);noteOn(h,812,64);
      h.setPlain(name,value);
      h.process(BLOCK,{events:[
        {kind:2,noteId:811,pitch:60,velocity:0,offset:0},
        {kind:2,noteId:812,pitch:64,velocity:0,offset:0}]});
      return collectTrailingAudio(h,96);
    }finally{h.close();}
  };
  for(const name of ['sustain_pedal','sostenuto_pedal']){
    const released=renderPedalTail(name,false),held=renderPedalTail(name,true);
    differentAudio(released,held,`engine-9 ${name} independently changes the matched note-off tail`);
  }
  process.stdout.write(`ENGINE2_PRE_LIFECYCLE_PARITY ${JSON.stringify({mode:engine2Reference.manifest.mode,
    referenceWasmSha256:engine2Reference.manifest.wasmSha256,
    tolerance:engine2Reference.manifest.numericalComparison.sameModeMaxAbsoluteTolerance,
    results:engine2ReferenceResults})}\n`);
}

function initialOrderCheck(actual,expected,label){
  for(const [index,name] of ['piano_hammer_hardness','piano_hammer_noise',
    'piano_string_unison','piano_inharmonicity'].entries())near(actual[index],expected[name],`${label}: ${name}`);
}

function verifyBoardLifecycle(){
  const h=makeHarness();
  try{
    prepareGrand(h);exportsReady(h);
    noteOn(h,601,60);
    const initialClear=life(h,2),initialCommits=life(h,3),initialEffective=life(h,1);
    h.setPlain('piano_soundboard_size',.22);
    near(life(h,0),.22,'requested board size');
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.22),
      'requested board size remains visible in parameter readback');
    near(life(h,1),initialEffective,'active voice keeps effective board size');
    near(life(h,2),initialClear,'size request does not clear shared state');
    near(life(h,3),initialCommits,'size request does not commit while active');

    const beforeSameProfilePreset={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    h.applyPreset('concert_grand');
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.72),
      'same-profile preset immediately publishes its requested board size');
    near(life(h,1),beforeSameProfilePreset.effective,
      'same-profile preset immediately preserves effective board size');
    near(life(h,2),beforeSameProfilePreset.clear,
      'same-profile preset immediately preserves shared board state');
    near(life(h,3),beforeSameProfilePreset.commits,
      'same-profile preset immediately defers board-size commit');
    h.setPlain('amp_release',.01);
    const original={piano_hammer_hardness:.25,piano_hammer_noise:.12,
      piano_string_unison:.2,piano_inharmonicity:.1};
    setMany(h,original);h.setPlain('amp_release',.01);
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.72),
      'same-profile preset publishes its requested board-size value');
    h.setPlain('piano_soundboard_size',.22);
    const sameProfileProgramList=h.descriptor.program_lists.find(list=>list.programs.some(program=>program.name==='concert_grand'));
    const sameProfileProgram=sameProfileProgramList.programs.find(program=>program.name==='concert_grand');
    const beforeSameProfileProgram={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    h._controlMutation(21,{program_list_id:Number(sameProfileProgramList.id),
      program_id:Number(sameProfileProgram.id)>>>0});
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.72),
      'same-profile program immediately updates requested board-size readback');
    near(life(h,1),beforeSameProfileProgram.effective,
      'same-profile program immediately preserves effective board size');
    near(life(h,2),beforeSameProfileProgram.clear,
      'same-profile program immediately preserves shared board state');
    near(life(h,3),beforeSameProfileProgram.commits,
      'same-profile program immediately defers board-size commit');
    setMany(h,original);
    h.setPlain('piano_soundboard_size',.22);
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.22),
      'pending same-profile request is visible while grand voice remains active');
    near(life(h,2),initialClear,'same-profile preset preserves active shared state');
    near(life(h,1),initialEffective,'same-profile preset defers board-size commit');
    initialOrderCheck(snapshot(h,601),original,'same-profile preset leaves active note snapshots unchanged');
    noteOn(h,602,67);
    initialOrderCheck(snapshot(h,602),original,'overlapping note adopts current snapshots');
    near(life(h,2),initialClear,'overlapping grand note defers board-size commit');
    near(life(h,3),initialCommits,'overlapping grand note does not commit size');

    h.setPlain('sustain_pedal',true);
    noteOff(h,601,60);noteOff(h,602,67);
    h.setPlain('piano_soundboard_size',.31);
    const heldUpdate={piano_hammer_hardness:.7,piano_hammer_noise:.65,
      piano_string_unison:.6,piano_inharmonicity:.5};
    setMany(h,heldUpdate);
    noteOn(h,603,72);noteOff(h,603,72);
    initialOrderCheck(snapshot(h,601),original,'pedal-held note retains prepared snapshots');
    initialOrderCheck(snapshot(h,602),original,'second pedal-held note retains prepared snapshots');
    initialOrderCheck(snapshot(h,603),heldUpdate,'new pedal-held note adopts updated snapshots');
    check(life(h,4)>=3,'pedal-held and newly released grand voices remain active');
    near(life(h,1),initialEffective,'pedal-held voice defers board-size commit');
    h.setPlain('sustain_pedal',false);
    check(life(h,4)>0,'release-stage voices remain active until their envelopes finish');
    near(life(h,1),initialEffective,'release-stage voice defers board-size commit');
    initialOrderCheck(snapshot(h,601),original,'release-stage note retains prepared snapshots');
    initialOrderCheck(snapshot(h,602),original,'second release-stage note retains snapshots');
    initialOrderCheck(snapshot(h,603),heldUpdate,'third release-stage note retains snapshots');
    let elapsed=0;
    while(life(h,4)>0&&elapsed<480000){h.process(BLOCK,{});elapsed+=BLOCK;}
    check(life(h,4)===0,`released grand voices must become idle before commit (active=${life(h,4)}, frames=${elapsed})`);
    const beforeIdleNote={clear:life(h,2),commits:life(h,3)};
    noteOn(h,604,76);
    near(life(h,1),.31,'first note after idle commits the requested board size');
    near(life(h,2),beforeIdleNote.clear+1,'board-size commit clears shared state once');
    near(life(h,3),beforeIdleNote.commits+1,'board-size request commits once');

    h.setPlain('piano_soundboard_size',.44);
    const beforeReset={clear:life(h,2),commits:life(h,3)};
    reset(h);
    near(life(h,1),.44,'reset commits pending board size');
    near(life(h,2),beforeReset.clear+1,'reset clears shared state once');
    near(life(h,3),beforeReset.commits+1,'reset commits pending size once');
    const afterChangedReset={clear:life(h,2),commits:life(h,3)};
    reset(h);
    near(life(h,2),afterChangedReset.clear+1,'same-size reset performs only its reset clear');
    near(life(h,3),afterChangedReset.commits,'same-size reset does not create a size commit');
    const beforeSameSizeNote=life(h,2);
    noteOn(h,605,60);
    near(life(h,2),beforeSameSizeNote,'same-size note preparation preserves shared state');
  }finally{h.close();}

  verifySostenutoOnlyBoardDeferral();
  verifyRevertedBoardRequestDoesNotCommit();
  verifyPendingBoardSurvivesStealAndLegato();
}

function drainUntilGrandIdle(h,label){
  let elapsed=0;
  while(life(h,4)>0&&elapsed<480000){h.process(BLOCK,{});elapsed+=BLOCK;}
  check(life(h,4)===0,`${label}: voices reach idle (active=${life(h,4)}, frames=${elapsed})`);
  return elapsed;
}
function verifySostenutoOnlyBoardDeferral(){
  const unpedaled=makeHarness();
  let matchedUnpedaledIdleFrames;
  try{
    prepareGrand(unpedaled);noteOn(unpedaled,620,60);noteOff(unpedaled,620,60);
    matchedUnpedaledIdleFrames=drainUntilGrandIdle(unpedaled,'matched unpedaled release');
  }finally{unpedaled.close();}

  const h=makeHarness();
  try{
    prepareGrand(h);noteOn(h,621,60);h.setPlain('sostenuto_pedal',true);
    const before={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    h.setPlain('piano_soundboard_size',.28);noteOff(h,621,60);
    check(life(h,4)>0,'sostenuto-only note remains active after note-off');
    for(let elapsed=0;elapsed<matchedUnpedaledIdleFrames;elapsed+=BLOCK)h.process(BLOCK,{});
    check(life(h,4)>0,
      'sostenuto-only note remains active after the matched unpedaled release has reached idle');
    near(life(h,1),before.effective,'sostenuto-only held voice defers requested board size');
    near(life(h,2),before.clear,'sostenuto-only held voice preserves board state');
    near(life(h,3),before.commits,'sostenuto-only held voice creates no commit');
    h.setPlain('sostenuto_pedal',false);
    near(life(h,2),before.clear,'pedal release does not clear before the held voice becomes idle');
    near(life(h,3),before.commits,'pedal release does not commit before the held voice becomes idle');
    drainUntilGrandIdle(h,'sostenuto-only release');
    noteOn(h,622,67);
    near(life(h,1),.28,'first note after sostenuto-held voice idle commits board size');
    near(life(h,2),before.clear+1,'sostenuto-held pending size clears once at boundary');
    near(life(h,3),before.commits+1,'sostenuto-held pending size commits once at boundary');
  }finally{h.close();}
}
function verifyRevertedBoardRequestDoesNotCommit(){
  const h=makeHarness();
  try{
    prepareGrand(h);noteOn(h,631,60);
    const before={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    h.setPlain('piano_soundboard_size',.22);h.setPlain('piano_soundboard_size',.65);
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.65),
      'reverted board-size request is visible');
    noteOff(h,631,60);drainUntilGrandIdle(h,'reverted board request');
    const idle={clear:life(h,2),commits:life(h,3)};
    near(life(h,1),before.effective,'reverted board request preserves effective size');
    near(idle.clear,before.clear,'reverted board request does not clear shared state at idle');
    near(idle.commits,before.commits,'reverted board request does not create a commit at idle');
    noteOn(h,632,67);
    near(life(h,1),before.effective,'same-size next note keeps the effective size');
    near(life(h,2),idle.clear,'same-size next note preserves shared state');
    near(life(h,3),idle.commits,'same-size next note does not create a commit');
  }finally{h.close();}
}
function verifyPendingBoardSurvivesStealAndLegato(){
  const steal=makeHarness();
  try{
    prepareGrand(steal);steal.setPlain('polyphony_limit',1);noteOn(steal,641,60);
    const before={effective:life(steal,1),clear:life(steal,2),commits:life(steal,3)};
    steal.setPlain('piano_soundboard_size',.33);noteOn(steal,642,65);
    check(life(steal,4)>0,'voice-steal replacement remains active');
    near(life(steal,1),before.effective,'voice steal preserves effective board size');
    near(life(steal,2),before.clear,'voice steal preserves pending shared board state');
    near(life(steal,3),before.commits,'voice steal does not commit pending board size');
    noteOff(steal,642,65);drainUntilGrandIdle(steal,'voice-steal release');noteOn(steal,643,69);
    near(life(steal,1),.33,'pending board size commits after voice-steal voice becomes idle');
    near(life(steal,2),before.clear+1,'voice-steal pending size clears once at boundary');
    near(life(steal,3),before.commits+1,'voice-steal pending size commits once at boundary');
  }finally{steal.close();}
  const legato=makeHarness();
  try{
    prepareGrand(legato);legato.setPlain('voice_mode','legato');noteOn(legato,651,60);
    const before={effective:life(legato,1),clear:life(legato,2),commits:life(legato,3)};
    legato.setPlain('piano_soundboard_size',.36);noteOn(legato,652,64);
    near(life(legato,1),before.effective,'non-retrigger legato defers pending board size');
    near(life(legato,2),before.clear,'non-retrigger legato preserves board tail');
    near(life(legato,3),before.commits,'non-retrigger legato does not commit size');
    legato.setPlain('legato_retrigger',true);noteOn(legato,653,67);
    near(life(legato,1),before.effective,'retriggered legato defers pending board size');
    near(life(legato,2),before.clear,'retriggered legato preserves board tail');
    near(life(legato,3),before.commits,'retriggered legato does not commit size');
    noteOff(legato,653,67);noteOff(legato,652,64);noteOff(legato,651,60);
    drainUntilGrandIdle(legato,'legato release');noteOn(legato,654,71);
    near(life(legato,1),.36,'pending legato board size commits at next valid boundary');
    near(life(legato,2),before.clear+1,'legato pending size clears once at boundary');
    near(life(legato,3),before.commits+1,'legato pending size commits once at boundary');
  }finally{legato.close();}
}

function verifyProfileAndProgramTransitions(){
  const h=makeHarness();
  try{
    prepareGrand(h);exportsReady(h);noteOn(h,701,60);
    h.setPlain('piano_soundboard_size',.37);
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.37),
      'pending profile-transition board size remains readable');
    const before={clear:life(h,2),commits:life(h,3)};
    check((h.e.soraoto_supersynth_grand_lifecycle_test_profile_transition(0)|0)===0,
      'guard-only synthetic profile identity transition succeeds');
    near(life(h,4),0,'incompatible profile identity resets active grand voices');
    near(life(h,1),.37,'profile transition commits the pending board size');
    near(life(h,2),before.clear+1,'profile reset and board commit clear shared state once');
    near(life(h,3),before.commits+1,'profile transition commits changed board size once');
    check((h.e.soraoto_supersynth_grand_contact_voice_index_for_note(701)|0)===-1,
      'profile transition removes the old grand voice');

    noteOn(h,702,62);
    const beforeProgramSnapshot={piano_hammer_hardness:.25,piano_hammer_noise:.12,
      piano_string_unison:.2,piano_inharmonicity:.1};
    initialOrderCheck(snapshot(h,702),beforeProgramSnapshot,'pre-program note snapshot');
    const programList=h.descriptor.program_lists.find(list=>list.programs.some(program=>program.name==='acid_bass'));
    check(programList,'factory program list exposes acid_bass');
    const programByName=name=>{
      const program=programList.programs.find(item=>item.name===name);
      check(program,`factory program ${name} exists`);
      return program;
    };
    const loadProgram=name=>h._controlMutation(21,{
      program_list_id:Number(programList.id),program_id:Number(programByName(name).id)>>>0
    });
    const beforeAcidBassLoad={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    loadProgram('acid_bass');
    near(requestedParameterNormalized(h,'engine_model'),
      normalize(paramDef(h.descriptor,'engine_model'),'wavetable'),
      'program load switches the engine to the acid bass model');
    near(life(h,1),beforeAcidBassLoad.effective,'acid-bass program load immediately preserves effective board size');
    near(life(h,2),beforeAcidBassLoad.clear,'acid-bass program load immediately preserves board state');
    near(life(h,3),beforeAcidBassLoad.commits,'acid-bass program load immediately preserves commit count');
    initialOrderCheck(snapshot(h,702),beforeProgramSnapshot,
      'program load leaves the active grand note snapshot unchanged');
    const beforeGrandProgramLoad={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    loadProgram('concert_grand');
    near(requestedParameterNormalized(h,'engine_model'),
      normalize(paramDef(h.descriptor,'engine_model'),'concert_grand'),
      'program load returns the engine to the concert grand model');
    near(life(h,1),beforeGrandProgramLoad.effective,'concert-grand program load immediately preserves effective board size');
    near(life(h,2),beforeGrandProgramLoad.clear,'concert-grand program load immediately preserves board state');
    near(life(h,3),beforeGrandProgramLoad.commits,'concert-grand program load immediately preserves commit count');
    initialOrderCheck(snapshot(h,702),beforeProgramSnapshot,
      'return program load leaves the active grand note snapshot unchanged');
    h.setPlain('amp_release',.01);
    const beforeReturnedRequest={effective:life(h,1),clear:life(h,2),commits:life(h,3)};
    h.setPlain('piano_soundboard_size',.41);
    near(requestedParameterNormalized(h,'piano_soundboard_size'),
      normalize(paramDef(h.descriptor,'piano_soundboard_size'),.41),
      'returned grand program exposes its pending board-size request');
    near(life(h,1),beforeReturnedRequest.effective,'program return leaves effective board size pending');
    near(life(h,2),beforeReturnedRequest.clear,'program return preserves active shared board tail');
    near(life(h,3),beforeReturnedRequest.commits,'program return does not commit with active voice');
    noteOff(h,702,62);drainUntilGrandIdle(h,'program-return note release');noteOn(h,703,69);
    near(life(h,1),.41,'returned grand program commits pending size at next valid boundary');
    near(life(h,2),beforeReturnedRequest.clear+1,'program-return size clears once at boundary');
    near(life(h,3),beforeReturnedRequest.commits+1,'program-return size commits once at boundary');
  }finally{h.close();}
}

verifyNoteSnapshotsAndLiveEngine2();
verifyBoardLifecycle();
verifyProfileAndProgramTransitions();
process.stdout.write('PASS grand parameter lifecycle snapshots, deferral, profile/program transitions, and engine-2 live controls\n');
