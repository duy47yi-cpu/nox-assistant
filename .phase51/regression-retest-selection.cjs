const fs=require('node:fs');const path=require('node:path');
const rows=fs.readFileSync('D:/nox-release/.phase51/unified-release-regression-desktop/results.jsonl','utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
const files=rows.filter(row=>row.code!==0).map(row=>row.name).sort();
