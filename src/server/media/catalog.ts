import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mediaLimit, type MediaGroup, type MediaJob, type MediaStatus } from '../../shared/r2Media';
import { MediaError, type ObjectInfo, type ObjectStore } from './r2Objects';

export interface Entry extends ObjectInfo {
  name: string;
  groupId: MediaGroup;
  active: number;
  local: string | null;
}
interface Settings {
  store: string; bucket: string; destination: 'local'|'r2'; used: number | null; measured: number | null;
  job: string | null;
}

// This sidecar is independent of app.sqlite. A legacy install never creates it on startup or GET.
export class Catalog {
  private handle?: InstanceType<typeof Database>;
  constructor(private readonly filename: string) {}
  close() { this.handle?.close(); this.handle = undefined; }
  get exists() { return Boolean(this.handle) || fs.existsSync(this.filename); }
  private open(create:boolean) {
    const stat = fs.lstatSync(this.filename,{throwIfNoEntry:false});
    if (stat && (!stat.isFile() || stat.nlink!==1)) throw new MediaError('Vị trí danh mục không an toàn.');
    const db = new Database(this.filename,{fileMustExist:!create,timeout:3000});
    if (db.pragma('application_id',{simple:true})!==0x52324d31 &&
      (!create || db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get())) {
      db.close();
      throw new MediaError('Tệp danh mục không thuộc hệ thống media R2.');
    }
    return db;
  }
  get db() {
    if (this.handle) return this.handle;
    if (!fs.existsSync(this.filename)) throw new MediaError('Hãy quét media trước.');
    const db = this.open(false);
    this.handle = db;
    return db;
  }
  initialize(store: ObjectStore) {
    fs.mkdirSync(path.dirname(this.filename),{recursive:true});
    if (!this.handle) this.handle = this.open(true);
    const db = this.db;
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('application_id = 0x52324d31');
    db.exec('CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, store TEXT, bucket TEXT, destination TEXT, used INTEGER, measured INTEGER, job TEXT);'+
      'CREATE TABLE IF NOT EXISTS files(groupId TEXT,name TEXT,remote TEXT,digest TEXT,bytes INTEGER,active INTEGER,local TEXT, PRIMARY KEY(groupId,name));'+
      'CREATE TABLE IF NOT EXISTS queue(groupId TEXT,name TEXT,size INTEGER,stamp TEXT,state TEXT,message TEXT,PRIMARY KEY(groupId,name));'+
      'CREATE INDEX IF NOT EXISTS steps ON queue(state);'+
      'CREATE TABLE IF NOT EXISTS locks(name TEXT PRIMARY KEY,owner TEXT,untilMs INTEGER);'+
      'CREATE TABLE IF NOT EXISTS reservations(owner TEXT PRIMARY KEY,untilMs INTEGER);'+
      'CREATE TABLE IF NOT EXISTS audit(at INTEGER,actor TEXT,action TEXT,info TEXT)');
    db.prepare("INSERT OR IGNORE INTO config VALUES(1,?,?,'local',NULL,NULL,NULL)").run(store.id,store.bucket);
    // An unsuccessful first connection must not permanently bind an empty catalog.
    db.prepare("UPDATE config SET store=?,bucket=? WHERE measured IS NULL AND job IS NULL AND NOT EXISTS(SELECT 1 FROM files)").run(store.id,store.bucket);
    this.check(store);
  }
  settings(): Settings { return this.db.prepare('SELECT * FROM config WHERE id=1').get(); }
  check(store: ObjectStore) {
    if(this.settings().store !== store.id) throw new MediaError('Kho R2 hiện tại khác kho đã ghi nhận. Kiểm tra lại cấu hình.');
  }
  entry(group: MediaGroup,name: string): Entry | undefined {
    if(!this.exists) return;
    return this.db.prepare('SELECT * FROM files WHERE groupId=? AND name=?').get(group,name);
  }
  save(file: Entry) {
    this.db.prepare('INSERT OR REPLACE INTO files VALUES(@groupId,@name,@remote,@digest,@bytes,@active,@local)').run(file);
  }
  audit(actor:string,action:string,info:string) {
    this.db.prepare('INSERT INTO audit VALUES(?,?,?,?)').run(Date.now(),actor,action,info);
  }
  async lock<T>(name: string, action: (assertOwner:()=>void) => Promise<T>): Promise<T> {
    const owner = randomUUID(), db = this.db;
    const until = () => Date.now()+180000;
    const acquired = db.prepare('INSERT INTO locks VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,untilMs=excluded.untilMs WHERE locks.untilMs<?')
      .run(name,owner,until(),Date.now());
    if (!acquired.changes) throw new MediaError('Tác vụ đang chạy. Vui lòng chờ rồi tiếp tục.');
    const renew = db.prepare('UPDATE locks SET untilMs=? WHERE name=? AND owner=?');
    const assertOwner = () => {
      if (!renew.run(until(),name,owner).changes) throw new MediaError('Tác vụ hết hạn. Hãy kiểm tra lại.');
    };
    const timer = setInterval(()=>{try { assertOwner(); } catch { clearInterval(timer); }},30000);
    try { return await action(assertOwner); }
    finally { clearInterval(timer); db.prepare('DELETE FROM locks WHERE name=? AND owner=?').run(name,owner); }
  }
  async refresh(store: ObjectStore) {
    this.check(store);
    return this.lock('usage',async own=>{
      if(this.db.prepare('SELECT 1 FROM reservations WHERE untilMs>?').get(Date.now()))
        throw new MediaError('Đang tải tệp lên R2. Thử lại sau.');
      const used = await store.usage();
      own();
      this.db.prepare('UPDATE config SET used=?,measured=?').run(used,Date.now());
      return used;
    });
  }
  async reservedPut(store: ObjectStore, size: number, send:()=>Promise<boolean>) {
    this.check(store);
    if ((this.settings().measured || 0) < Date.now()-15*60000) await this.refresh(store);
    // Charge before PUT. Interrupted or duplicate writes overestimate until a new full listing.
    const owner = randomUUID();
    this.db.transaction(()=>{
      const db = this.db;
      if (db.prepare("SELECT 1 FROM locks WHERE name='usage' AND untilMs>?").get(Date.now()))
        throw new MediaError('Đang cập nhật dung lượng R2. Thử lại sau.');
      if (!db.prepare('UPDATE config SET used=used+? WHERE used+?<=?').run(size,size,mediaLimit).changes)
        throw new MediaError('Tạm dừng vì vượt ngưỡng 9,5 GB. Hãy cập nhật dung lượng kho.');
      db.prepare('INSERT INTO reservations VALUES(?,?)').run(owner,Date.now()+180000);
    }).immediate();
    try {
      const created=await send();
      if (!created) this.db.prepare('UPDATE config SET used=used-?').run(size);
      return created;
    } finally {
      this.db.prepare('DELETE FROM reservations WHERE owner=? OR untilMs<?').run(owner,Date.now());
    }
  }
  status(): MediaStatus {
    if(!this.exists) return {destination:'local', used:null, measured:null, bucket:null, managed:[],job:null};
    const {destination,used,measured,bucket,job:json} = this.settings();
    const managed = this.db.prepare('SELECT groupId AS "group",sum(active) active,count(*)-sum(active) staged,sum(bytes) bytes FROM files GROUP BY groupId').all();
    const job:MediaJob|null = json ? JSON.parse(json) : null;
    if(job) {
      const stats = this.db.prepare(`SELECT count(*) total,coalesce(sum(size),0) bytes,
        count(*) FILTER(WHERE state='done') done,coalesce(sum(size) FILTER(WHERE state='done'),0) doneBytes,
        count(*) FILTER(WHERE state='error') failed FROM queue`).get();
      Object.assign(job,stats);
      job.errors = this.db.prepare("SELECT groupId||'/'||name AS key,message FROM queue WHERE state='error' LIMIT 20").all();
    }
    return {destination,used,measured,bucket,managed,job};
  }
}
