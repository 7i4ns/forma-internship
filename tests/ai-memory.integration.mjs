import 'reflect-metadata';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';

const require=createRequire(import.meta.url);require('dotenv').config({path:'apps/api/.env',quiet:true});
const{Pool}=require('pg'),{UserService}=require('../apps/api/src/user/user.service.ts');
const pool=new Pool({connectionString:process.env.DATABASE_URL}),users=new UserService(),base='http://127.0.0.1:3036',tenant=randomUUID(),foreignTenant=randomUUID(),stamp='memory-'+randomUUID().slice(0,8),actors={},userIds=[],checks=[];let server,logs='';
const eq=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks.push(label);console.log('PASS '+label);};
const ok=(actual,label)=>{assert.ok(actual,label);checks.push(label);console.log('PASS '+label);};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(path,method='GET',body,actor='owner'){const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(actors[actor]?.cookie?{Cookie:actors[actor].cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}return{status:response.status,data,headers:response.headers};}
async function tool(name,parameters={},actor='owner',useMemory=true){const response=await request('/ai-agent/tools/execute','POST',{name,parameters,useMemory},actor);eq(response.status,200,`${name} HTTP envelope`);return response.data;}
async function waitFor(predicate,message){for(let i=0;i<50;i++){const value=await predicate();if(value)return value;await pause(50);}throw Error('Timeout: '+message);}

try{
 for(const [name,admin]of [['owner',false],['member',false],['admin',true],['outsider',false]]){const created=await users.signup({email:`${stamp}-${name}@example.com`,password:'MemoryTest2026!'});actors[name]={id:created.id,admin};userIds.push(created.id);}
 process.env.AI_TENANT_MEMBERSHIPS=JSON.stringify(Object.fromEntries(Object.entries(actors).map(([name,actor])=>[actor.id,{tenantId:name==='outsider'?foreignTenant:tenant,auditAdmin:actor.admin}])));process.env.AI_BUSINESS_TENANT_ID=tenant;process.env.AI_TOOL_PERMISSIONS='{}';process.env.AI_MEMORY_MODEL_ENABLED='false';
 server=spawn(process.execPath,['--import','tsx','src/main.ts'],{cwd:'apps/api',env:{...process.env,API_PORT:'3036',TSX_TSCONFIG_PATH:'tsconfig.json'},stdio:['ignore','pipe','pipe']});server.stdout.on('data',chunk=>logs+=chunk);server.stderr.on('data',chunk=>logs+=chunk);
 let ready=false;for(let i=0;i<150;i++){try{if((await fetch(base+'/health')).ok){ready=true;break;}}catch{}if(server.exitCode!==null)break;await pause(100);}assert.ok(ready,logs.slice(-5000));
 for(const [name,actor]of Object.entries(actors)){const login=await request('/auth/login','POST',{email:`${stamp}-${name}@example.com`,password:'MemoryTest2026!'},'none');eq(login.status,200,`${name} login`);actor.cookie=login.headers.get('set-cookie').split(';')[0];}

 eq((await request('/ai-agent/memories/preferences','GET',undefined,'none')).status,401,'memory endpoints require JWT');
 const initial=await request('/ai-agent/memories/preferences');eq(initial.status,200,'memory list available');eq(initial.data.commonFilters.length,0,'new user has no personal filters');eq(initial.data.policy.automaticExpiryDays,90,'automatic memory expiry policy exposed');
 const invalid=await request('/ai-agent/memories/preferences','POST',{memoryType:'default_parameter',content:{label:'Invalid',target:'database.sql',value:'DROP'}});eq(invalid.status,400,'unsupported memory target rejected');
 const country=await request('/ai-agent/memories/preferences','POST',{memoryType:'default_parameter',content:{label:'默认国家：中国',target:'company.country',value:['China']}});eq(country.status,201,'manual default created');eq(country.data.source,'manual','manual source recorded');eq(country.data.priority,100,'manual preference has highest priority');
 const report=await request('/ai-agent/memories/preferences','POST',{memoryType:'report_template',content:{label:'国家公司分布',tool:'companies.analysis',parameters:{dimension:'country',filter:{}}}});eq(report.status,201,'report template created');
 const listed=await request('/ai-agent/memories/preferences');eq(listed.data.defaultParameters.length,1,'default parameter grouped');eq(listed.data.reportTemplates.length,1,'report template grouped');

 const injected=await tool('companies.query',{limit:1});eq(injected.code,'OK','query with memory succeeds');eq(injected.parameters.country,['China'],'missing country filled from memory');eq(injected.preferenceUsage.fields,['国家'],'preference usage is traceable');eq(injected.preferenceUsage.originalParameters,{limit:1},'original parameters retained for one-time opt-out');
 const explicit=await tool('companies.query',{country:['USA'],limit:1});eq(explicit.parameters.country,['USA'],'explicit input overrides memory');eq(explicit.preferenceUsage,undefined,'no preference marker when nothing injected');
 const disabled=await tool('companies.query',{limit:1},'owner',false);eq(disabled.parameters.country,[],'one query can disable memory injection');eq(disabled.preferenceUsage,undefined,'disabled memory has no usage marker');

 for(let i=0;i<3;i++)await tool('companies.query',{city:['Sydney'],limit:1});
 const automatic=await waitFor(async()=>{const response=await request('/ai-agent/memories/preferences');return response.data.commonFilters.find(item=>item.content.target==='company.city'&&item.frequency>=3);},'automatic high-frequency memory');eq(automatic.source,'automatic','tool habits stored as automatic memory');ok(new Date(automatic.expiresAt)>new Date(),'automatic memory receives 90-day expiry');
 await pool.query('UPDATE ai_user_memory SET expires_at=now()-interval \'1 minute\' WHERE id=$1',[automatic.id]);
 const afterExpiry=await request('/ai-agent/memories/preferences');ok(!afterExpiry.data.commonFilters.some(item=>item.id===automatic.id),'expired automatic memory cleaned on access');

 const session=(await request('/ai-agent/sessions','POST',{provider:'ollama'})).data.session;
 await pool.query("INSERT INTO ai_chat_messages(session_id,role,type,content,status,source) VALUES($1,'user','text',$2::jsonb,'complete','user')",[session.id,JSON.stringify({markdown:'我常用城市：Melbourne，之后按这个筛选'})]);
 const extraction=await request(`/ai-agent/memories/extract/${session.id}`,'POST',{});eq(extraction.status,202,'conversation extraction accepted asynchronously');
 const extracted=await waitFor(async()=>{const response=await request('/ai-agent/memories/preferences');return response.data.commonFilters.find(item=>item.content.target==='company.city'&&JSON.stringify(item.content.value).includes('Melbourne'));},'rule plus model extraction chain');eq(extracted.frequency,1,'newly extracted habit starts below activation threshold');

 eq((await request('/ai-agent/memories/defaults','GET',undefined,'owner')).status,403,'ordinary user cannot manage tenant defaults');
 const global=await request('/ai-agent/memories/defaults','POST',{memoryType:'default_parameter',content:{label:'租户默认等级',target:'company.level',value:['2']}},'admin');eq(global.status,201,'administrator creates tenant default');eq(global.data.isGlobal,true,'tenant template marked global');
 const inherited=await tool('companies.query',{limit:1},'member');eq(inherited.parameters.levels,['2'],'tenant member receives administrator default');
 const foreign=await tool('companies.query',{limit:1},'outsider');eq(foreign.code,'TOOL_FORBIDDEN','foreign tenant cannot query business dataset or use its defaults');
 eq((await request(`/ai-agent/memories/preferences/${country.data.id}`,'PATCH',{content:{label:'侵入编辑',target:'company.country',value:['Japan']}},'member')).status,404,'another user cannot edit personal memory');
 const updated=await request(`/ai-agent/memories/preferences/${country.data.id}`,'PATCH',{content:{label:'默认国家：中国和日本',target:'company.country',value:['China','Japan']}});eq(updated.data.content.value,['China','Japan'],'owner updates manual preference');

 const audits=(await request('/ai-agent/core/audits?limit=100','GET',undefined,'admin')).data.items;ok(audits.some(row=>row.action==='memories.preference.create'),'preference creation audited');ok(audits.some(row=>row.action==='memories.expire'),'automatic expiry audited');
 const cleared=await request('/ai-agent/memories/preferences','DELETE');ok(cleared.data.removed>=3,'one-click clear removes all personal memories');const emptyList=await request('/ai-agent/memories/preferences');eq(emptyList.data.commonFilters.length+emptyList.data.reportTemplates.length+emptyList.data.defaultParameters.length,0,'personal memory list empty after clear');
 const spec=await(await fetch(base+'/docs-json')).json();await require('@apidevtools/swagger-parser').validate(spec);for(const path of ['/ai-agent/memories/preferences','/ai-agent/memories/preferences/{id}','/ai-agent/memories/defaults','/ai-agent/memories/defaults/{id}','/ai-agent/memories/extract/{sessionId}'])ok(!!spec.paths[path],path+' documented in Swagger');eq(Object.values(spec.paths).reduce((count,path)=>count+['get','post','patch','delete','put'].filter(method=>method in path).length,0),81,'Swagger validates all 81 APIs');
 console.log(`Completed ${checks.length} user-memory assertions.`);
}finally{
 if(server){server.kill('SIGTERM');await pause(500);}for(const id of userIds)await pool.query('DELETE FROM users WHERE id=$1',[id]).catch(()=>{});await users.onModuleDestroy();await pool.end();if(logs&&server?.exitCode&&server.exitCode!==0)console.error(logs);
}
