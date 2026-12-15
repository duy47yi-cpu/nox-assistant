
const fs = require('node:fs');
const cp=require('node:child_process');
const [suite, output]=process.argv.slice(2);
const fd=fs.openSync(output, 'w');
const child=cp.spawn(process.execPath,['--test','--test-concurrency=4','--test-timeout=20000','--test-reporter=spec'],{stdio:['ignore',fd,fd],env:{...process.env,NOX_DATA_DIR:'D:/nox-release/.phase51/'+suite+'-isolated'}});
const timer=setTimeout(()=>{fs.appendFileSync(output,'\nPHASE51_OUTER_TIMEOUT_120S\n');child.kill();},120000);
child.on('exit',(status,signal)=>{clearTimeout(timer);fs.closeSync(fd);console.log(JSON.stringify({suite,status,signal,output}));process.exitCode=status??1;});

