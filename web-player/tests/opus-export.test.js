const fs=require("fs"),path=require("path"),R=path.resolve(__dirname,"..");global.window=global;
eval(fs.readFileSync(path.join(R,"src/js/opus-export.js"),"utf8"));
function check(x,m){if(!x)throw new Error(m);}
function pages(b){const out=[];for(let at=0;at<b.length;){
  check(Buffer.from(b.slice(at,at+4)).toString()==="OggS","page does not start with OggS");
  const v=new DataView(b.buffer,b.byteOffset+at),n=b[at+26],lace=[...b.slice(at+27,at+27+n)],size=27+n+lace.reduce((a,x)=>a+x,0),raw=b.slice(at,at+size),stored=v.getUint32(22,true);
  raw.fill(0,22,26);check(SoraotoOpus.crc(raw)===stored,"page checksum is wrong");
  const packets=[];let p=27+n,len=0;for(const x of lace){len+=x;if(x<255){packets.push(raw.slice(p,p+len));p+=len;len=0;}}
  out.push({flags:raw[5],granule:Number(v.getBigUint64(6,true)),sequence:v.getUint32(18,true),packets});at+=size;}return out;}
check(SoraotoOpus.crc(Buffer.from("123456789"))===0x89a1897f,"CRC-32 without reflection is wrong");
// 3 s plus a partial packet, with packet sizes around the 255-byte lacing limit
const frames=48000*3+123,preSkip=312,packets=[];for(let i=0;i<160;i++)packets.push({data:new Uint8Array([0,254,255,256,510,900][i%6]).fill(i),samples:960});
const file=SoraotoOpus.mux(packets,{channels:2,preSkip,frames,title:"曲"}),p=pages(file);
check(p[0].flags===2&&Buffer.from(p[0].packets[0].slice(0,8)).toString()==="OpusHead"&&p[0].packets[0][9]===2&&p[0].packets[0][10]+256*p[0].packets[0][11]===preSkip,"bad OpusHead");
check(Buffer.from(p[1].packets[0]).toString().includes("TITLE=曲")&&p[1].packets.length===1,"bad OpusTags");
check(p.every((x,i)=>x.sequence===i),"page numbers are not consecutive");
check(p.at(-1).flags===4&&p.slice(1,-1).every(x=>x.flags===0),"end of stream is not marked once");
check(p.at(-1).granule===preSkip+frames,"file length differs from the audio");
const got=p.slice(2).flatMap(x=>x.packets),need=Math.ceil((preSkip+frames)/960);
check(got.length===need&&got.every((x,i)=>Buffer.from(x).equals(Buffer.from(packets[i].data))),"packets are lost or changed");
let threw=false;try{SoraotoOpus.mux(packets.slice(0,10),{channels:2,preSkip,frames});}catch{threw=true;}check(threw,"truncated audio must be an error");
const app=fs.readFileSync(path.join(R,"src/js/app.js"),"utf8");check(/if\(opus\)cfg\.sampleRate=48000/.test(app),"Opus must be rendered at 48 kHz");
console.log("PASS Ogg Opus export",{pages:p.length,bytes:file.length});
