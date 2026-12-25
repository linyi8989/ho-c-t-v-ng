import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { r2Config } from '../maintenance/r2Probe';
import type { MediaGroup } from '../../shared/r2Media';

export class MediaError extends Error {
  constructor(message: string, readonly status = 409, readonly transient = false) { super(message); }
}
const temporaryStatus = (status:number) => status===408 || status===429 || status>=500;
export const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const types: Record<string,string> = {
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4',
};
export function mediaType(group: MediaGroup, name: string) {
  const ext = /^[a-f0-9]{64}\.([a-z0-9]{3,4})$/.exec(name)?.[1];
  if (!ext || !Object.hasOwn(types, ext) || (group === 'audio' && ext !== 'mp3')
    || (group === 'vocab-images' && !types[ext].startsWith('image/'))) return null;
  return types[ext];
}
export interface ObjectStore {
  id: string;
  bucket: string;
  usage(): Promise<number>;
  read(key: string, range?: string, head?: boolean): Promise<Response>;
  put(key: string, data: Buffer, mime: string): Promise<boolean>;
  link(key: string): Promise<string>;
}

export function r2Objects(env: NodeJS.ProcessEnv, send: typeof fetch = fetch): ObjectStore {
  const config = r2Config(env);
  if ('error' in config) throw new MediaError(config.error, 503);
  const { endpoint, bucket, client } = config;
  const base = endpoint + '/' + bucket;
  async function request(suffix: string, init: RequestInit) {
    try {
      const signed = await client.sign(base + suffix, init);
      return await send(signed, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    } catch { throw new MediaError('Không kết nối được với R2. Kiểm tra mạng rồi thử lại.', 503, true); }
  }
  async function reject(response: Response): Promise<never> {
    await response.body?.cancel();
    throw new MediaError('R2 trả về HTTP ' + response.status + '. Kiểm tra kho, quyền và tên tệp.', 502, temporaryStatus(response.status));
  }
  return {
    id: hash(base), bucket,
    async usage() {
      // Include untracked objects and old versions. Never assume an incomplete listing means zero.
      const parser = new XMLParser({parseTagValue:false, processEntities:false, isArray: tag => tag === 'Contents'});
      let bytes = 0, token = '';
      const seen = new Set<string>();
      do {
        const params = new URLSearchParams({'list-type':'2','max-keys':'1000','encoding-type':'url'});
        if (token) params.set('continuation-token',token);
        const res = await request('?' + params, {method:'GET'});
        if (!res.ok) return reject(res);
        const xml = await res.text();
        const page = parser.parse(xml)?.ListBucketResult;
        const entries = page?.Contents ?? [];
        if (!['true','false'].includes(page?.IsTruncated) || !Array.isArray(entries)
          || Number(page.KeyCount) !== entries.length || !xml.trimEnd().endsWith('</ListBucketResult>')) {
          throw new MediaError('Không đọc đủ danh sách tệp R2.');
        }
        for (const file of entries) {
          if (!/^\d+$/.test(file.Size)) throw new MediaError('Dung lượng R2 không hợp lệ.');
          bytes += Number(file.Size);
        }
        if (page.IsTruncated === 'false') break;
        token = page.NextContinuationToken;
        if (!token || seen.has(token)) throw new MediaError('Danh sách R2 thiếu trang tiếp theo.');
        seen.add(token);
      } while (token);
      return bytes;
    },
    async read(key, range, head) {
      return request('/' + key, {method:head ? 'HEAD' : 'GET', headers:range ? {Range:range} : {}});
    },
    async put(key, data, mime) {
      const res = await request('/' + key, {method:'PUT', headers:{
        'Content-Type':mime,'If-None-Match':'*','x-amz-content-sha256':hash(data),
        'Content-MD5':createHash('md5').update(data).digest('base64'),
      }, body:new Uint8Array(data)});
      if (!res.ok && res.status !== 412) return reject(res);
      await res.body?.cancel();
      return res.ok;
    },
    async link(key) {
      return (await client.sign(base + '/' + key + '?X-Amz-Expires=3600', {method:'GET',aws:{signQuery:true}})).url;
    },
  };
}

export interface ObjectInfo { remote: string; digest: string; bytes: number }
// Our uploads use single-part PUT. A 412 only proves that the key exists.
// Never activate an existing object on length alone or accept a multipart ETag.
export async function checkObjectHeaders(store:ObjectStore,key:string,data:Buffer) {
  const res=await store.read(key,undefined,true);
  await res.body?.cancel();
  if(temporaryStatus(res.status)) throw new MediaError('R2 tạm thời chưa trả được thông tin tệp.',502,true);
  const etag=res.headers.get('etag')?.replace(/^"([a-fA-F0-9]{32})"$/, '$1').toLowerCase();
  if(res.status!==200 || Number(res.headers.get('content-length'))!==data.length ||
      etag!==createHash('md5').update(data).digest('hex')) {
    throw new MediaError('Không xác nhận được tệp trên R2. Kiểm tra quyền đọc, dung lượng và mã ETag của tệp.');
  }
}

export async function* chunksOf(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    while(true) {
      const part = await reader.read();
      if(part.done) return;
      yield part.value;
    }
  } finally { await reader.cancel(); }
}
export async function verifiedRead(store: ObjectStore, file: ObjectInfo, collect = false): Promise<Buffer> {
  const res = await store.read(file.remote);
  if (res.status !== 200 || !res.body || Number(res.headers.get('content-length')) !== file.bytes) {
    await res.body?.cancel();
    throw new MediaError('Không đọc đủ tệp trên R2. HTTP ' + res.status);
  }
  const digest = createHash('sha256'), chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunksOf(res.body)) {
    size += chunk.byteLength;
    if (size > file.bytes) throw new MediaError('Tệp trên R2 lớn hơn bản gốc.');
    digest.update(chunk);
    if (collect) chunks.push(Buffer.from(chunk));
  }
  if (size !== file.bytes || digest.digest('hex') !== file.digest) throw new MediaError('Dung lượng hoặc SHA-256 trên R2 không khớp.');
  return Buffer.concat(chunks);
}
