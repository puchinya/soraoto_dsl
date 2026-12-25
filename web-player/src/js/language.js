// Gives app.js the compiler and the MIDI conversion of the engine, and saves the MIDI file.
import * as compiler from "../engine/compiler/index.mjs";
import { buildType1, midiFilename } from "../engine/compiler/midi.mjs";

function download(bytes,name,mime){
  const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
  const a=document.createElement("a");
  a.href=url;
  a.download=name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}

window.SoraotoCompiler=compiler;
window.SoraotoMidi={
  exportMidi(ir,options={}){
    const bytes=buildType1(ir,options),filename=midiFilename(options.title||ir.title,options.garageBand);
    download(bytes,filename,"audio/midi");
    return {filename,byteLength:bytes.byteLength};
  }
};
