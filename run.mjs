#!/usr/bin/env node
import {open} from "node:fs/promises";
import {constants} from "node:fs";
import {agent as ci} from "./ci.mjs";
import {agent as recovery} from "./recovery.mjs";
import {evaluate,render} from "./runtime.mjs";

const roster=new Map([[ci.id,ci],[recovery.id,recovery]]);
const usage="node run.mjs <ci|recovery> <local-packet.json> [--json] [--max-reads N]";
async function main(args) {
  if(args.length===1 && args[0]==="--help"){console.log(usage);return;}
  const [name,file,...options]=args;
  if(!roster.has(name)||!file) throw new Error(usage);
  let json=false,maxReads=40;
  const flags=new Set();
  while(options.length){
    const flag=options.shift();
    if(flags.has(flag))throw new Error("Each option may only be set once.");
    flags.add(flag);
    if(flag==="--json")json=true;
    else if(flag==="--max-reads" && /^\d{1,3}$/.test(options[0]??""))maxReads=Number(options.shift());
    else throw new Error(usage);
  }
  const reader=await open(file,constants.O_RDONLY|constants.O_NONBLOCK);
  let raw;
  try {
    const info=await reader.stat();
    if(!info.isFile()||info.size>524288)throw new Error("Supply a regular JSON file no larger than 512 KiB.");
    const buffer=Buffer.alloc(524289);
    let offset=0;
    while(offset<buffer.length){
      const {bytesRead}=await reader.read(buffer,offset,buffer.length-offset,null);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset>524288)throw new Error("Packet exceeds 512 KiB.");
    raw=new TextDecoder("utf-8",{fatal:true}).decode(buffer.subarray(0,offset));
  }finally{await reader.close();}
  const result=evaluate(raw,roster.get(name),{maxReads});
  console.log(json ? JSON.stringify(result,null,2) : render(result));
}
try {await main(process.argv.slice(2));}catch {
  // Do not echo filenames or data from malformed evidence packets.
  console.error("Could not read the packet or arguments. "+usage);
  process.exitCode=2;
}
