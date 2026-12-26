import { createApp } from '../src/app.js';
import { once } from 'node:events';
const server=createApp().listen(0,'127.0.0.1');
await once(server,'listening');
const base=`http://127.0.0.1:${server.address().port}`;
async function post(path,body){
  const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return response.json();
}
try{
  for(const [url,query] of [
    ['https://www.theguardian.com/artanddesign/2008/nov/29/jornutzon-sydneyoperahouse','When did Jorn Utzon die?'],
    ['https://en.wikipedia.org/wiki/Guggenheim_Museum_Bilbao','When was the Guggenheim Museum Bilbao opened?']
  ]){
    const start=performance.now();
    const result=await post('/inspect',{contract:'agent-search/1',url,query});
    const top=result.outline?.[0];
    console.log('\n'+query);
    if(!top){console.log(result);continue;}
    const opened=await post('/open',{contract:'agent-search/1',url,slice_id:top.slice_id});
    console.log(top.title,'| estimated tokens:',top.tokens,'| elapsed ms:',Math.round(performance.now()-start));
    console.log('Publication date:',opened.date);
    console.log(opened.content ?? opened);
  }
}finally{server.close();}
