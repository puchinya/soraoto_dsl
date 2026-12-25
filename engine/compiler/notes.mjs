// Notes, drums, guitar and the curves of a track.
const NOTE_PC = {c:0,d:2,e:4,f:5,g:7,a:9,b:11};

const CHORDS = {
  "C":[48,52,55,60,64,67],
  "G":[43,47,50,55,59,67],
  "Am":[45,52,57,60,64],
  "F":[41,48,53,57,60,65],
  "Dm":[50,53,57,62],
  "Em":[40,47,52,55,59,64],
  "E":[40,47,52,56,59,64],
  "A":[45,52,57,61,64],
  "D":[50,57,62,66],
};

const STANDARD_GUITAR_TUNING = [40,45,50,55,59,64]; // low E2 .. high E4

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function stripComments(src) {
  return String(src).replace(/\/\/.*$/gm, "").replace(/^\s*#.*$/gm, "");
}

/** Blocks `keyword name { ... }`. After a colon the word is a value (`instrument: guitar`), not the start of a block. */
function findBlocks(src, keyword) {
  const out = [];
  const re = new RegExp("(?<!:\\s*)\\b" + keyword + "\\s+([^\\s{]+)?\\s*\\{", "g");
  let m;
  while ((m = re.exec(src))) {
    const open = src.indexOf("{", m.index);
    let depth = 1, i = open + 1, quote = null, esc = false;
    for (; i < src.length && depth > 0; i++) {
      const ch = src[i];
      if (quote) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    if (depth !== 0) throw new Error(`Unclosed ${keyword} block near offset ${m.index}`);
    out.push({
      name: (m[1] || "").trim(),
      body: src.slice(open + 1, i - 1),
      start: m.index,
      end: i,
    });
    re.lastIndex = i;
  }
  return out;
}

function getScalar(body, key, fallback = null) {
  const re = new RegExp("\\b" + key + "\\s*:\\s*([^\\n\\r}]+)");
  const m = body.match(re);
  if (!m) return fallback;
  return m[1].trim().replace(/^["']|["']$/g, "");
}

function removeBlocks(body, blocks) {
  let s = body;
  for (const b of [...blocks].sort((a,b) => b.start-a.start)) {
    s = s.slice(0,b.start) + " ".repeat(b.end-b.start) + s.slice(b.end);
  }
  return s;
}

function midiFromNote(token) {
  const m = String(token).match(/^([a-gA-G])([#b]?)(-?\d+)$/);
  if (!m) return null;
  let pc = NOTE_PC[m[1].toLowerCase()];
  if (m[2] === "#") pc++;
  if (m[2] === "b") pc--;
  return (Number(m[3]) + 1) * 12 + pc;
}

function noteNameFromMidi(midi) {
  const names = ["c","c#","d","d#","e","f","f#","g","g#","a","a#","b"];
  const n = Math.round(midi);
  return `${names[(n % 12 + 12) % 12]}${Math.floor(n/12)-1}`;
}

function durationBeats(denom) {
  const n = Number(denom);
  return Number.isFinite(n) && n > 0 ? 4 / n : null;
}

function expandRepeats(text) {
  let s = text;
  for (let pass=0; pass<8; pass++) {
    const re = /\(([^()]*)\)\s*\*\s*(\d+)/g;
    const next = s.replace(re, (_, body, n) => Array(Number(n)).fill(body).join(" "));
    if (next === s) break;
    s = next;
  }
  return s;
}

function tokenizeSequence(text) {
  text = expandRepeats(String(text).replace(/\r/g, " ").replace(/\n/g, " "));
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i]) || text[i] === ",") {
      if (text[i] === ",") tokens.push(",");
      i++;
      continue;
    }
    const bracketAt = text.indexOf("[", i);
    const nextSpace = text.slice(i).search(/[\s,]/);
    const tokenEnd = nextSpace < 0 ? text.length : i + nextSpace;
    if (text[i] === "[" || (bracketAt >= i && bracketAt < tokenEnd)) {
      let j = bracketAt + 1, depth = 1;
      while (j < text.length && depth) {
        if (text[j] === "[") depth++;
        else if (text[j] === "]") depth--;
        j++;
      }
      tokens.push(text.slice(i,j));
      i = j;
      continue;
    }
    let j = i;
    while (j < text.length && !/[\s,]/.test(text[j])) j++;
    tokens.push(text.slice(i,j));
    i = j;
  }
  return tokens.filter(Boolean);
}

function parseChord(inner, lastPitch) {
  const parts = inner.trim().split(/\s+/).filter(Boolean);
  let anchor = lastPitch;
  const pitches = [];
  for (const p of parts) {
    const abs = midiFromNote(p);
    if (abs != null) {
      anchor = abs;
      pitches.push(abs);
    } else if (/^[+-]\d+$/.test(p)) {
      if (anchor == null) throw new Error(`Relative chord tone "${p}" has no anchor`);
      pitches.push(anchor + Number(p));
    } else {
      throw new Error(`Invalid chord tone "${p}"`);
    }
  }
  return {pitches, lastPitch: pitches[0] ?? lastPitch};
}

function parseNotes(text, trackName, voiceName = "main") {
  const tokens = tokenizeSequence(text);
  let dur = 0.5, vel = 0.8, lastPitch = null, time = 0;
  const events = [], warnings = [];

  for (let raw of tokens) {
    if (!raw || raw === ",") continue;
    let m = raw.match(/^@(\d+):$/);
    if (m) { dur = durationBeats(m[1]) ?? dur; continue; }
    m = raw.match(/^!(\d*\.?\d+):$/);
    if (m) { vel = clamp(Number(m[1]),0,1); continue; }

    let tokenDur = dur, tokenVel = vel;
    m = raw.match(/^@(\d+)(.+)$/);
    if (m) { tokenDur = durationBeats(m[1]) ?? dur; raw = m[2]; }
    m = raw.match(/^!(\d*\.?\d+)(.+)$/);
    if (m) { tokenVel = clamp(Number(m[1]),0,1); raw = m[2]; }

    if (raw === "_") { time += tokenDur; continue; }
    if (raw === "~") {
      const prev = events[events.length-1];
      if (prev) prev.duration += tokenDur;
      else warnings.push(`Track ${trackName}: tie "~" ignored without previous event`);
      time += tokenDur;
      continue;
    }

    let pitches = [];
    if (raw === ".") {
      if (lastPitch == null) throw new Error(`Track ${trackName}: "." has no previous pitch`);
      pitches = [lastPitch];
    } else if (/^[+-]\d+$/.test(raw)) {
      if (lastPitch == null) throw new Error(`Track ${trackName}: relative note ${raw} has no previous pitch`);
      lastPitch += Number(raw);
      pitches = [lastPitch];
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      const parsed = parseChord(raw.slice(1,-1), lastPitch);
      pitches = parsed.pitches;
      lastPitch = parsed.lastPitch;
    } else {
      const abs = midiFromNote(raw);
      if (abs == null) {
        warnings.push(`Track ${trackName}: unsupported note token "${raw}"`);
        continue;
      }
      lastPitch = abs;
      pitches = [abs];
    }

    if (pitches.length) {
      events.push({type:"note", time, duration:tokenDur, pitches, velocity:tokenVel, track:trackName, voice:voiceName});
    }
    time += tokenDur;
  }
  return {events, length:time, warnings};
}

function parseDrums(body, trackName) {
  const events = [], warnings = [];
  let maxSteps = 0;
  const lineRe = /([A-Za-z][\w-]*)\s+"([^"]+)"/g;
  let m;
  while ((m = lineRe.exec(body))) {
    const inst = m[1], pattern = m[2].replace(/\s/g,"");
    maxSteps = Math.max(maxSteps, pattern.length);
    [...pattern].forEach((ch,i) => {
      if (ch === ".") return;
      const mapVel = {x:.72,X:1,g:.38,o:.78,c:.82,r:.65,f:.9};
      events.push({type:"drum", drum:inst, symbol:ch, time:i*0.5, duration:.12, velocity:mapVel[ch] ?? .7, track:trackName});
      if (!(ch in mapVel)) warnings.push(`Track ${trackName}: unknown drum symbol "${ch}"`);
    });
  }
  return {events, length:maxSteps*.5, warnings};
}

function chordNameToPitches(name) {
  const m = String(name).match(/^([A-G])([#b]?)(.*)$/);
  if (!m) return CHORDS.C;
  let pc = NOTE_PC[m[1].toLowerCase()];
  if (m[2] === "#") pc++;
  if (m[2] === "b") pc--;
  const root = 48 + ((pc + 12) % 12);
  const minor = m[3].startsWith("m") && !m[3].startsWith("maj");
  const seventh = m[3].includes("7");
  const intervals = minor ? [0,7,12,15,19] : [0,7,12,16,19];
  if (seventh) intervals.push(minor ? 22 : 23);
  return intervals.map(x => root+x);
}

function parseTuning(text) {
  if (!text) return [...STANDARD_GUITAR_TUNING];
  const parts = String(text).trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 6) throw new Error(`Guitar tuning must contain 6 notes (low-to-high), got ${parts.length}`);
  const tuning = parts.map(midiFromNote);
  if (tuning.some(x => x == null)) throw new Error(`Invalid guitar tuning "${text}"`);
  return tuning;
}

function positionToPitch(stringIndex, fret, tuning) {
  const s = Number(stringIndex), f = Number(fret);
  if (!Number.isInteger(s) || s < 1 || s > 6) throw new Error(`Guitar string must be 1..6, got ${stringIndex}`);
  if (!Number.isInteger(f) || f < 0 || f > 36) throw new Error(`Guitar fret must be 0..36, got ${fret}`);
  return tuning[6-s] + f;
}

function parseGuitarPosition(token, tuning) {
  const m = String(token).match(/^s([1-6]):(\d{1,2})$/i);
  if (!m) return null;
  const stringIndex = Number(m[1]), fret = Number(m[2]);
  return {stringIndex, fret, pitch:positionToPitch(stringIndex,fret,tuning)};
}

function parseGuitarTab(text, trackName, tuning) {
  const tokens = tokenizeSequence(text);
  let dur=.5, vel=.78, time=0, lastPositions=null;
  const events=[], warnings=[];

  for (let raw of tokens) {
    if (!raw || raw === ",") continue;
    let m = raw.match(/^@(\d+):$/);
    if (m) { dur=durationBeats(m[1]) ?? dur; continue; }
    m = raw.match(/^!(\d*\.?\d+):$/);
    if (m) { vel=clamp(Number(m[1]),0,1); continue; }

    let tokenDur=dur, tokenVel=vel;
    m = raw.match(/^@(\d+)(.+)$/);
    if (m) { tokenDur=durationBeats(m[1]) ?? dur; raw=m[2]; }
    m = raw.match(/^!(\d*\.?\d+)(.+)$/);
    if (m) { tokenVel=clamp(Number(m[1]),0,1); raw=m[2]; }

    if (raw === "_") { time += tokenDur; continue; }
    if (raw === "~") {
      const affected = [];
      for (let i=events.length-1; i>=0; i--) {
        if (Math.abs(events[i].time - (time-tokenDur)) < 1e-9) affected.push(events[i]);
        else if (affected.length) break;
      }
      if (affected.length) affected.forEach(e => e.duration += tokenDur);
      else warnings.push(`Track ${trackName}: guitar tie "~" ignored`);
      time += tokenDur; continue;
    }

    let positions=[];
    if (raw === ".") {
      if (!lastPositions) throw new Error(`Track ${trackName}: guitar "." has no previous position`);
      positions=lastPositions.map(x=>({...x}));
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      positions=raw.slice(1,-1).trim().split(/\s+/).filter(Boolean).map(t=>{
        const pos=parseGuitarPosition(t,tuning);
        if (!pos) throw new Error(`Track ${trackName}: invalid guitar position "${t}"`);
        return pos;
      });
    } else {
      const pos=parseGuitarPosition(raw,tuning);
      if (!pos) {
        warnings.push(`Track ${trackName}: unsupported guitar tab token "${raw}"`);
        continue;
      }
      positions=[pos];
    }

    lastPositions=positions;
    positions.forEach((pos,i)=>{
      events.push({
        type:"note", time:time+i*0.012, duration:Math.max(.08, tokenDur-i*.005),
        pitches:[pos.pitch], velocity:tokenVel, track:trackName, voice:"guitar-tab",
        stringIndex:pos.stringIndex, fret:pos.fret, noteName:noteNameFromMidi(pos.pitch),
        articulation:positions.length>1?"tab-chord":"picked"
      });
    });
    time += tokenDur;
  }
  return {events,length:time,warnings};
}

function parseGuitar(body, trackName) {
  const tuning = parseTuning(getScalar(body,"tuning","E2 A2 D3 G3 B3 E4"));
  const tabBlocks = findBlocks(body,"tab");
  const events=[], warnings=[];
  let length=0;

  for (const tb of tabBlocks) {
    const r=parseGuitarTab(tb.body,trackName,tuning);
    events.push(...r.events); length=Math.max(length,r.length); warnings.push(...r.warnings);
  }

  const cleanBody = removeBlocks(body,tabBlocks);
  const rhythm = getScalar(cleanBody,"rhythm",null);
  if (rhythm) {
    const bodyWithoutScalars = cleanBody
      .replace(/\brhythm\s*:\s*"[^"]*"/g," ")
      .replace(/\btuning\s*:\s*"[^"]*"/g," ");
    const chordTokens = bodyWithoutScalars.match(/\b(?:[A-G](?:#|b)?(?:m|maj7|m7|7|sus2|sus4)?)\b/g) || [];
    let time=0;
    for (const chord of chordTokens.length ? chordTokens : ["C"]) {
      const pitches=CHORDS[chord] || chordNameToPitches(chord);
      for (let i=0;i<rhythm.length;i++) {
        const ch=rhythm[i];
        if (ch === ".") {time+=.5; continue;}
        if (ch === "D" || ch === "U") {
          const ordered=ch==="D"?pitches:[...pitches].reverse();
          ordered.forEach((pitch,si)=>{
            events.push({
              type:"note", time:time+si*.018, duration:Math.max(.12,.425-si*.01),
              pitches:[pitch], velocity:i===0?.85:.68, track:trackName, voice:"guitar",
              articulation:"strum-"+ch
            });
          });
        } else warnings.push(`Track ${trackName}: unsupported guitar rhythm symbol "${ch}"`);
        time+=.5;
      }
    }
    length=Math.max(length,time);
  }

  return {events,length,warnings,tuning};
}

function parseCurve(text, target, diagnostics, trackName) {
  const points=[];
  const tokens=String(text).trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const m=token.match(/^(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/);
    if (!m) {
      diagnostics.push({kind:"warning",message:`Track ${trackName}: invalid ${target} point "${token}"`});
      continue;
    }
    points.push({time:Number(m[1]),value:Number(m[2])});
  }
  points.sort((a,b)=>a.time-b.time);
  return points;
}

function parseNamedCurves(body, trackName, diagnostics) {
  const out=[];
  const re=/([A-Za-z_][\w.-]*)\s*:?\s*"([^"]*)"/g;
  let m;
  while ((m=re.exec(body))) {
    const target=m[1];
    const points=parseCurve(m[2],target,diagnostics,trackName);
    for (const p of points) out.push({type:"automation",target,time:p.time,value:p.value});
  }
  return out;
}

function parseCCBlock(body, trackName, diagnostics) {
  const out=[];
  const re=/(?:cc)?(\d{1,3})\s*:?\s*"([^"]*)"/gi;
  let m;
  while ((m=re.exec(body))) {
    const cc=Number(m[1]);
    if (cc<0 || cc>127) {
      diagnostics.push({kind:"warning",message:`Track ${trackName}: CC ${cc} is outside 0..127`});
      continue;
    }
    const points=parseCurve(m[2],`CC${cc}`,diagnostics,trackName);
    for (const p of points) out.push({type:"cc",cc,time:p.time,value:clamp(Math.round(p.value),0,127)});
  }
  return out;
}

function parsePitchBendBlock(body, trackName, diagnostics, fallbackRange) {
  const range=clamp(Number(getScalar(body,"range",fallbackRange ?? 2))||2,1,24);
  const curveMatch=body.match(/\bcurve\s*:?\s*"([^"]*)"/);
  const points=curveMatch?parseCurve(curveMatch[1],"pitch_bend",diagnostics,trackName):[];
  return {
    range,
    events:points.map(p=>({type:"pitchBend",time:p.time,semitones:clamp(p.value,-range,range),range}))
  };
}

function compile(src) {
  const diagnostics=[];
  const source=stripComments(src);
  const title=(source.match(/\btitle\s*:\s*["']([^"']+)["']/)||[])[1] || "soraotoDSL";
  let tempo=Number((source.match(/\btempo\s*:\s*(\d+(?:\.\d+)?)/)||[])[1] || 120);
  if (!Number.isFinite(tempo) || tempo<20 || tempo>320) {
    diagnostics.push({kind:"error",message:`tempo must be 20..320 (got ${tempo})`});
    tempo=120;
  }

  let trackBlocks;
  try {trackBlocks=findBlocks(source,"track");}
  catch(e){return {title,tempo,tracks:[],events:[],diagnostics:[{kind:"error",message:e.message}],length:0};}
  if (!trackBlocks.length) diagnostics.push({kind:"error",message:"No track blocks found"});

  const tracks=[], allEvents=[];
  let maxLen=0;

  for (const tb of trackBlocks) {
    const name=tb.name || `Track${tracks.length+1}`;
    const instrument=String(getScalar(tb.body,"instrument","synth")).toLowerCase();
    const gain=clamp(Number(getScalar(tb.body,"gain","0.8"))||.8,0,2);
    const pan=clamp(Number(getScalar(tb.body,"pan","0"))||0,-1,1);
    const tevents=[], controls=[];
    let tlen=0, tuning=null;
    let pitchBendRange=clamp(Number(getScalar(tb.body,"pitch_bend_range","2"))||2,1,24);

    try {
      for (const nb of findBlocks(tb.body,"notes")) {
        const voices=findBlocks(nb.body,"voice");
        if (voices.length) {
          for (const vb of voices) {
            const r=parseNotes(vb.body,name,vb.name||"voice");
            tevents.push(...r.events); tlen=Math.max(tlen,r.length);
            r.warnings.forEach(message=>diagnostics.push({kind:"warning",message}));
          }
          const remainder=removeBlocks(nb.body,voices);
          const r=parseNotes(remainder,name,"main");
          tevents.push(...r.events); tlen=Math.max(tlen,r.length);
          r.warnings.forEach(message=>diagnostics.push({kind:"warning",message}));
        } else {
          const r=parseNotes(nb.body,name,"main");
          tevents.push(...r.events); tlen=Math.max(tlen,r.length);
          r.warnings.forEach(message=>diagnostics.push({kind:"warning",message}));
        }
      }

      for (const db of findBlocks(tb.body,"drums")) {
        const r=parseDrums(db.body,name);
        tevents.push(...r.events); tlen=Math.max(tlen,r.length);
        r.warnings.forEach(message=>diagnostics.push({kind:"warning",message}));
      }

      for (const gb of findBlocks(tb.body,"guitar")) {
        const r=parseGuitar(gb.body,name);
        tevents.push(...r.events); tlen=Math.max(tlen,r.length);
        tuning=r.tuning;
        r.warnings.forEach(message=>diagnostics.push({kind:"warning",message}));
      }

      for (const ab of findBlocks(tb.body,"automation")) {
        controls.push(...parseNamedCurves(ab.body,name,diagnostics));
      }

      for (const cb of findBlocks(tb.body,"cc")) {
        controls.push(...parseCCBlock(cb.body,name,diagnostics));
      }

      for (const pb of findBlocks(tb.body,"pitch_bend")) {
        const r=parsePitchBendBlock(pb.body,name,diagnostics,pitchBendRange);
        pitchBendRange=r.range;
        controls.push(...r.events);
      }
    } catch(e) {
      diagnostics.push({kind:"error",message:e.message});
    }

    controls.sort((a,b)=>a.time-b.time);
    if (controls.length) tlen=Math.max(tlen,...controls.map(e=>e.time));
    const track={name,instrument,gain,pan,pitchBendRange,tuning,events:tevents,controls,length:tlen};
    tracks.push(track);
    allEvents.push(...tevents);
    maxLen=Math.max(maxLen,tlen);
  }

  allEvents.sort((a,b)=>a.time-b.time);
  return {title,tempo,timeSignature:[4,4],tracks,events:allEvents,diagnostics,length:maxLen};
}

export { compile };
export const helpers = {
  midiFromNote,
  noteNameFromMidi,
  durationBeats,
  positionToPitch,
  STANDARD_GUITAR_TUNING:[...STANDARD_GUITAR_TUNING],
};
