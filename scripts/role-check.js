import { createApp } from '../src/app.js';
import { once } from 'node:events';
if(!process.env.YDC_API_KEY){console.error('Set YDC_API_KEY privately in this terminal first.');process.exit(1);}
const app=createApp([]),server=app.listen(0,'127.0.0.1');
await once(server,'listening');
try{
  const query=process.argv.slice(2).join(' ')||'Azure Functions production launch review';
  const started=performance.now();
  const outputs=await Promise.all(['finance','engineering','security'].map(async role=>{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/find`,{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contract:'agent-search/1',query,role,freshness:null})
    });
    return {role,data:await response.json()};
  }));
  console.log(query,'| elapsed ms:',Math.round(performance.now()-started));
  for(const {role,data} of outputs){
    console.log('\n'+role.toUpperCase());
    if(!data.results){console.log(data);continue;}
    for(const hit of data.results.slice(0,2))console.log(hit.title,'\n',hit.url,'\n',hit.why);
  }
}finally{server.close();}
