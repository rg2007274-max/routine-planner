const fs = require('node:fs');
for (const dir of ['dist','tests']) fs.mkdirSync(dir,{recursive:true});
for (const name of fs.readdirSync('.')) {
  if (/-test\.js$/.test(name)) fs.renameSync(name,'tests/'+name);
  else if (name !== 'server.js' && /\.(js|html|css)$/.test(name)) fs.renameSync(name,'dist/'+name);
}
