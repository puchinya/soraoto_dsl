'use strict';

const path=require('node:path');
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

function verifyNoteSnapshotsAndLiveEngine2(){
  const baseline=makeHarness(),changed=makeHarness();
  try{
    prepareGrand(baseline);prepareGrand(changed);exportsReady(baseline);exportsReady(changed);
    const initial={piano_hammer_hardness:.25,piano_hammer_noise:.12,
      piano_string_unison:.2,piano_inharmonicity:.1};
    const event={kind:1,noteId:101,pitch:60,velocity:.82,offset:0};
    sameAudio(baseline.process(BLOCK,{params:parameterEvents(baseline,initial),events:[event]})[0],
      changed.process(BLOCK,{params:parameterEvents(changed,initial),events:[event]})[0],
      'same-offset parameter and note ordering');
    for(const h of [baseline,changed]){
      const observed=snapshot(h,101);
      initialOrderCheck(observed,initial,'note-on snapshot');
    }
    for(const [name,value] of Object.entries(initial))
      near(requestedParameterNormalized(changed,name),
        normalize(paramDef(changed.descriptor,name),value),
        `${name} requested value remains visible in parameter readback`);
    const updated={piano_hammer_hardness:.9,piano_hammer_noise:.85,
      piano_string_unison:.8,piano_inharmonicity:.75};
    setMany(changed,updated);
    initialOrderCheck(snapshot(changed,101),initial,'active note must retain its snapshot');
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
  }finally{baseline.close();changed.close();}

  const reference=makeHarness(),live=makeHarness();
  try{
    for(const h of [reference,live]){
      h.applyPreset('soft_piano');
      setMany(h,{engine_model:'piano',voice_drift:0,chorus_mix:0,oversample:'x1'});
      noteOn(h,501,60);
    }
    setMany(live,{piano_hammer_hardness:.95,piano_hammer_noise:.95,
      piano_string_unison:.95,piano_inharmonicity:.95});
    const a=reference.process(BLOCK,{})[0],b=live.process(BLOCK,{})[0];
    let difference=0;
    for(let c=0;c<2;c++)for(let i=0;i<BLOCK;i++)difference=Math.max(difference,Math.abs(a[c][i]-b[c][i]));
    check(difference>1e-8,`engine-2 controls must remain live (max difference ${difference})`);
  }finally{reference.close();live.close();}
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

    h.applyPreset('concert_grand');
    h.setPlain('amp_release',.01);
    const original={piano_hammer_hardness:.25,piano_hammer_noise:.12,
      piano_string_unison:.2,piano_inharmonicity:.1};
    setMany(h,original);
    h.setPlain('piano_soundboard_size',.22);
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
    while(life(h,4)>0&&elapsed<48000){h.process(BLOCK,{});elapsed+=BLOCK;}
    check(life(h,4)===0,'released grand voices must become idle before commit');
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
}

function verifyProfileAndProgramTransitions(){
  const h=makeHarness();
  try{
    prepareGrand(h);exportsReady(h);noteOn(h,701,60);
    h.setPlain('piano_soundboard_size',.37);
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
    loadProgram('acid_bass');
    near(requestedParameterNormalized(h,'engine_model'),
      normalize(paramDef(h.descriptor,'engine_model'),'wavetable'),
      'program load switches the engine to the acid bass model');
    initialOrderCheck(snapshot(h,702),beforeProgramSnapshot,
      'program load leaves the active grand note snapshot unchanged');
    loadProgram('concert_grand');
    near(requestedParameterNormalized(h,'engine_model'),
      normalize(paramDef(h.descriptor,'engine_model'),'concert_grand'),
      'program load returns the engine to the concert grand model');
    initialOrderCheck(snapshot(h,702),beforeProgramSnapshot,
      'return program load leaves the active grand note snapshot unchanged');
  }finally{h.close();}
}

verifyNoteSnapshotsAndLiveEngine2();
verifyBoardLifecycle();
verifyProfileAndProgramTransitions();
process.stdout.write('PASS grand parameter lifecycle snapshots, deferral, profile/program transitions, and engine-2 live controls\n');
