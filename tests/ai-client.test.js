const {test}=require('node:test');
const assert=require('node:assert/strict');
const {endpoint,polish}=require('../ai-client');
const options={baseURL:'https://api.example.com/v1',model:'test-model',text:'本周完成：整理资料',key:'test-only-key'};
test('normalizes base and full URLs, rejects unsafe addresses',()=>{
 assert.equal(endpoint(options.baseURL),'https://api.example.com/v1/chat/completions');
 assert.equal(endpoint('https://api.example.com/v1/chat/completions/'),'https://api.example.com/v1/chat/completions');
 for(const url of ['http://example.com','https://user:pass@example.com','file:///tmp/a','https://example.com?key=abc'])assert.throws(()=>endpoint(url));
});
test('sends only current draft and instructions; returns plain content',async()=>{
 const result=await polish(options,async(url,request)=>{
  assert.equal(url,'https://api.example.com/v1/chat/completions');
  assert.equal(request.headers.Authorization,'Bearer test-only-key');
  assert.equal(request.redirect,'error');
  const body=JSON.parse(request.body);assert.equal(body.messages.length,2);assert.equal(body.messages[1].content,options.text);assert.equal(body.stream,false);
  return {ok:true,json:async()=>({choices:[{message:{content:' 已完成资料整理。 '},finish_reason:'stop'}]})};
 });assert.equal(result,'已完成资料整理。');
});
test('rejects missing key without sending request',async()=>{
 await assert.rejects(polish({...options,key:''},()=>assert.fail('must not send')),/API Key/);
});
test('errors never return provider response body or key',async()=>{
 for(const status of [401,403,402,429,500])await assert.rejects(polish(options,async()=>({ok:false,status,json:async()=>({error:options.key})})),e=>!e.message.includes(options.key));
});
test('rejects empty, malformed and truncated results',async()=>{
 for(const payload of [{},{choices:[{message:{content:' '}}]},{choices:[{finish_reason:'length',message:{content:'partial'}}]}])await assert.rejects(polish(options,async()=>({ok:true,json:async()=>payload})));
 await assert.rejects(polish(options,async()=>({ok:true,json:async()=>{throw Error('bad json')}})),/格式/);
});
test('timeouts abort requests',async()=>{
 await assert.rejects(polish(options,(_,request)=>new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(new Error('aborted')))),5),/超时/);
});
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function renderer(api){
 const S={ai:{baseURL:options.baseURL,model:options.model},draft:'原始草稿',mode:'work',tab:'report'};
 const ctx=vm.createContext({S,API:{aiPolish:api},$:()=>null,renderBody:()=>{},saveNow:()=>{},toast:()=>{},setInterval:()=>0,clearInterval:()=>0});
 vm.runInContext(html.slice(html.indexOf('async function polishReport(){'),html.indexOf('function settingsHTML(){')),ctx);
 return {S,run:()=>vm.runInContext('polishReport()',ctx)};
}
test('renderer keeps original for undo on success, keeps draft on failure',async()=>{
 const success=renderer(async()=>({ok:true,text:'润色结果'}));await success.run();assert.equal(success.S.draft,'润色结果');assert.equal(success.S.aiOriginal,'原始草稿');assert.equal(success.S.aiBusy,false);
 const failure=renderer(async()=>({ok:false,error:'测试失败'}));await failure.run();assert.equal(failure.S.draft,'原始草稿');assert.equal(failure.S.aiError,'测试失败');assert.equal(failure.S.aiBusy,false);
});
test('renderer suppresses duplicate requests and never overwrites changed draft',async()=>{
 let resolve,calls=0;const r=renderer(()=>{calls++;return new Promise(done=>resolve=done)});const pending=r.run();await r.run();assert.equal(calls,1);r.S.draft='新草稿';resolve({ok:true,text:'旧请求结果'});await pending;assert.equal(r.S.draft,'新草稿');assert.match(r.S.aiError,/未覆盖/);
});
const ai=require('../ai-client');
test('builds openai / claude / models URLs from various base addresses',()=>{
 assert.equal(ai.openaiURL('https://ccproxy.yukework.com'),'https://ccproxy.yukework.com/v1/chat/completions');
 assert.equal(ai.anthropicURL('https://ccproxy.yukework.com/'),'https://ccproxy.yukework.com/v1/messages');
 assert.equal(ai.anthropicURL('https://x.com/v1/messages'),'https://x.com/v1/messages');
 assert.equal(ai.modelsURL('https://open.bigmodel.cn/api/paas/v4'),'https://open.bigmodel.cn/api/paas/v4/models');
 assert.equal(ai.endpoint('https://ccproxy.yukework.com'),ai.endpoint('https://ccproxy.yukework.com/v1/messages').replace('/v1',''));
});
test('claude format sends both auth headers and parses content blocks',async()=>{
 const r=await polish({...options,format:'anthropic'},async(url,req)=>{
  assert.equal(url,'https://api.example.com/v1/messages');
  assert.equal(req.headers['x-api-key'],'test-only-key');assert.equal(req.headers.Authorization,'Bearer test-only-key');
  const b=JSON.parse(req.body);assert.ok(b.system);assert.equal(b.messages.length,1);assert.ok(b.max_tokens>0);
  return {ok:true,json:async()=>({content:[{type:'text',text:' 润色好了 '}],stop_reason:'end_turn'})};
 });assert.equal(r,'润色好了');
});
test('auto format falls back to claude when chat/completions is missing',async()=>{
 const urls=[];
 const r=await polish({...options,baseURL:'https://ccproxy.yukework.com',format:'auto'},async(url)=>{urls.push(url);
  if(url.endsWith('/chat/completions'))return {ok:false,status:404,json:async()=>({})};
  return {ok:true,json:async()=>({content:[{type:'text',text:'OK'}]})};
 });assert.equal(r,'OK');assert.deepEqual(urls,['https://ccproxy.yukework.com/v1/chat/completions','https://ccproxy.yukework.com/v1/messages']);
});
test('auto format does not retry on bad key',async()=>{
 let n=0;await assert.rejects(polish({...options,format:'auto'},async()=>{n++;return {ok:false,status:401,json:async()=>({})}}),/Key/);assert.equal(n,1);
});
test('listModels reads ids',async()=>{
 const m=await ai.listModels({baseURL:'https://ccproxy.yukework.com',key:'k'},async(url,req)=>{assert.equal(url,'https://ccproxy.yukework.com/v1/models');assert.equal(req.method,'GET');return {ok:true,json:async()=>({data:[{id:'claude-sonnet-4-5'},{id:'claude-haiku-4-5'}]})}});
 assert.deepEqual(m,['claude-sonnet-4-5','claude-haiku-4-5']);
});
function sse(chunks){
 const enc=new TextEncoder();
 return new ReadableStream({start(c){chunks.forEach(x=>c.enqueue(enc.encode(x)));c.close()}});
}
const sseResp=(chunks)=>({ok:true,headers:{get:()=>'text/event-stream'},body:sse(chunks)});
test('streams openai deltas progressively',async()=>{
 const got=[];
 const r=await ai.polishStream({...options,format:'openai',onDelta:(piece,whole)=>got.push(whole)},async(url)=>{
  assert.ok(url.endsWith('/chat/completions'));
  return sseResp(['data: {"choices":[{"delta":{"content":"本周"}}]}\n\n','data: {"choices":[{"delta":{"content":"完成了"}}]}\n\ndata: [DONE]\n\n']);
 });
 assert.equal(r.text,'本周完成了');assert.equal(r.format,'openai');assert.deepEqual(got,['本周','本周完成了']);
});
test('streams claude deltas progressively',async()=>{
 const r=await ai.polishStream({...options,format:'anthropic'},async(url)=>{
  assert.ok(url.endsWith('/v1/messages'));
  return sseResp(['event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"好的"}}\n\n','event: message_stop\ndata: {"type":"message_stop"}\n\n']);
 });
 assert.equal(r.text,'好的');
});
test('stream falls back to plain json when server ignores stream',async()=>{
 const r=await ai.polishStream({...options,format:'openai'},async()=>({ok:true,headers:{get:()=>'application/json'},body:sse(['x']),json:async()=>({choices:[{message:{content:'整体'}}]})}));
 assert.equal(r.text,'整体');
});
test('auto format probes both at once then streams with the one that works',async()=>{
 let probes=0,streams=0;
 const fetcher=async(url,req)=>{
  const body=JSON.parse(req.body);
  const isProbe=body.stream&&JSON.stringify(body).includes('在吗');
  if(isProbe){probes++;return url.endsWith('/v1/chat/completions')?{ok:false,status:404,json:async()=>({})}:{ok:true,headers:{get:()=>'text/event-stream'},body:sse(['data: {}\n\n'])}}
  streams++;assert.ok(url.endsWith('/v1/messages'));
  return sseResp(['data: {"type":"content_block_delta","delta":{"text":"OK"}}\n\n']);
 };
 const r=await ai.polishStream({...options,format:'auto'},fetcher);
 assert.equal(r.text,'OK');assert.equal(r.format,'anthropic');assert.equal(probes,2);assert.equal(streams,1);
});
test('known format skips probing',async()=>{
 let probes=0;
 const r=await ai.polishStream({...options,format:'auto',knownFormat:'anthropic'},async(url,req)=>{
  if(JSON.stringify(JSON.parse(req.body)).includes('在吗')){probes++;return {ok:false,status:404,json:async()=>({})}}
  return sseResp(['data: {"type":"content_block_delta","delta":{"text":"hi"}}\n\n']);
 });
 assert.equal(probes,0);assert.equal(r.text,'hi');
});
test('diagnose reports format and model list',async()=>{
 const out=await ai.diagnose({baseURL:'https://ccproxy.yukework.com',model:'m',key:'k'},async(url,req)=>{
  if(req.method==='GET')return {ok:true,json:async()=>({data:[{id:'m'}]})};
  if(url.endsWith('/v1/chat/completions'))return {ok:false,status:404,json:async()=>({})};
  return {ok:true,headers:{get:()=>'text/event-stream'},body:sse(['data: {}\n\n'])};
 });
 assert.equal(out.format,'anthropic');assert.deepEqual(out.models,['m']);assert.ok(out.ms>=0);
});
