(() => {
"use strict";
/* Ogg Opus (RFC 7845, RFC 3533): a royalty-free lossy format. The browser encodes the packets, this file writes the container. */
const RATE=48000,CHUNK=RATE/10;
const CRC=new Uint32Array(256);
for(let i=0;i<256;i++){let r=i<<24;for(let j=0;j<8;j++)r=r&0x80000000?(r<<1)^0x04c11db7:r<<1;CRC[i]=r>>>0;}
function crc(bytes){let c=0;for(const b of bytes)c=((c<<8)^CRC[(c>>>24)^b])>>>0;return c;}
const text=s=>new TextEncoder().encode(s);
function join(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}

function page(packets,{granule,sequence,serial,first=false,last=false}){
  const lacing=[];for(const p of packets){for(let n=p.length;n>=255;n-=255)lacing.push(255);lacing.push(p.length%255);}
  if(lacing.length>255)throw new Error("Ogg page has too many segments");
  const head=new Uint8Array(27+lacing.length),v=new DataView(head.buffer);
  head.set(text("OggS"));head[5]=(first?2:0)|(last?4:0);v.setBigUint64(6,BigInt(granule),true);
  v.setUint32(14,serial,true);v.setUint32(18,sequence,true);head[26]=lacing.length;head.set(lacing,27);
  const out=join([head,...packets]);new DataView(out.buffer).setUint32(22,crc(out),true);return out;
}
function opusHead(channels,preSkip){
  const h=new Uint8Array(19),v=new DataView(h.buffer);h.set(text("OpusHead"));h[8]=1;h[9]=channels;
  v.setUint16(10,preSkip,true);v.setUint32(12,RATE,true);return h;
}
function opusTags(title){
  const vendor=text("soraotoDSL"),comments=title?[text(`TITLE=${title}`)]:[],size=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n,true);return b;};
  return join([text("OpusTags"),size(vendor.length),vendor,size(comments.length),...comments.flatMap(c=>[size(c.length),c])]);
}
/* packets: [{data, samples}] at 48 kHz; frames: length of the source, so that padding is trimmed. */
function mux(packets,{channels,preSkip,frames,title="",serial=1}){
  const pages=[page([opusHead(channels,preSkip)],{granule:0,sequence:0,serial,first:true}),page([opusTags(title)],{granule:0,sequence:1,serial})];
  const total=preSkip+frames;let at=0,sequence=2;
  for(let i=0;i<packets.length&&at<total;){
    const group=[];let segments=0;
    while(i<packets.length&&at<total&&group.length<50){const p=packets[i],n=Math.floor(p.data.length/255)+1;if(segments+n>255)break;segments+=n;group.push(p.data);at+=p.samples;i++;}
    if(!group.length)throw new Error("Opus packet is too large");
    const last=at>=total||i===packets.length;
    pages.push(page(group,{granule:Math.min(at,total),sequence:sequence++,serial,last}));
  }
  if(at<total)throw new Error("Opus stream is shorter than the audio");
  return join(pages);
}
async function encode(buffer,{normalize=false,bitrate=160000,title=""}={}){
  if(buffer.sampleRate!==RATE)throw new Error(`Opus export needs ${RATE} Hz audio`);
  const channels=Math.min(2,buffer.numberOfChannels||1),frames=buffer.length,config={codec:"opus",sampleRate:RATE,numberOfChannels:channels,bitrate};
  if(typeof AudioEncoder==="undefined"||!(await AudioEncoder.isConfigSupported(config)).supported)throw new Error("This browser cannot encode Opus; use Render WAV");
  const source=[];for(let c=0;c<channels;c++)source.push(buffer.getChannelData(c));
  let peak=0;if(normalize)for(const d of source)for(const x of d)peak=Math.max(peak,Math.abs(x));
  const scale=normalize&&peak>1e-9?Math.min(1,.999/peak):1;
  const packets=[];let head=null,failure=null;
  const encoder=new AudioEncoder({error:e=>{failure=e;},output:(chunk,meta)=>{
    const d=meta?.decoderConfig?.description;if(d&&!head)head=new Uint8Array(ArrayBuffer.isView(d)?d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength):d.slice(0));
    const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);packets.push({data,samples:Math.round((chunk.duration||20000)*RATE/1e6)});
  }});
  try{
    encoder.configure(config);
    /* The padding pushes the encoder delay and the last partial packet out. */
    for(let at=0;at<frames+CHUNK;at+=CHUNK){
      const data=new Float32Array(CHUNK*channels);
      for(let c=0;c<channels;c++){const part=source[c].subarray(Math.min(at,frames),Math.min(at+CHUNK,frames));for(let i=0;i<part.length;i++)data[c*CHUNK+i]=Math.max(-1,Math.min(1,part[i]*scale));}
      const audio=new AudioData({format:"f32-planar",sampleRate:RATE,numberOfFrames:CHUNK,numberOfChannels:channels,timestamp:Math.round(at/RATE*1e6),data});
      encoder.encode(audio);audio.close();
      if(encoder.encodeQueueSize>50)await new Promise(r=>encoder.addEventListener("dequeue",r,{once:true}));
      if(failure)throw failure;
    }
    await encoder.flush();if(failure)throw failure;
  }finally{if(encoder.state!=="closed")encoder.close();}
  const known=head&&head.length>=19&&new TextDecoder().decode(head.subarray(0,8))==="OpusHead";
  const preSkip=known?head[10]|head[11]<<8:312;
  return mux(packets,{channels,preSkip,frames,title});
}
window.SoraotoOpus={encode,mux,crc};
})();
