"use strict";
(() => {
  const $=id=>document.getElementById(id);
  const gate=$("accountGate"),app=$("plannerApp");
  let mode="login",busy=false,account=null,revision=0,pending=null,saving=null,saveTimer=null,conflict=false,saveError=false,appStarted=false;
  window.RoutineAccount={user:null,data:null,save};
  const authMessage=(msg,error=false)=>{$("authStatus").textContent=msg;$("authStatus").classList.toggle("error",error)};
  function syncMessage(text,kind="saved"){
    const el=$("saveState");el.textContent=text;el.classList.toggle("sync-error",kind==="error");el.classList.toggle("sync-pending",kind==="pending");
    $("syncRetry").hidden=kind!=="error";$("syncRetry").textContent=conflict?"Reload account":"Retry save";
  }
  function selectMode(to){
    mode=to;const register=to==="register";$("loginMode").classList.toggle("active",!register);$("registerMode").classList.toggle("active",register);$("authTitle").textContent=register?"Create your account":"Welcome back";$("authSubtitle").textContent=register?"Start your own personalized routine.":"Sign in to your personal planner.";
    $("authNameField").hidden=!register;$("authName").required=register;$("authPassword").autocomplete=register?"new-password":"current-password";$("authPassword").minLength=register?12:0;$("passwordRule").hidden=!register;$("authSubmit").textContent=register?"Create account":"Sign in";authMessage("");
  }
  async function api(url,method="GET",data,opts={}){
    const headers={"Accept":"application/json"};
    const options={method,credentials:"same-origin",cache:"no-store",headers,...opts};
    if(data!==undefined){headers["Content-Type"]="application/json";headers["X-Routine-Request"]="1";options.body=JSON.stringify(data)}
    let response;try{response=await fetch(url,options)}catch(e){throw new Error("Could not connect to the server. Try again.")}
    let content;try{content=await response.json()}catch(e){throw new Error("Unexpected server response.")}
    if(!response.ok){const error=new Error(content.error||"Request failed.");error.status=response.status;error.body=content;throw error}
    return content;
  }
  async function startApp(user){
    if(appStarted)return;
    const result=await api("/api/planner");
    if(result.accountId!==user.id)throw new Error("Your signed-in account changed. Reload the page.");
    account=user;revision=result.revision;window.RoutineAccount.user=user;window.RoutineAccount.data=result.data;
    gate.hidden=true;app.hidden=false;
    await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src="app.js";script.onload=resolve;script.onerror=()=>reject(new Error("Could not load the planner."));document.body.appendChild(script)});
    appStarted=true;syncMessage("✓ Saved to your account");
  }
  function save(data){
    if(!account)return;
    pending=JSON.stringify(data);saveError=false;
    if(conflict){syncMessage("Conflict — export a backup or reload","error");return}
    syncMessage("Saving to account…","pending");
    clearTimeout(saveTimer);saveTimer=setTimeout(()=>{flush()},200);
  }
  async function flush(){
    clearTimeout(saveTimer);
    if(saving)return saving;
    if(conflict)return false;
    if(!pending)return true;
    saving=(async()=>{
      let sent;
      try{
        while(pending){
          sent=pending;pending=null;
          const data=JSON.parse(sent);
          const result=await api("/api/planner","PUT",{accountId:account.id,revision,data});
          revision=result.revision;
        }
        saveError=false;syncMessage("✓ Saved to your account");return true;
      }catch(err){
        if(!pending)pending=sent;saveError=true;
        if(err.status===409){conflict=true;syncMessage("Updated on another device — reload","error")}
        else if(err.status===401)syncMessage("Session expired — export backup before reloading","error");
        else syncMessage("Not saved — "+err.message,"error");
        return false;
      }finally{saving=null}
    })();return saving;
  }
  $("loginMode").onclick=()=>selectMode("login");$("registerMode").onclick=()=>selectMode("register");
  $("togglePassword").onclick=()=>{const input=$("authPassword"),show=input.type==="password";input.type=show?"text":"password";$("togglePassword").textContent=show?"Hide":"Show"};
  $("authForm").onsubmit=async event=>{
    event.preventDefault();if(busy)return;busy=true;$("authSubmit").disabled=true;$("loginMode").disabled=true;$("registerMode").disabled=true;authMessage("Connecting…");
    try{
      const payload={email:$("authEmail").value,password:$("authPassword").value};
      if(mode==="register")payload.name=$("authName").value;
      const result=await api(mode==="register"?"/api/register":"/api/login","POST",payload);
      $("authPassword").value="";await startApp(result.user);authMessage("");
    }catch(err){gate.hidden=false;app.hidden=true;authMessage(err.message,true)}
    finally{busy=false;$("authSubmit").disabled=false;$("loginMode").disabled=false;$("registerMode").disabled=false}
  };
  $("syncRetry").onclick=async()=>{
    if(conflict){
      if(confirm("Reload the latest account data? Unsaved changes in this tab will be discarded. Export a backup first if you want to keep them.")){pending=null;await location.reload()}
    }else await flush();
  };
  $("accountSignOut").onclick=async()=>{
    const ok=await flush();
    if(!ok&&!confirm("Some changes have not synced. Sign out anyway? For safety, export a backup first if needed."))return;
    try{await api("/api/logout","POST",{accountId:account.id});pending=null;account=null;location.reload()}
    catch(err){syncMessage("Could not sign out — try again","error")}
  };
  window.addEventListener("beforeunload",ev=>{if(pending||saving){ev.preventDefault();ev.returnValue=""}});
  window.addEventListener("pagehide",()=>{
    if(pending&&!saving&&!conflict&&pending.length<50000){
      // Best-effort final write; normal edits are saved immediately. Keepalive may be capped by the browser.
      fetch("/api/planner",{method:"PUT",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Routine-Request":"1"},body:JSON.stringify({accountId:account.id,revision,data:JSON.parse(pending)}),keepalive:true}).catch(()=>{});
    }
  });
  (async()=>{try{authMessage("Checking your session…");const result=await api("/api/session");if(result.user)await startApp(result.user);else authMessage("")}catch(err){authMessage(err.message,true)}})();
})();
