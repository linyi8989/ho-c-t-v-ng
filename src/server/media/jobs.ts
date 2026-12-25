import { randomUUID } from 'node:crypto';
import fs, { promises as files } from 'node:fs';
import { mediaActions, mediaGroups, mediaLimit, releasePhrase, transferParallelism, type MediaAction, type MediaGroup, type MediaJob } from '../../shared/r2Media';
import { hash, mediaType, MediaError, verifiedRead } from './r2Objects';
import { allowedFile, MediaStorage, safeRoot, stamp } from './storage';
import type { Entry } from './catalog';

interface Task { groupId:MediaGroup; name:string; size:number; stamp:string }
type Held = (group:MediaGroup,name:string)=>boolean;
type ReleaseGuard = (actor:string,action:(held:Held)=>Promise<void>)=>Promise<unknown>;

// Limit the group before opening any files. A large file must never overlap
// another group: PUT can temporarily hold multiple copies of each buffer.
function parallelLimit(size:number) {
  if(size>8*1024*1024) return 1;
  if(size>=1024*1024) return 2;
  return transferParallelism;
}

function temporaryFailure(error:unknown) {
  if(error instanceof MediaError) return error.transient;
  return error instanceof Error && 'code' in error &&
    ['EMFILE','ENFILE','EAGAIN','EBUSY','SQLITE_BUSY'].includes(String(error.code));
}

export class MediaJobs {
  constructor(private storage:MediaStorage, private releaseGuard:ReleaseGuard) {}
  private get catalog() { return this.storage.catalog; }
  status() { return this.catalog.status(); }
  backup():Buffer {
    const db=this.catalog.db;
    if(db.pragma('quick_check',{simple:true})!=='ok') throw new MediaError('Danh mục không vượt qua kiểm tra toàn vẹn.');
    return db.serialize();
  }
  async refresh() {
    const store = this.storage.connect();
    this.catalog.initialize(store);
    await this.catalog.refresh(store);
    return this.status();
  }
  async destination(actor:string,value:unknown) {
    if(value!=='local' && value!=='r2') throw new MediaError('Nơi lưu không hợp lệ.',400);
    if(value==='r2') {
      await this.refresh();
      if(this.catalog.settings().used! >= mediaLimit) throw new MediaError('Kho đã chạm ngưỡng 9,5 GB.');
    }
    if(this.catalog.exists) {
      this.catalog.db.transaction(()=>{
        this.catalog.db.prepare('UPDATE config SET destination=?').run(value);
        this.catalog.audit(actor,'destination',value);
      })();
    }
    return this.status();
  }
  async preview(actor:string,action:MediaAction,groups:MediaGroup[],replaceId?:string) {
    if(typeof action!=='string'||!Object.hasOwn(mediaActions,action)||!Array.isArray(groups)||
       groups.length<1||groups.length>3||new Set(groups).size!==groups.length||
       !groups.every(g=>typeof g==='string'&&Object.hasOwn(mediaGroups,g))) throw new MediaError('Chọn đúng thao tác và nhóm media.',400);
    const store = this.storage.connect();
    this.catalog.initialize(store);
    return this.catalog.lock('job',async own=>{
      const current = this.status().job;
      if (current && current.total>current.done && current.id!==replaceId)
        throw new MediaError('Còn đợt đang dở. Kiểm tra danh sách trước khi quét lại.');
      const uploading=action==='direct';
      if(uploading) await this.catalog.refresh(store);
      const tasks:Task[] = [];
      let skipped=0;
      for(const group of groups) {
        safeRoot(this.storage.roots[group]);
        const tracked: Entry[] = this.catalog.db.prepare('SELECT * FROM files WHERE groupId=?').all(group);
        if(action==='restore') {
          for(const file of tracked) {
            if(file.active) tasks.push({groupId:group,name:file.name,size:file.bytes,stamp:file.digest});
          }
          continue;
        }
        const byName = new Map(tracked.map(f=>[f.name,f]));
        const dir = await files.opendir(this.storage.roots[group]);
        for await (const child of dir) {
          if(!child.isFile() || !mediaType(group,child.name)) { skipped++; continue; }
          const file = byName.get(child.name);
          if(uploading && file?.active ||
             action==='release' && (!file?.active || !file.local)) { skipped++; continue; }
          const stat = await files.lstat(this.storage.target(group,child.name));
          if(!allowedFile(stat) || (!uploading && stamp(stat)!==file?.local)) { skipped++; continue; }
          tasks.push({groupId:group,name:child.name,size:stat.size,stamp:stamp(stat)});
        }
      }
      own();
      const job = {id:randomUUID(),action,groups,created:Date.now(),skipped};
      const db=this.catalog.db;
      db.transaction(()=>{
        db.prepare('DELETE FROM queue').run();
        const add = db.prepare("INSERT INTO queue VALUES(@groupId,@name,@size,@stamp,'waiting','')");
        for(const task of tasks) add.run(task);
        db.prepare('UPDATE config SET job=?').run(JSON.stringify(job));
        this.catalog.audit(actor,'preview',JSON.stringify({...job,count:tasks.length}));
      }).immediate();
      return this.status();
    });
  }

