/* Pure helpers for the timetable alarm feature. All times use the device's local timezone. */
const AlarmCore = (() => {
  const leads=[0,5,10,15,30,60];
  const blockKey=block=>JSON.stringify([block.start,block.end,block.title]);
  const singleKey=(day,block)=>"day:"+day+":"+blockKey(block);
  const repeatKey=block=>"repeat:"+blockKey(block);
  function rule(rules,day,block){
    return rules?.[singleKey(day,block)]??rules?.[repeatKey(block)]??{enabled:false,lead:0};
  }
  function dateKey(date){
    return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  }
  function occurrence(date,day,block,setting,index=0){
    const start=new Date(date),[hours,minutes]=block.start.split(":").map(Number);
    start.setHours(hours,minutes,0,0);
    const end=new Date(date),[eh,em]=block.end.split(":").map(Number);
    end.setHours(eh,em,0,0);if(end<=start)end.setDate(end.getDate()+1);
    const lead=leads.includes(Number(setting.lead))?Number(setting.lead):0;
    return {key:JSON.stringify([dateKey(start),blockKey(block),index,lead]),day,title:block.title,start:+start,end:+end,due:+start-lead*60000,lead};
  }
  const escape=v=>String(v).replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
  const stamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
  function fold(line){
    // RFC 5545 line limit is measured in UTF-8 octets. Fold on code point boundaries.
    const encoder=new TextEncoder();let lines=[],part="",bytes=0;
    for(const c of line){const width=encoder.encode(c).length;if(bytes+width>75){lines.push(part);part=" ";bytes=1}part+=c;bytes+=width}
    lines.push(part);return lines.join("\r\n");
  }
  function calendar(events,profileId,now=Date.now()){
    const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Routine Planner//Timetable alarms//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH"];
    events.forEach((event,i)=>{lines.push("BEGIN:VEVENT","UID:"+escape(profileId)+"-"+String(event.start)+"-"+i+"@routine-planner","DTSTAMP:"+stamp(now),"DTSTART:"+stamp(event.start),"DTEND:"+stamp(event.end),"SUMMARY:"+escape(event.title),"DESCRIPTION:"+escape("Routine Planner timetable reminder"),"BEGIN:VALARM","TRIGGER:"+ (event.lead===0?"PT0S":"-PT"+event.lead+"M"),"ACTION:DISPLAY","DESCRIPTION:"+escape(event.title),"END:VALARM","END:VEVENT")});
    lines.push("END:VCALENDAR");return lines.map(fold).join("\r\n")+"\r\n";
  }
  return {leads,blockKey,singleKey,repeatKey,rule,dateKey,occurrence,calendar};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=AlarmCore;
