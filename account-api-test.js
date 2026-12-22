"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const net=require("node:net");
const {spawn}=require("node:child_process");
const root=path.join(__dirname,"..");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"routine-account-test-"));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){const s=net.createServer();await new Promise(resolve=>s.listen(0,"127.0.0.1",resolve));const port=s.address().port;await new Promise(resolve=>s.close(resolve));return port}
let proc;
async function start(port){const url="http://127.0.0.1:"+port;proc=spawn(process.execPath,["server.js"],{cwd:root,env:{...process.env,PORT:String(port),HOST:"127.0.0.1",DATA_DIR:temp,PUBLIC_ORIGIN:url,NODE_ENV:"test",COOKIE_SECURE:"0"},stdio:["ignore","pipe","pipe"]});for(let i=0;i<100;i++){if(proc.exitCode!==null)throw Error("Server exited");try{if((await fetch(url+"/healthz")).ok)return url}catch(e){}await wait(50)}throw Error("Server failed to start")}
async function stop(){if(proc&&proc.exitCode===null){await new Promise(resolve=>{proc.once("exit",resolve);proc.kill("SIGTERM")})}}
function client(base){let cookie="";return{
async request(route,method="GET",data,origin=base){const headers={Accept:"application/json"};if(cookie)headers.Cookie=cookie;if(data!==undefined){headers["Content-Type"]="application/json";headers["X-Routine-Request"]="1";headers.Origin=origin}const res=await fetch(base+route,{method,headers,...(data!==undefined?{body:JSON.stringify(data)}:{})});const set=res.headers.get("set-cookie");if(set)cookie=set.split(";")[0];return{status:res.status,body:await res.json(),set}},
getCookie(){return cookie}
}}
(async()=>{
const port=await freePort(),base=await start(port),a=client(base),b=client(base),other=client(base);
const pa="a-long-test-password-1",pb="another-passphrase-2";
assert.equal((await a.request("/api/planner")).status,401);
const reg=await a.request("/api/register","POST",{name:"Alice",email:"alice@example.test",password:pa});assert.equal(reg.status,201);assert.ok(reg.set.includes("HttpOnly")&&reg.set.includes("SameSite=Strict"));assert.ok(!reg.body.user.password);
assert.equal((await a.request("/api/session")).body.user.email,"alice@example.test");
const plan={activeId:"p1",profiles:[{id:"p1",name:"Alice's routine",start:"2026-12-23",duration:30,template:"blank",checks:{"d1-custom-t":true},notes:{1:"Personal note"},customTasks:[{id:"t",title:"Build project",repeat:"daily",day:1}],schedule:[{start:"08:00",end:"09:00",title:"DSA"}],alarms:{rules:{"day:1:test":{enabled:true,lead:10}},fired:{},snoozes:[]}}]};
assert.equal((await a.request("/api/planner","PUT",{accountId:reg.body.user.id,revision:0,data:plan},"https://evil.example")).status,403);
assert.equal((await a.request("/api/planner","PUT",{accountId:reg.body.user.id,revision:0,data:plan})).status,200);
assert.equal((await a.request("/api/planner","GET")).body.data.profiles[0].notes[1],"Personal note");
assert.equal((await a.request("/api/planner","PUT",{accountId:reg.body.user.id,revision:0,data:plan})).status,409);
const regB=await b.request("/api/register","POST",{name:"Bob",email:"bob@example.test",password:pb});assert.equal(regB.status,201);
assert.equal((await b.request("/api/planner","PUT",{accountId:reg.body.user.id,revision:0,data:plan})).status,401);
assert.equal((await b.request("/api/planner")).body.data,null);
assert.equal((await b.request("/api/planner","PUT",{accountId:regB.body.user.id,revision:0,data:{activeId:"b",profiles:[{id:"b",name:"Bob plan",start:"2026-12-23",duration:2,template:"blank"}]}})).status,200);
assert.equal((await a.request("/api/planner")).body.data.profiles[0].name,"Alice's routine");
assert.equal((await other.request("/api/login","POST",{email:"alice@example.test",password:"incorrect-password"})).status,401);
assert.equal((await other.request("/api/login","POST",{email:"alice@example.test",password:pa})).status,200);
assert.equal((await other.request("/api/planner")).body.data.profiles[0].alarms.rules["day:1:test"].lead,10);
assert.equal((await other.request("/api/logout","POST",{accountId:regB.body.user.id})).status,401);
assert.equal((await other.request("/api/logout","POST",{accountId:reg.body.user.id})).status,200);
assert.equal((await other.request("/api/planner")).status,401);
// Check SQLite persistence across a real server restart.
await stop();await start(port);
const reconnected=client(base);assert.equal((await reconnected.request("/api/login","POST",{email:"alice@example.test",password:pa})).status,200);assert.equal((await reconnected.request("/api/planner")).body.revision,1);assert.equal((await reconnected.request("/api/planner")).body.data.profiles[0].notes[1],"Personal note");
console.log("Account API tests passed: registration, password login, unauthorized/cross-origin rejection, isolated accounts, account sync from new session, stale-tab account mismatch rejection, revision conflict, logout, restart persistence.");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await stop();fs.rmSync(temp,{recursive:true,force:true})});
