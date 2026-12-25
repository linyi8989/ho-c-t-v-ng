import assert from 'node:assert/strict';
import test, {type TestContext} from 'node:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import express from 'express';
import Database from 'better-sqlite3';
import {mediaLimit,releasePhrase,type MediaAction,type MediaGroup} from '../../shared/r2Media';
import {MediaStorage} from './storage';
import {MediaJobs} from './jobs';
import {hash,r2Objects,type ObjectStore} from './r2Objects';
import { createMaintenanceRouter } from '../maintenance/router';
import { createMaintenance, maintenanceConfig } from '../../../scripts/maintenance-core.mjs';

const sample=Buffer.from('ID3'+'123456789'.repeat(50)), name=hash('say this')+'.mp3';
function fixture(t:TestContext) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vh-r2-test-'));
  const roots={audio:path.join(root,'audio'),'vocab-images':path.join(root,'vocab-images'),'listening-media':path.join(root,'listening-media')};
  Object.values(roots).forEach(dir=>fs.mkdirSync(dir));
  const remote=new Map<string,Buffer>();
  let puts=0;
  const store:ObjectStore={
    id:'test',bucket:'fixture',async usage(){return Array.from(remote.values()).reduce((n,b)=>n+b.length,0);},
    async read(key,range,head) {
      const data=remote.get(key);
      if(!data)return new Response(null,{status:404});
      if(range) return new Response(new Uint8Array(data.subarray(1,4)),{status:206,headers:{'content-length':'3','content-range':'bytes 1-3/'+data.length}});
      return new Response(head?null:new Uint8Array(data),{headers:{'content-length':String(data.length)}});
    },
    async put(key,data){puts++;if(remote.has(key))return false;remote.set(key,Buffer.from(data));return true;},
    async link(){return 'https://example.invalid/signed';},
  };
  const storage=new MediaStorage(roots,root,()=>store);
  const service=createMaintenance(maintenanceConfig({SQLITE_DB_PATH:path.join(root,'app.sqlite'),MAINTENANCE_ACCOUNT_ROOT:root},root));
  const jobs=new MediaJobs(storage,service.withMediaRelease);
  t.after(()=>{storage.catalog.close();fs.rmSync(root,{recursive:true,force:true});});
  const local=path.join(roots.audio,name);
  const preview=async(action:MediaAction,group:MediaGroup='audio')=>(await jobs.preview('admin',action,[group])).job!;
  const step=async(id:string)=>jobs.step('admin',{id});
  return {storage,roots,store,jobs,service,remote,local,preview,step,puts:()=>puts};
}

test('copy is staged, ignores temporary and linked files, can resume after restart without duplicate PUT',async t=>{
  const f=fixture(t);
  assert.equal(f.jobs.status().destination,'local');
  assert.equal(f.storage.catalog.exists,false);
  await assert.rejects(f.jobs.preview('admin','copy',['../' as MediaGroup]));
  assert.equal(f.storage.catalog.exists,false);
  fs.writeFileSync(f.local,sample);
  for(let i=0;i<9;i++)fs.writeFileSync(path.join(f.roots.audio,hash(String(i))+'.mp3'),sample);
  fs.writeFileSync(path.join(f.roots.audio,'private.mp3'),sample);
  fs.mkdirSync(path.join(f.roots.audio,'.tmp-pdf-import'));
  fs.linkSync(path.join(f.roots.audio,'private.mp3'),path.join(f.roots.audio,hash('other')+'.mp3'));
  const plan=await f.preview('copy');
  assert.equal(plan.total,10);assert.equal(plan.skipped,3);assert.equal(f.puts(),0);
  const batch=await f.step(plan.id);
  assert.equal(batch.job!.done,8);
  await assert.rejects(f.preview('copy'));
  f.storage.catalog.close();
  assert.equal((await f.step(plan.id)).job!.done,10);
  assert.equal(f.puts(),10);
  assert.equal(f.storage.catalog.entry('audio',name)?.active,0);
  assert.deepEqual(fs.readFileSync(f.local),sample);
  const second=await f.preview('copy');
  await assert.rejects(f.step(plan.id));
  await f.step(second.id);await f.step(second.id);assert.equal(f.puts(),10);
});

