// Instruments of tracks that name no plugin, and a plan for every published song.
const assert=require("assert"),fs=require("fs"),path=require("path"),R=path.resolve(__dirname,".."),ROOT=path.resolve(R,"..");
const {presetFor,drumPresetFor,chooseInstrument}=require("../src/js/instruments.mjs"),{compile}=require("../../engine/compiler/index.mjs"),{buildPlan}=require("../../engine/compiler/plan.mjs");
const json=(...p)=>JSON.parse(fs.readFileSync(path.join(ROOT,...p),"utf8"));
const presetsOf=(file)=>{const own=path.join(ROOT,"wasm/plugins/dsp",file,"presets.json");return new Set(fs.existsSync(own)?Object.keys(JSON.parse(fs.readFileSync(own,"utf8"))):json("wasm/plugins/dsp",file,"descriptor.json").factory_presets.map(p=>p.meta.name));};
const descriptor=(id)=>{const m=/dsp\/([\w-]+)\/plugin\.wasm$/.exec(id);return m?json("wasm/plugins/dsp",m[1],"descriptor.json"):json("engine/crates/effects",id.split("/")[1],"descriptor.json");};

const track=(instrument,name=instrument)=>({instrument,name});
for(const [t,preset] of [[track("piano"),"concert_grand"],[track("grand piano"),"concert_grand"],[track("epiano"),"ep_bell"],[track("sax"),"sax_warm"],[track("synth","Lead Theme"),"supersaw_lead"],[track("bass","Sub"),"sub_bass"],[track("guitar","Rhythm"),"driven_guitar"],[track("synth","Other"),"soft_keys"]])assert.strictEqual(presetFor(t),preset,JSON.stringify(t));
assert.strictEqual(presetFor({...track("piano"),instrumentDescriptor:{params:{preset:{value:"airy_pad"}}}}),"airy_pad","a written preset wins");
assert.strictEqual(drumPresetFor(track("drums","Techno Kit")),"edm");

(async()=>{
  const songs=json("web-player/public/songs/index.json").songs,known={"super-synth":presetsOf("super-synth"),"drum-machine":presetsOf("drum-machine")};
  let automatic=0;
  for(const meta of songs){
    const ir=compile(fs.readFileSync(path.join(R,"public/songs",meta.file),"utf8"));
    const {plan,sources}=await buildPlan(ir,{
      load:(module)=>({module,descriptor:descriptor(module)}),
      choose:(t,drums)=>{const c=chooseInstrument(t,drums);automatic++;assert(known[drums?"drum-machine":"super-synth"].has(c.preset),`${meta.id}/${t.name}: no preset ${c.preset}`);return c;},
    });
    assert.strictEqual(plan.plugins.length,sources.length);
    assert(plan.tracks.every(t=>t.notes.length>0),`${meta.id}: a track without notes`);
  }
  assert(automatic>0,"no song uses the automatic choice");
  console.log("PASS instruments and plans",{songs:songs.length,automatic});
})().catch(e=>{console.error(e);process.exitCode=1;});
