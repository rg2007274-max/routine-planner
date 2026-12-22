"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const scrypt = promisify(crypto.scrypt);
const base = path.join(__dirname, "dist");
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
const publicOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
const origin = publicOrigin ? new URL(publicOrigin).origin : null;
const cookieSecure = process.env.COOKIE_SECURE === "1" || (process.env.COOKIE_SECURE !== "0" && origin?.startsWith("https:"));
if (origin?.startsWith("https:") && !cookieSecure) throw new Error("HTTPS deployment requires Secure cookies.");
if (process.env.NODE_ENV==="production"&&!origin) throw new Error("Set PUBLIC_ORIGIN for production.");
const dataDir=path.resolve(process.env.DATA_DIR||path.join(__dirname,"data"));
fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
const db=new DatabaseSync(path.join(dataDir,"routine.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS accounts(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL, password_hash TEXT NOT NULL,
  planner_json TEXT, revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);`);
const SESSION_MS=7*24*60*60*1000, MAX_BODY=2*1024*1024;
const SCRYPT_OPTIONS={N:32768,r:8,p:1,maxmem:64*1024*1024};
const findEmail=db.prepare("SELECT * FROM accounts WHERE email=?");
const findAccount=db.prepare("SELECT id,name,email,planner_json,revision FROM accounts WHERE id=?");
const findSession=db.prepare("SELECT a.id,a.name,a.email,a.revision FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?");
const createAccount=db.prepare("INSERT INTO accounts(id,name,email,salt,password_hash,created_at) VALUES(?,?,?,?,?,?)");
const createSession=db.prepare("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES(?,?,?)");
const deleteSession=db.prepare("DELETE FROM sessions WHERE token_hash=?");
const cleanSessions=db.prepare("DELETE FROM sessions WHERE expires_at<=?");
const writePlanner=db.prepare("UPDATE accounts SET planner_json=?,revision=revision+1 WHERE id=? AND revision=?");
const files=new Map([["/",["index.html","text/html; charset=utf-8"]],["/index.html",["index.html","text/html; charset=utf-8"]],["/style.css",["style.css","text/css; charset=utf-8"]],["/data.js",["data.js","application/javascript; charset=utf-8"]],["/app.js",["app.js","application/javascript; charset=utf-8"]],["/alarm-core.js",["alarm-core.js","application/javascript; charset=utf-8"]],["/alarms.js",["alarms.js","application/javascript; charset=utf-8"]],["/alarm-sw.js",["alarm-sw.js","application/javascript; charset=utf-8"]],["/account.js",["account.js","application/javascript; charset=utf-8"]]]);
const assets=new Map([...files].map(([route,[file,type]])=>[route,{type,body:fs.readFileSync(path.join(base,file))}]));
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(status,message)=>{throw new HttpError(status,message)};
const digest=token=>crypto.createHash("sha256").update(token).digest("hex");
const random=()=>crypto.randomBytes(32).toString("base64url");
const userInfo=row=>({id:row.id,name:row.name,email:row.email});
function cookieToken(req){const match=String(req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith("rp_session="));if(!match)return null;const v=match.slice(11);return /^[A-Za-z0-9_-]{43}$/.test(v)?v:null}
function session(req){const token=cookieToken(req);if(!token)return null;return findSession.get(digest(token),Date.now())||null}
function sessionCookie(token,maxAge){return `rp_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieSecure?"; Secure":""}`}
function issueSession(req,res,accountId){const old=cookieToken(req);if(old)deleteSession.run(digest(old));const token=random();cleanSessions.run(Date.now());createSession.run(digest(token),accountId,Date.now()+SESSION_MS);res.setHeader("Set-Cookie",sessionCookie(token,Math.floor(SESSION_MS/1000)))}
function json(res,status,body){res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(body))}
function requireUser(req){const user=session(req);if(!user)fail(401,"Please sign in.");return user}
function assertOrigin(req){let expected=origin;if(!expected){try{expected=new URL("http://"+req.headers.host).origin}catch(e){fail(400,"Invalid host.")}}if(req.headers.origin!==expected||req.headers["x-routine-request"]!=="1"||req.headers["sec-fetch-site"]==="cross-site")fail(403,"Request origin not allowed.");if(!String(req.headers["content-type"]||"").startsWith("application/json"))fail(415,"Expected application/json.")}
async function body(req,max=MAX_BODY){const size=Number(req.headers["content-length"]||0);if(size>max)fail(413,"Request too large.");const chunks=[];let total=0;for await(const chunk of req){total+=chunk.length;if(total>max)fail(413,"Request too large.");chunks.push(chunk)}try{const parsed=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))fail(400,"Invalid request.");return parsed}catch(err){if(err instanceof HttpError)throw err;fail(400,"Invalid JSON.")}}
const rate=new Map();
function throttle(key,max,window){const now=Date.now();if(rate.size>12000)for(const [k,v] of rate)if(v.until<=now)rate.delete(k);if(rate.size>15000&&!rate.has(key))fail(429,"Too many requests. Try later.");const old=rate.get(key);const entry=!old||old.until<=now?{count:0,until:now+window}:old;if(++entry.count>max)fail(429,"Too many attempts. Please try again later.");rate.set(key,entry)}
function ip(req){return req.socket.remoteAddress||"unknown"}
let activeHashes=0;
async function derive(password,salt){if(activeHashes>=4)fail(429,"Server is busy. Try again shortly.");activeHashes++;try{return await scrypt(password,salt,64,SCRYPT_OPTIONS)}finally{activeHashes--}}
const normalizeEmail=s=>typeof s==="string"?s.trim().toLowerCase():"";
function validEmail(email){return email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}
function validPassword(password){return typeof password==="string"&&password.length>=12&&password.length<=128&&Buffer.byteLength(password,"utf8")<=512}
function plannerPayload(p){if(!p||typeof p!=="object"||Array.isArray(p)||!Array.isArray(p.profiles)||p.profiles.length>50)fail(400,"Invalid planner.");
const ids=new Set();for(const x of p.profiles){if(!x||typeof x!=="object"||Array.isArray(x)||typeof x.id!=="string"||!/^[a-zA-Z0-9-]{1,80}$/.test(x.id)||ids.has(x.id)||typeof x.name!=="string"||x.name.length>60||typeof x.start!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x.start)||!Number.isInteger(x.duration)||x.duration<1||x.duration>90||!["blank","study"].includes(x.template))fail(400,"Invalid profile data.");ids.add(x.id);}
if(p.activeId!==null&&!ids.has(p.activeId))fail(400,"Invalid active profile.");if(p.profiles.length&&!ids.has(p.activeId))fail(400,"Select an active profile.");
return JSON.stringify({profiles:p.profiles,activeId:p.activeId});
}
const dummySalt=crypto.randomBytes(16).toString("hex");
async function api(req,res,route){
  if(req.method==="GET"&&route==="/api/session"){const u=session(req);return json(res,200,{user:u?userInfo(u):null})}
  if(req.method==="GET"&&route==="/api/planner"){const u=requireUser(req),a=findAccount.get(u.id);return json(res,200,{accountId:u.id,revision:a.revision,data:a.planner_json?JSON.parse(a.planner_json):null})}
  if((req.method==="POST"||req.method==="PUT"))assertOrigin(req);
  if(req.method==="POST"&&route==="/api/register"){
    throttle("register:"+ip(req),10,60*60*1000);
    const p=await body(req,16384),name=typeof p.name==="string"?p.name.trim():"",email=normalizeEmail(p.email),password=p.password;
    if(!name||name.length>60||!validEmail(email)||!validPassword(password))fail(400,"Enter a name, valid email and password of 12–128 characters.");
    throttle("register-email:"+email,5,60*60*1000);
    const salt=crypto.randomBytes(16).toString("hex"),hash=(await derive(password,salt)).toString("hex"),id=crypto.randomUUID();
    try{createAccount.run(id,name,email,salt,hash,Date.now())}catch(err){if(String(err.message).includes("UNIQUE"))fail(409,"Could not create an account with that email. Try signing in.");throw err}
    issueSession(req,res,id);return json(res,201,{user:{id,name,email}});
  }
  if(req.method==="POST"&&route==="/api/login"){
    throttle("login-ip:"+ip(req),40,10*60*1000);
    const p=await body(req,16384),email=normalizeEmail(p.email),password=p.password;
    if(!validEmail(email)||typeof password!=="string"||password.length>128||Buffer.byteLength(password,"utf8")>512)fail(401,"Invalid email or password.");
    throttle("login-email:"+email,12,10*60*1000);
    const account=findEmail.get(email),hash=await derive(password,account?.salt||dummySalt),expected=account?Buffer.from(account.password_hash,"hex"):Buffer.alloc(64);
    if(!account||expected.length!==hash.length||!crypto.timingSafeEqual(expected,hash))fail(401,"Invalid email or password.");
    issueSession(req,res,account.id);return json(res,200,{user:userInfo(account)});
  }
  if(req.method==="POST"&&route==="/api/logout"){
    const p=await body(req,16384),u=session(req);if(u&&p.accountId!==u.id)fail(401,"This tab is no longer signed in to your account.");const token=cookieToken(req);if(token)deleteSession.run(digest(token));res.setHeader("Set-Cookie",sessionCookie("",0));return json(res,200,{ok:true});
  }
  if(req.method==="PUT"&&route==="/api/planner"){
    const u=requireUser(req);throttle("save:"+u.id,300,60*1000);const p=await body(req);
    if(p.accountId!==u.id)fail(401,"This tab is no longer signed in to your account.");
    if(!Number.isInteger(p.revision)||p.revision<0)fail(400,"Missing planner revision.");
    const serialized=plannerPayload(p.data);
    if(Buffer.byteLength(serialized,"utf8")>MAX_BODY-256)fail(413,"Planner data too large.");
    const result=writePlanner.run(serialized,u.id,p.revision);
    if(result.changes!==1){const current=findAccount.get(u.id);return json(res,409,{error:"This routine changed on another device. Reload before saving.",revision:current.revision})}
    return json(res,200,{revision:p.revision+1});
  }
  return json(res,404,{error:"Not found."})
}
const server=http.createServer(async(req,res)=>{
  res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=()");res.setHeader("Content-Security-Policy","default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';img-src 'self' data:;connect-src 'self';worker-src 'self';object-src 'none';base-uri 'none';frame-ancestors 'none';form-action 'self'");
  if(cookieSecure)res.setHeader("Strict-Transport-Security","max-age=31536000");
  const route=(req.url||"/").split("?")[0];
  try{
    if(route.startsWith("/api/"))return await api(req,res,route);
    if(req.method!=="GET"&&req.method!=="HEAD"){res.writeHead(405,{Allow:"GET, HEAD"});return res.end()}
    if(route==="/healthz"){db.prepare("SELECT 1").get();res.writeHead(200,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"});return res.end(req.method==="HEAD"?undefined:"ok\n")}
    const entry=assets.get(route);if(!entry){res.writeHead(404,{"Content-Type":"text/plain; charset=utf-8"});return res.end(req.method==="HEAD"?undefined:"Not found\n")}
    res.writeHead(200,{"Content-Type":entry.type,"Content-Length":entry.body.length,"Cache-Control":"no-cache"});res.end(req.method==="HEAD"?undefined:entry.body);
  }catch(err){if(res.headersSent){res.destroy();return}if(err instanceof HttpError)return json(res,err.status,{error:err.message});console.error("Server request failed:",err.code||err.name);json(res,500,{error:"Server error. Please try again."})}
});
server.requestTimeout=15000;server.headersTimeout=10000;server.listen(port,host,()=>console.log("Routine Planner server listening on port "+port));
function shutdown(){server.close(()=>{db.close();process.exit(0)})}
process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