test('hash mismatch and changes stop activation, retry succeeds, release requires backup and fresh verification, restore is reversible',async t=>{
  const f=fixture(t);
  fs.writeFileSync(f.local,sample);
  await f.step((await f.preview('copy')).id);
  const key=f.storage.catalog.entry('audio',name)!.remote;
  const job=await f.preview('activate');
  f.remote.set(key,Buffer.alloc(sample.length));
  assert.equal((await f.step(job.id)).job!.failed,1);
  assert.equal(f.storage.catalog.entry('audio',name)?.active,0);
  f.remote.set(key,sample);
  await f.jobs.step('admin',{id:job.id,retry:true});
  assert.equal(f.storage.catalog.entry('audio',name)?.active,1);
  const cleanup=await f.preview('release');
  assert.equal(cleanup.total,1);
  await assert.rejects(f.step(cleanup.id));
  await assert.rejects(f.jobs.step('admin',{id:cleanup.id,confirmation:releasePhrase(cleanup)}));
  const input={id:cleanup.id,backup:true,confirmation:releasePhrase(cleanup)};
  f.remote.delete(key);
  assert.equal((await f.jobs.step('admin',input)).job!.failed,1);
  assert.ok(fs.existsSync(f.local));
  f.remote.set(key,sample);
  const state=path.join(f.service.config.stateRoot,'state.json');
  const held=JSON.parse(fs.readFileSync(state,'utf8'));
  held.holds[hash('tts:'+name)]={until:Date.now()+60000};
  fs.writeFileSync(state,JSON.stringify(held));
  assert.equal((await f.jobs.step('admin',{...input,retry:true})).job!.failed,1);
  assert.ok(fs.existsSync(f.local));
  held.holds={};fs.writeFileSync(state,JSON.stringify(held));
  assert.equal((await f.jobs.step('admin',{...input,retry:true})).job!.done,1);
  assert.ok(!fs.existsSync(f.local));assert.ok(f.storage.hasAudio(name));
  await f.step((await f.preview('restore')).id);
  assert.deepEqual(fs.readFileSync(f.local),sample);
  assert.equal(f.storage.catalog.entry('audio',name)?.active,0);
  assert.equal(f.remote.size,1);
});

test('reject modified originals and protect a newly regenerated audio version',async t=>{
  const f=fixture(t);
  fs.writeFileSync(f.local,sample);
  const job=await f.preview('copy');
  fs.appendFileSync(f.local,'modified');
  assert.equal((await f.step(job.id)).job!.failed,1);
  assert.equal(f.puts(),0);
  await f.jobs.destination('admin','r2');
  const fail=()=>assert.fail('unexpected local write');
  await f.storage.write('audio',name,sample,fail,true);
  const first=f.storage.catalog.entry('audio',name)!;
  f.store.read=async()=>new Response(null,{status:403});
  await assert.rejects(f.storage.write('audio',name,Buffer.from('new'),fail,true));
  assert.equal(f.storage.catalog.entry('audio',name)!.digest,first.digest);
  assert.ok(f.storage.hasAudio(name));
  assert.deepEqual(f.remote.get(first.remote),sample);
});

