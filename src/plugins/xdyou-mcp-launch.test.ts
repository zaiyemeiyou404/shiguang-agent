import { test } from "node:test";
import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { xdyouMcpCommand } from "./xdyou-mcp.js";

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