  private async execute(task:Task,job:MediaJob,actor:string,check:()=>void,held?:Held) {
    const {groupId:group,name} = task, storage=this.storage;
    const target = storage.target(group,name);
    safeRoot(storage.roots[group]);
    const file = this.catalog.entry(group,name);
    if (job.action==='restore') {
      if (!file || file.digest!==task.stamp) throw new MediaError('Phiên bản tệp đã đổi. Hãy quét lại.');
      await storage.restore(file,check);
      return;
    }
    const before = await files.lstat(target);
    if(!allowedFile(before) || stamp(before)!==task.stamp) throw new MediaError('Tệp đã đổi sau khi quét.');
    const handle = await files.open(target,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    let data: Buffer;
    try {
      if(stamp(await handle.stat())!==task.stamp) throw new MediaError('Tệp đã đổi khi mở.');
      data = await handle.readFile();
    } finally { await handle.close(); }
    if(job.action==='direct') {
      // A restart can occur between saving the mapping and marking the queue row done.
      if(file?.active && file.local===task.stamp && storage.matches(file)) return;
      if(file?.active) throw new MediaError('Tệp đã chuyển sang R2. Hãy quét lại.');
      await storage.upload(group,name,data,task.stamp,check);
      return;
    }
    if(!file || file.local!==task.stamp || file.digest!==hash(data)) throw new MediaError('Bản gốc đã thay đổi.');
    await verifiedRead(storage.remote(),file);
    check();
    safeRoot(storage.roots[group]);
    if(!storage.matches(file)) throw new MediaError('Tệp hosting đã thay đổi.');
    if(job.action!=='release' || !file.active || !held || held(group,name)) throw new MediaError('Tệp đang được bảo vệ.');
    this.catalog.audit(actor,'release-intent',JSON.stringify({id:job.id,group,name,sha256:file.digest}));
    // The remote mapping remains active even if Passenger stops before the second update.
    fs.unlinkSync(target);
    this.catalog.save({...file,local:null});
    this.catalog.audit(actor,'released',group+'/'+name);
  }

  async step(actor:string,input:{id?:string;confirmation?:string;backup?:boolean;retry?:boolean;slow?:boolean}) {
    return this.catalog.lock('job',async owner=>{
      const status=this.status();
      const job = status.job;
      if(!job || job.id!==input.id) throw new MediaError('Đợt xử lý đã thay đổi. Hãy tải lại trang.');
      if(!Object.hasOwn(mediaActions,job.action))
        throw new MediaError('Đợt cũ đã dừng. Hãy tải lại trang và quét bằng “Tải lên và dùng ngay”.');
      if(job.action==='release' && (input.backup!==true || input.confirmation!==releasePhrase(job)))
        throw new MediaError('Cần bản sao lưu độc lập và xác nhận đúng số tệp.',400);
      const db = this.catalog.db;
      if(job.failed && input.retry!==true) return status;
      if(input.retry===true) db.prepare("UPDATE queue SET state='waiting',message='' WHERE state='error'").run();
      const direct=job.action==='direct';
      const batch:Task[] = db.prepare("SELECT * FROM queue WHERE state='waiting' ORDER BY rowid LIMIT ?").all(direct?32:8);
      const limit=direct && input.slow!==true ? job.parallelism ?? transferParallelism : 1;
      const backoff=input.retry===true ? 0 : job.backoff ?? 0;
      let slowDown=false;
      // Refresh once before workers start, never in competition with their reservations.
      if(direct && batch.length && (status.measured||0)<Date.now()-14*60000)
        await this.catalog.refresh(this.storage.remote());
      const started=Date.now();
      const update=db.prepare('UPDATE queue SET state=?,message=? WHERE groupId=? AND name=?');
      const processFile=async (item:Task,held?:Held)=>{
        owner();
        let failure = '';
        try {
          await this.catalog.lock(item.groupId+'/'+item.name,async own=>{
            await this.execute(item,job,actor,()=>{own();owner();},held);
          });
        } catch(e) {
          if(direct && temporaryFailure(e)) {
            slowDown=true;
            // Leave this row waiting for a bounded retry in the next request.
            if(backoff<2) return false;
          }
          failure = e instanceof MediaError ? e.message : 'Không xử lý được tệp. Kiểm tra quyền và dung lượng.';
        }
        owner();
        update.run(failure?'error':'done',failure,item.groupId,item.name);
        return !failure;
      };
      const run = async (held?:Held)=>{
        for(let offset=0;offset<batch.length && Date.now()-started<8000;) {
          let width=0,cap=limit;
          while(width<cap && offset+width<batch.length) {
            const nextLimit=parallelLimit(batch[offset+width].size);
            if(width>=nextLimit) break;
            cap=Math.min(cap,nextLimit);
            width++;
          }
          // Hold the job lease until all in-flight writes have settled, even on a DB error.
          const results=await Promise.allSettled(batch.slice(offset,offset+width).map(item=>processFile(item,held)));
          const rejected=results.find(r=>r.status==='rejected');
          if(rejected) throw rejected.reason;
          if(results.some(r=>r.status==='fulfilled' && !r.value)) break;
          offset+=width;
        }
      };
      if(job.action==='release') await this.releaseGuard(actor,run);
      else await run();
      if(direct && (slowDown || job.backoff || limit<transferParallelism)) {
        owner();
        const parallelism=slowDown ? Math.max(1,Math.floor(limit/2)) : Math.min(transferParallelism,limit+1);
        const metadata=JSON.parse(this.catalog.settings().job!);
        db.prepare('UPDATE config SET job=?').run(JSON.stringify({...metadata,parallelism,backoff:slowDown?Math.min(backoff+1,2):0}));
      }
      const result = this.status();
      this.catalog.audit(actor,'step',JSON.stringify({id:job.id,done:result.job?.done,failed:result.job?.failed}));
      return result;
    });
  }
}
