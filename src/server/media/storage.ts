import fs, { promises as files } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import type { MediaGroup } from '../../shared/r2Media';
import { Catalog, type Entry } from './catalog';
import { checkObjectHeaders, chunksOf, hash, mediaType, MediaError, r2Objects, verifiedRead, type ObjectStore } from './r2Objects';

export type MediaRoots = Record<MediaGroup,string>;
export const stamp = (stat: fs.Stats) => [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
export function allowedFile(stat: fs.Stats) {
  return stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 50*1024*1024;
}
export function safeRoot(root:string) {
  if (!fs.lstatSync(root).isDirectory() || path.relative(path.resolve(root),fs.realpathSync(root)) !== '')
    throw new MediaError('Thư mục media không hợp lệ hoặc đi qua liên kết.');
}

export class MediaStorage {
  readonly catalog: Catalog;
  constructor(readonly roots: MediaRoots, directory: string, readonly connect:()=>ObjectStore = ()=>r2Objects(process.env)) {
    this.catalog = new Catalog(path.join(directory,'media-r2.sqlite'));
  }
  remote() {
    const store = this.connect();
    this.catalog.check(store);
    return store;
  }
  target(group:MediaGroup,name:string) {
    if(!mediaType(group,name)) throw new MediaError('Tên tệp media không hợp lệ.');
    return path.join(this.roots[group],name);
  }
  hasAudio(name:string) {
    return Boolean(this.catalog.entry('audio',name)?.active) || fs.existsSync(this.target('audio',name));
  }
  matches(file: Entry) {
    if(!file.local) return false;
    const current = fs.lstatSync(this.target(file.groupId,file.name),{throwIfNoEntry:false});
    return current && allowedFile(current) && stamp(current) === file.local;
  }
  async upload(group:MediaGroup,name:string,data:Buffer,local:string|null,own:()=>void) {
    const mime = mediaType(group,name);
    if(!mime || !data.length || data.length > 50*1024*1024) throw new MediaError('Tệp media vượt phạm vi hỗ trợ.');
    const digest = hash(data);
    if(group !== 'audio' && !name.startsWith(digest + '.')) throw new MediaError('Nội dung tệp không khớp mã SHA-256 trong tên.');
    // TTS logical keys hash the input, not the audio. Never replace the last good version.
    const remote = group + '/' + (group === 'audio' ? name.slice(0,64) + '/' + digest + '.mp3' : name);
    const file:Entry = {groupId:group,name,remote,digest,bytes:data.length,active:1,local};
    const store = this.remote();
    const previous = this.catalog.entry(group,name);
    const created = previous?.remote !== remote &&
      await this.catalog.reservedPut(store,data.length,()=>store.put(remote,data,mime));
    // Fresh direct transfers retain the original as fallback. For R2-only
    // writes and reused keys, confirm read access and identity without a GET.
    if(!created || !local) await checkObjectHeaders(store,remote,data);
    own();
    if (local && !this.matches(file)) throw new MediaError('Bản trên hosting đã thay đổi trong khi sao chép.');
    this.catalog.save(file);
  }
  // Existing call sites keep their original atomic local writer and public URL.
  async write(group:MediaGroup,name:string,data:Buffer,writeLocal:()=>void,force=false) {
    if(!this.catalog.exists) { writeLocal(); return; }
    await this.catalog.lock(group+'/'+name,async own=>{
      const current = this.catalog.entry(group,name);
      if(current?.active && !force) return;
      if(this.catalog.settings().destination === 'r2') {
        if(!force && !current && fs.existsSync(this.target(group,name))) return;
        await this.upload(group,name,data,null,own);
        return;
      }
      writeLocal();
      if(current && force) this.catalog.db.prepare('DELETE FROM files WHERE groupId=? AND name=?').run(group,name);
    });
  }
  async readImage(name:string,limit:number) {
    const file = this.catalog.entry('listening-media',name);
    const target = this.target('listening-media',name);
    if (!mediaType('listening-media',name)?.startsWith('image/')) throw new MediaError('Cần tệp ảnh.');
    if(file?.active) {
      if(file.bytes>limit) throw new MediaError('Ảnh vượt giới hạn.',413);
      try { return await verifiedRead(this.remote(),file,true); }
      catch { if(!this.matches(file)) throw new MediaError('Không đọc được ảnh từ R2.',503); }
    }
    return files.readFile(target);
  }
  async restore(file:Entry,own:()=>void) {
    const target = this.target(file.groupId,file.name);
    safeRoot(this.roots[file.groupId]);
    let current = fs.lstatSync(target,{throwIfNoEntry:false});
    if(current && (!allowedFile(current) || hash(await files.readFile(target)) !== file.digest)) {
      throw new MediaError('Hosting có tệp cùng tên nhưng khác nội dung. Giữ nguyên hai bản để kiểm tra.');
    }
    if(!current) {
      const bytes = await verifiedRead(this.remote(),file,true);
      own();
      const space = await files.statfs(this.roots[file.groupId]);
      if(space.bavail*space.bsize < file.bytes+256*1024*1024) throw new MediaError('Hosting thiếu dung lượng dự phòng.');
      const tmp = target+'.'+randomUUID()+'.tmp';
      try {
        await files.writeFile(tmp,bytes,{flag:'wx'});
        own();
        await files.link(tmp,target);
      } finally { await files.rm(tmp,{force:true}); }
      current = fs.lstatSync(target);
    }
    own();
    if(!allowedFile(current) || stamp(current)!==stamp(fs.lstatSync(target)) || hash(await files.readFile(target))!==file.digest)
      throw new MediaError('Chưa xác minh được tệp đã khôi phục.');
    this.catalog.save({...file,active:0,local:stamp(current)});
  }

  serve(group:MediaGroup):RequestHandler {
    return (req,res,next)=>{
      if(req.method!=='GET' && req.method!=='HEAD') return next();
      let name:string;
      try { name = decodeURIComponent(req.path.slice(1)); } catch { return res.sendStatus(400); }
      const mime = mediaType(group,name);
      if(!mime) return next();
      const file = this.catalog.entry(group,name);
      if(!file?.active) return next();
      const serve = async()=>{
        const store = this.remote();
        // Ordinary browser playback can go straight to private R2. Keep editor/canvas
        // and fetch requests same-origin, with local fallback during the trial.
        if (!file.local && req.method==='GET' && req.get('sec-fetch-dest')==='audio'
          && req.get('sec-fetch-mode')==='no-cors' && mime.startsWith('audio/')) {
          const url = await store.link(file.remote);
          res.set({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',Location:url}).status(307).end();
          return;
        }
        const range = req.get('range');
        const upstream = await store.read(file.remote,range && /^bytes=\d*-\d*$/.test(range) ? range : undefined,req.method==='HEAD');
        if(upstream.status===416) {
          await upstream.body?.cancel();
          res.set('Content-Range','bytes */'+file.bytes).status(416).end(); return;
        }
        if(![200,206].includes(upstream.status) || (upstream.status===200 && Number(upstream.headers.get('content-length'))!==file.bytes)) {
          await upstream.body?.cancel(); throw new MediaError('Không đọc được media.');
        }
        res.status(upstream.status).set({
          'Content-Type':mime,'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
          'Cache-Control':group==='audio'?'private, no-cache':'public, max-age=31536000, immutable',
        });
        for(const h of ['content-length','content-range','etag']) {
          const value = upstream.headers.get(h);
          if(value) res.set(h,value);
        }
        if(req.method==='HEAD' || !upstream.body) { res.end(); return; }
        await pipeline(chunksOf(upstream.body),res);
      };
      void serve().catch(()=>{
        if(res.headersSent || res.destroyed) return res.destroy();
        if(this.matches(file)) return next();
        res.set('Cache-Control','no-store').status(503).end();
      });
    };
  }
}