test('new uploads use selected destination, obey cap across concurrent calls, protect against bucket changes and read back Smart Import',async t=>{
  const f=fixture(t);
  const data=Buffer.from('sample picture'),key=hash(data)+'.png';
  const fail=()=>assert.fail('unexpected local write');
  await f.jobs.destination('admin','r2');
  f.storage.catalog.db.prepare('UPDATE config SET used=?').run(mediaLimit-data.length);
  const results=await Promise.allSettled(['listening-media','vocab-images'].map(g=>f.storage.write(g as MediaGroup,key,data,fail)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(f.puts(),1);
  assert.equal(f.jobs.status().used,mediaLimit);
  await f.jobs.refresh();
  await f.storage.write('listening-media',key,data,fail);
  await f.storage.write('listening-media',key,data,fail);
  assert.deepEqual(await f.storage.readImage(key,100),data);
  await assert.rejects(f.storage.readImage(key,1));
  await assert.rejects(f.storage.readImage('../'+key,100));
  f.store.id='unexpected';
  await assert.rejects(f.jobs.refresh());
  await f.jobs.destination('admin','local');
  await f.storage.write('audio',name,sample,()=>fs.writeFileSync(f.local,sample));
  assert.ok(fs.existsSync(f.local));
});

test('real maintenance routes require super admin, legacy media serves range, HEAD and verified fallback',async t=>{
  const f=fixture(t);fs.writeFileSync(f.local,sample);
  const app=express();app.use(express.json());
  app.use('/audio',f.storage.serve('audio'),express.static(f.roots.audio));
  app.use('/api',createMaintenanceRouter({media:f.jobs,service:f.service,
    authenticateUser:(req,res,next)=>{if(!req.get('role'))return void res.sendStatus(401);Object.assign(req,{user:{id:'test'}});next();},
    requireSuperAdmin:(req,res,next)=>{if(req.get('role')!=='admin')return void res.sendStatus(403);next();}}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',()=>resolve(true)));
  t.after(()=>{server.closeAllConnections();server.close();});
  const address=server.address();assert.ok(address && typeof address==='object');
  const base='http://127.0.0.1:'+address.port;
  const url=base+'/audio/'+name+'?v=1';
  for(const route of ['usage','destination','preview','step','status','catalog']){
    const init={method:route==='status'||route==='catalog'?'GET':'POST'};
    assert.equal((await fetch(base+'/api/r2/'+route,init)).status,401);
    assert.equal((await fetch(base+'/api/r2/'+route,{...init,headers:{role:'teacher'}})).status,403);
  }
  assert.equal(f.storage.catalog.exists,false);
  const post=async(action:string,body:object)=>{
    const response=await fetch(base+'/api/r2/'+action,{method:'POST',headers:{role:'admin','Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.match(response.headers.get('cache-control')!,/no-store/);
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal((await fetch(url)).status,200);
  for(const action of ['copy','activate']){
    const plan=await post('preview',{action,groups:['audio']});
    assert.equal((await post('step',{id:plan.job.id})).job.done,1);
  }
  const ranged=await fetch(url,{headers:{Range:'bytes=1-3'}});
  const backup=await fetch(base+'/api/r2/catalog',{headers:{role:'admin'}});
  assert.equal(backup.status,200);
  const backupPath=path.join(path.dirname(f.roots.audio),'backup.sqlite');
  fs.writeFileSync(backupPath,Buffer.from(await backup.arrayBuffer()));
  const restored=new Database(backupPath,{readonly:true});
  assert.equal(restored.pragma('quick_check',{simple:true}),'ok');
  assert.equal(restored.prepare('SELECT active FROM files WHERE name=?').pluck().get(name),1);
  restored.close();
  assert.equal(ranged.status,206);assert.deepEqual(Buffer.from(await ranged.arrayBuffer()),sample.subarray(1,4));
  assert.equal((await fetch(url,{method:'HEAD'})).headers.get('content-length'),String(sample.length));
  f.remote.clear();
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()),sample);
  fs.writeFileSync(f.local,'changed');
  assert.equal((await fetch(url)).status,503);
});

test('S3 adapter paginates the whole bucket, signs conditional writes and fails closed on malformed usage',async()=>{
  const env={R2_ENDPOINT:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com',R2_BUCKET_NAME:'fixture',
    R2_ACCESS_KEY_ID:randomBytes(16).toString('hex'),R2_SECRET_ACCESS_KEY:randomBytes(32).toString('hex')};
  let page=0;
  const store=r2Objects(env,async(input,options)=>{
    assert.ok(input instanceof Request);assert.equal(options?.redirect,'error');
    assert.ok(input.headers.has('authorization'));
    if(input.method==='PUT'){
      assert.equal(input.headers.get('if-none-match'),'*');
      assert.equal(input.headers.get('x-amz-content-sha256'),hash(sample));
      assert.deepEqual(Buffer.from(await input.arrayBuffer()),sample);return new Response(null,{status:412});
    }
    page++;
    if(page===3)return new Response('<invalid/>');
    if(page===2)assert.equal(new URL(input.url).searchParams.get('continuation-token'),'next+/=');
    return new Response('<ListBucketResult><KeyCount>1</KeyCount><IsTruncated>'+(page===1)+'</IsTruncated><Contents><Size>53</Size></Contents><NextContinuationToken>next+/=</NextContinuationToken></ListBucketResult>');
  });
  assert.equal(await store.usage(),106);
  await assert.rejects(store.usage());
  assert.equal(await store.put('audio/file',sample,'audio/mpeg'),false);
});
