/* Notification click support only. The worker intentionally does not cache files or run timed alarms. */
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const client of list){if(client.url.startsWith(self.registration.scope)&&"focus" in client)return client.focus()}
    return clients.openWindow(self.registration.scope)
  }));
});
