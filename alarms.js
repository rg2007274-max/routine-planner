/* Browser-local alarm delivery. A running page is required for timer and audio delivery. */
let alarmEdit=null, audioCtx=null, ringTimer=null, ringStop=null, currentAlarm=null, queue=[], alarmProfile=null;
let notifRegistration=null, alarmTickBusy=false, lastBadgeUpdate=0;
const ALARM_GRACE=2*60*1000;
const bellIcon=(enabled)=>`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>${enabled?"":'<path d="M3 3l18 18"/>'}</svg>`;
function alarmLeadText(lead){return Number(lead)===0?"At start":lead+" min before"}
function alarmRule(day,row){return AlarmCore.rule(state.alarms.rules,day,row)}
function alarmOccurredForDay(day){const rows=getSchedule(day);return rows.map((row,index)=>({row,index,rule:alarmRule(day,row)})).filter(x=>x.rule.enabled).map(x=>AlarmCore.occurrence(dateAt(day),day,x.row,x.rule,x.index))}
function upcomingAlarms(now=Date.now()){return dates().flatMap(alarmOccurredForDay).filter(a=>a.due>=now).sort((a,b)=>a.due-b.due)}
function formatAlarmDate(ms){return new Date(ms).toLocaleString(undefined,{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}
function audioReady(){return audioCtx&&audioCtx.state==="running"}
async function enableAlarmSound(show=true){try{const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)throw Error();if(!audioCtx||audioCtx.state==="closed")audioCtx=new AudioCtx();await audioCtx.resume();if(!audioReady())throw Error();if(show)notify("Alarm sound enabled in this tab.");refreshAlarmStatus();return true}catch(err){if(show)notify("Sound unavailable. Try a supported browser or use calendar export.");refreshAlarmStatus();return false}}
function tone(){if(!audioReady())return;try{const now=audioCtx.currentTime;[660,880,660].forEach((freq,i)=>{const osc=audioCtx.createOscillator(),gain=audioCtx.createGain(),at=now+i*.25;osc.type="sine";osc.frequency.value=freq;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.16,at+.025);gain.gain.exponentialRampToValueAtTime(.001,at+.20);osc.connect(gain);gain.connect(audioCtx.destination);osc.start(at);osc.stop(at+.23)})}catch(err){}}
function stopRing(){clearInterval(ringTimer);clearTimeout(ringStop);ringTimer=null;ringStop=null}
function ring(){stopRing();if(!audioReady())return;tone();ringTimer=setInterval(tone,2100);ringStop=setTimeout(stopRing,60000)}
function notificationStatus(){return typeof Notification==="undefined"?"Not supported":Notification.permission==="granted"?"Enabled":Notification.permission==="denied"?"Blocked in browser":"Not enabled"}
async function enableAlarmNotifications(){if(typeof Notification==="undefined"){notify("Notifications are not supported here. Use calendar export.");return}try{const permission=await Notification.requestPermission();notify(permission==="granted"?"Browser notifications enabled.":permission==="denied"?"Notifications blocked. Change site permissions in your browser.":"Notifications not enabled.");if(permission==="granted")try{if("serviceWorker" in navigator&&window.isSecureContext)notifRegistration=await navigator.serviceWorker.register("alarm-sw.js")}catch(e){}refreshAlarmStatus()}catch(e){notify("Could not enable browser notifications.");refreshAlarmStatus()}}
async function deliverNotification(a){if(typeof Notification==="undefined"||Notification.permission!=="granted")return;try{const options={body:a.title+" · "+new Date(a.start).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}),tag:"routine-alarm-"+a.key.slice(0,100)};if("serviceWorker" in navigator&&window.isSecureContext){try{notifRegistration=notifRegistration||await navigator.serviceWorker.register("alarm-sw.js");await notifRegistration.showNotification("Routine Planner alarm",options);return}catch(e){}}const n=new Notification("Routine Planner alarm",options);n.onclick=()=>{window.focus();n.close()}}catch(e){}}
function alarmStatusPanel(){
  const next=upcomingAlarms()[0],current=getSchedule(active).filter(row=>alarmRule(active,row).enabled).length;
  return `<div class="alarm-control"><div class="alarm-status-top"><div class="alarm-summary"><span class="alarm-summary-label">NEXT ALARM</span><strong id="nextAlarmTitle">${next?e(next.title):"No upcoming alarm"}</strong><span id="nextAlarmTime">${next?e(formatAlarmDate(next.due)):"Set an alarm on a timetable block."}</span></div><span class="alarm-count">${current} armed for Day ${active}</span></div><div class="alarm-device-status"><span id="soundStatus" class="alarm-status-item ${audioReady()?"ready":""}"><i></i> Sound: ${audioReady()?"Enabled":"Not enabled"}</span><span id="notificationStatus" class="alarm-status-item ${notificationStatus()==="Enabled"?"ready":""}"><i></i> Notifications: ${e(notificationStatus())}</span></div><div class="alarm-buttons"><button class="compact" data-enable-sound>${audioReady()?"Sound enabled":"Enable sound"}</button><button class="compact" data-notify-alarm>Notifications</button><button class="compact" data-test-alarm>Test alarm</button><button class="compact" data-export-calendar>Export calendar (.ics)</button></div><p class="alarm-help">Keep this page open and your device awake for in-app alarms. Browser background timers can be delayed. Import the calendar file into a calendar app for reminders when the website is closed.</p></div>`
}
function scheduleAlarmRow(r,i,d){
  const setting=alarmRule(d,r),enabled=setting.enabled;
  return `<div class="schedule-row alarm-row"><time>${e(r.start)}–${e(r.end)}</time><strong>${e(r.title)}</strong><button class="alarm-toggle ${enabled?"armed":""}" data-alarm-index="${i}" aria-label="${enabled?"Edit alarm for":"Set alarm for"} ${e(r.title)}">${bellIcon(enabled)}<span>${enabled?e(alarmLeadText(setting.lead)):"Set alarm"}</span></button></div>`
}
function scheduleAlarmHtml(d){
  const rows=getSchedule(d);
  return `<section class="panel task-panel" id="panel-schedule"><div class="task-header"><div class="category-icon purple">◷</div><div><h3>Daily timetable & alarms</h3><p>${Object.hasOwn(state.daySchedules,d)?"Custom day schedule":state.schedule!==null?"Your recurring timetable":state.template==="study"?"Study template":"Your time blocks"}</p></div><div class="header-actions"><button class="compact" data-edit-schedule>Edit timetable</button></div></div>${rows.length?`<div class="alarm-control-wrap">${alarmStatusPanel()}<div class="alarm-bulk"><button class="compact" data-arm-all>Enable all for Day ${d}</button><button class="compact" data-disarm-all>Disable all</button></div></div><div class="task-list">${rows.map((r,i)=>scheduleAlarmRow(r,i,d)).join("")}</div>`:`<div class="empty-state"><strong>Plan your day</strong><p>Add a time block, then set an alarm for its start time.</p><button class="primary-action small" data-edit-schedule>+ Add time blocks</button></div>`}</section>`
}
function refreshAlarmStatus(){
  const status=$("soundStatus"),ns=$("notificationStatus"),next=$("nextAlarmTitle"),time=$("nextAlarmTime");
  if(status){status.classList.toggle("ready",!!audioReady());status.innerHTML='<i></i> Sound: '+(audioReady()?"Enabled":"Not enabled")}
  if(ns){ns.classList.toggle("ready",notificationStatus()==="Enabled");ns.innerHTML='<i></i> Notifications: '+e(notificationStatus())}
  const btn=document.querySelector("[data-enable-sound]");if(btn)btn.textContent=audioReady()?"Sound enabled":"Enable sound";
  if(next&&time){const upcoming=upcomingAlarms()[0];next.textContent=upcoming?.title||"No upcoming alarm";time.textContent=upcoming?formatAlarmDate(upcoming.due):"Set an alarm on a timetable block."}
}
function openAlarmEditor(index){
  const row=getSchedule(active)[index];if(!row)return;alarmEdit={row,day:active};
  const existing=alarmRule(active,row),single=Object.hasOwn(state.alarms.rules,AlarmCore.singleKey(active,row)),repeat=Object.hasOwn(state.alarms.rules,AlarmCore.repeatKey(row));
  $("alarmTitle").textContent=row.title;$("alarmTime").textContent=`Day ${active} · ${row.start}–${row.end}`;
  $("alarmEnabled").checked=existing.enabled||(!single&&!repeat);$("alarmLead").value=String(existing.lead);
  $("alarmScope").value=single?"day":repeat?"repeat":"day";$("alarmScope").options[0].textContent="Day "+active+" only";
  $("alarmDialog").showModal()
}
async function saveAlarmRule(ev){
  ev.preventDefault();if(!alarmEdit)return;const {row,day}=alarmEdit;const enabled=$("alarmEnabled").checked,lead=Number($("alarmLead").value),scope=$("alarmScope").value;
  const setting={enabled,lead:AlarmCore.leads.includes(lead)?lead:0};
  if(scope==="repeat"){state.alarms.rules[AlarmCore.repeatKey(row)]=setting;delete state.alarms.rules[AlarmCore.singleKey(day,row)]}
  else state.alarms.rules[AlarmCore.singleKey(day,row)]=setting;
  persist();$("alarmDialog").close();renderPanels();if(enabled)await enableAlarmSound(false);notify(enabled?"Alarm set: "+alarmLeadText(setting.lead)+". Keep this page open.":"Alarm disabled.");refreshAlarmStatus();checkAlarms()
}
async function allDayAlarms(enabled){
  for(const row of getSchedule(active))state.alarms.rules[AlarmCore.singleKey(active,row)]={enabled,lead:enabled?alarmRule(active,row).lead:0};
  persist();renderPanels();if(enabled)await enableAlarmSound(false);notify(enabled?"Alarms enabled for Day "+active+".":"Alarms disabled for Day "+active+".");refreshAlarmStatus();checkAlarms()
}
function alarmDeliveryKey(a){return "routine-alarm-delivery:"+(window.RoutineAccount?.user?.id||"local")+":"+state.id+":"+a.key}
function wasDelivered(a){if(state.alarms.fired[a.key])return true;try{return !!localStorage.getItem(alarmDeliveryKey(a))}catch(e){return false}}
function markDelivered(a,now){state.alarms.fired[a.key]=now;for(const k of Object.keys(state.alarms.fired))if(now-state.alarms.fired[k]>100*86400000)delete state.alarms.fired[k];try{localStorage.setItem(alarmDeliveryKey(a),String(now))}catch(e){}}
function showAlarm(a,isTest=false){
  if(currentAlarm&&!isTest){queue.push(a);return}if(isTest&&currentAlarm){notify("Dismiss the current alarm before testing.");return}
  currentAlarm={...a,isTest,profileId:state.id};$("ringTitle").textContent=isTest?"Test alarm":a.title;
  $("ringDetails").textContent=isTest?"This is a sample reminder.":`Scheduled for ${new Date(a.start).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})} · ${alarmLeadText(a.lead)}`;
  $("snoozeAlarm").hidden=isTest;$("alarmAlert").hidden=false;ring();if(!isTest)deliverNotification(a)
}
function closeAlarm(snooze=false){
  if(!currentAlarm)return;
  if(snooze&&!currentAlarm.isTest&&currentAlarm.profileId===state.id){
    const {key,title,start,lead,day,end}=currentAlarm,now=Date.now();
    state.alarms.snoozes.push({key:"snooze:"+key+":"+now,title,start,lead,day,end,due:now+5*60000});
    persist();notify("Snoozed for 5 minutes.")
  }stopRing();currentAlarm=null;$("alarmAlert").hidden=true;if(queue.length)showAlarm(queue.shift())
}
function checkAlarms(){
  if(!store.activeId||alarmTickBusy)return;alarmTickBusy=true;
  try{
    if(alarmProfile!==state.id){queue=[];if(currentAlarm){stopRing();currentAlarm=null;$("alarmAlert").hidden=true}alarmProfile=state.id}
    const now=Date.now(),d=todayDay();let any=false;
    const dueEvents=[...new Set([d-1,d,d+1])].filter(day=>day>=1&&day<=state.duration).flatMap(alarmOccurredForDay).filter(a=>now>=a.due&&now-a.due<ALARM_GRACE&&!wasDelivered(a)).sort((a,b)=>a.due-b.due);
    for(const a of dueEvents){markDelivered(a,now);any=true;showAlarm(a)}
    const pending=[];for(const a of state.alarms.snoozes){if(now>=a.due){any=true;if(now-a.due<ALARM_GRACE&&!wasDelivered(a)){markDelivered(a,now);showAlarm(a)}}else pending.push(a)}
    if(pending.length!==state.alarms.snoozes.length)state.alarms.snoozes=pending;
    if(any)persist();if(now-lastBadgeUpdate>15000||any){refreshAlarmStatus();lastBadgeUpdate=now}
  }finally{alarmTickBusy=false}
}
async function testAlarm(){await enableAlarmSound(false);showAlarm({title:"Test alarm",start:Date.now(),lead:0,key:"test"},true)}
function exportAlarmCalendar(){
  const events=upcomingAlarms();if(!events.length){notify("Set at least one future alarm before exporting.");return}
  const text=AlarmCore.calendar(events,state.id),blob=new Blob([text],{type:"text/calendar;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="routine-alarms.ics";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);notify(events.length+" upcoming alarm(s) exported. Import into your calendar.")
}
function handleAlarmClick(ev){
  const btn=ev.target.closest("[data-alarm-index]");if(btn){openAlarmEditor(Number(btn.dataset.alarmIndex));return true}
  if(ev.target.closest("[data-arm-all]")){allDayAlarms(true);return true}
  if(ev.target.closest("[data-disarm-all]")){allDayAlarms(false);return true}
  if(ev.target.closest("[data-enable-sound]")){enableAlarmSound();return true}
  if(ev.target.closest("[data-notify-alarm]")){enableAlarmNotifications();return true}
  if(ev.target.closest("[data-test-alarm]")){testAlarm();return true}
  if(ev.target.closest("[data-export-calendar]")){exportAlarmCalendar();return true}
  return false
}
function initAlarms(){
  $("alarmForm").addEventListener("submit",saveAlarmRule);
  $("dismissAlarm").onclick=()=>closeAlarm();
  $("snoozeAlarm").onclick=()=>closeAlarm(true);
  $("alarmAlertClose").onclick=()=>closeAlarm();
  window.addEventListener("focus",checkAlarms);
  document.addEventListener("visibilitychange",checkAlarms);
  if("serviceWorker" in navigator&&window.isSecureContext&&typeof Notification!=="undefined"&&Notification.permission==="granted")navigator.serviceWorker.register("alarm-sw.js").then(r=>{notifRegistration=r}).catch(()=>{});
  setInterval(checkAlarms,1000);checkAlarms()
}
