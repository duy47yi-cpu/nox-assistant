const fs=require('node:fs');const path=require('node:path');
const rows=fs.readFileSync('D:/nox-release/.phase51/unified-release-regression-desktop/results.jsonl','utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
const files=rows.filter(row=>row.code!==0).map(row=>row.name).sort();



const {spawn,execFileSync}=require('node:child_process');
const [suite,out]=process.argv.slice(2);
fs.mkdirSync(out);

const result=[];
let next=0;
async function worker(){
  while(next<files.length){
    const index=next++;
    const name=files[index];
    const log=path.join(out,String(index+1)+'.log');
    const fd=fs.openSync(log,'w');
    const elapsed=performance.now();
    const entry=await new Promise((resolve)=>{
      const cp=spawn(process.execPath,['--test','--test-force-exit','--test-skip-pattern=\\(LIVE\\)','--test-timeout=18000','--test-reporter=spec',name],{
        stdio:['ignore',fd,fd],
        env:{...process.env,NOX_DATA_DIR:'D:/nox-release/.phase51/'+suite+'-fixture-'+index}
      });
      let timedOut=false;
      const timer=setTimeout(()=>{timedOut=true;cp.kill()},26000);
      cp.on('close',(code,signal)=>{clearTimeout(timer);resolve({name,code,signal,timedOut,ms:Math.round(performance.now()-elapsed)});});
      cp.on('error',(error)=>{clearTimeout(timer);resolve({name,code:1,error:error.message});});
    });
    fs.closeSync(fd);
    const body=fs.readFileSync(log,'utf8');
    const count=(key)=>Number(body.match(new RegExp('^ℹ '+key+' (\\d+)$','m'))?.[1]||0);
    entry.counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped'].map(x=>[x,count(x)]));
    entry.log=path.basename(log);
    result.push(entry);
    fs.appendFileSync(path.join(out,'results.jsonl'),JSON.stringify(entry)+'\n');
  }
}
Promise.all(Array.from({length:8},worker)).then(()=>{
  const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped'].map(x=>[x,result.reduce((n,row)=>n+row.counts[x],0)]));
  const summary={suite,files:files.length,complete:result.length,passedFiles:result.filter(x=>x.code===0).length,
    failedFiles:result.filter(x=>x.code!==0&&!x.timedOut).length,timedOutFiles:result.filter(x=>x.timedOut).length,counts};
  fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary,null,2));
  process.exitCode=summary.failedFiles||summary.timedOutFiles?1:0;
});



