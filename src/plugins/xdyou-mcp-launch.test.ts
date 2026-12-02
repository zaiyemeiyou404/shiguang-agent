import { test } from "node:test";
import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { xdyouMcpCommand } from "./xdyou-mcp.js";
import * as mcp from "./xdyou-mcp.js";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("packaged Electron callers reuse their GUI executable without an npm Electron dependency", {skip:process.platform!=="win32"},()=>{
  const before=Object.getOwnPropertyDescriptor(process.versions,"electron");
  try{
    Object.defineProperty(process.versions,"electron",{value:"packaged-runtime",configurable:true});
    assert.equal(xdyouMcpCommand().command,process.execPath);
  }finally{if(before)Object.defineProperty(process.versions,"electron",before);else delete (process.versions as unknown as Record<string,string>).electron;}
});

test("missing Electron runtime fails without executing its package loader or installer", () => {
  const root=mkdtempSync(join(tmpdir(),"xdyou-no-installer-")),marker=join(root,"installer-ran");
  try {
    writeFileSync(join(root,"index.js"),`require('fs').writeFileSync(${JSON.stringify(marker)},'ran')`);
    writeFileSync(join(root,"install.js"),`require('fs').writeFileSync(${JSON.stringify(marker)},'ran')`);
    const resolveRuntime=(mcp as unknown as {installedWindowsMcpRuntime:(directory:string)=>string}).installedWindowsMcpRuntime;
    assert.throws(()=>resolveRuntime(root),/^Error: MCP background runtime unavailable$/);
    writeFileSync(join(root,"path.txt"),"../unexpected.exe");
    assert.throws(()=>resolveRuntime(root),/^Error: MCP background runtime unavailable$/);
    mkdirSync(join(root,"dist"));writeFileSync(join(root,"path.txt"),"electron.exe");
    assert.throws(()=>resolveRuntime(root),/^Error: MCP background runtime unavailable$/);
    assert.equal(existsSync(marker),false);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("Windows MCP uses a GUI-subsystem runtime and exits when its stdio owner disconnects", { skip: process.platform !== "win32", timeout: 15_000 }, async () => {
  const launch = xdyouMcpCommand() as ReturnType<typeof xdyouMcpCommand> & { env?: Record<string,string> };
  const exe=readFileSync(launch.command), pe=exe.readUInt32LE(0x3c);
  assert.equal(exe.readUInt16LE(pe+24+68),2,"external hosts must not allocate a console before the MCP script starts");
  assert.equal(launch.env?.ELECTRON_RUN_AS_NODE,"1");
  const child=spawn(launch.command,launch.args,{env:{...process.env,...launch.env,XDYOU_BOARD:"0"},stdio:["pipe","pipe","pipe"],windowsHide:false});
  const lines=createInterface({input:child.stdout});
  const responses:unknown[]=[]; lines.on("line",line=>responses.push(JSON.parse(line)));
  const exited=new Promise<number|null>((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject);});
  try {
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:1,method:"ping"})+"\n");
    const deadline=Date.now()+5000;
    while(!responses.length&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
    assert.deepEqual(responses,[{jsonrpc:"2.0",id:1,result:{}}]);
    child.stdin.end();
    const exit=await Promise.race([exited,new Promise<string>(resolve=>setTimeout(()=>resolve("still-running"),5000))]);
    assert.equal(exit,0,"stdin EOF must not leave an orphan MCP process");
  } finally {if(child.exitCode===null)child.kill();lines.close();}
});
