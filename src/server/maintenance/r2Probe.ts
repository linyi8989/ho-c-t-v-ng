import { AwsClient } from 'aws4fetch';
import type { R2ProbeFile, R2ProbeResult } from '../../shared/maintenance';

const samples = ['test/test.jpg', 'test/test.mp3'] as const;
type ReadSample = (url: string, options: RequestInit) => Promise<Response>;

export function r2Config(env: NodeJS.ProcessEnv) {
  const missing = ['R2_ENDPOINT','R2_BUCKET_NAME','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY']
    .filter(name => !env[name]?.trim());
  if (missing.length) return { error: 'Thiếu biến trên máy chủ: ' + missing.join(', ') };

  const endpoint = env.R2_ENDPOINT!.trim().replace(/\/$/, '');
  const bucket = env.R2_BUCKET_NAME!.trim();
  if (!/^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/i.test(endpoint)) {
    return { error: 'Kiểm tra R2_ENDPOINT. Dùng địa chỉ S3 API của tài khoản, không kèm tên kho.' };
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return { error: 'R2_BUCKET_NAME không hợp lệ.' };

  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID!.trim(), secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
    service: 's3', region: 'auto',
  });

  return { endpoint, bucket, client };
}

export async function probeR2(env: NodeJS.ProcessEnv, read: ReadSample = fetch): Promise<R2ProbeResult> {
  const config = r2Config(env);
  if ('error' in config) return { error: config.error };
  const { endpoint, bucket, client } = config;
  async function check(key: R2ProbeFile['key']): Promise<R2ProbeFile> {
    const signal = AbortSignal.timeout(10000);
    try {
      // Only the host is signed, so the same GET can serve the browser's own seek ranges.
      const { url } = await client.sign(endpoint + '/' + bucket + '/' + key + '?X-Amz-Expires=300',
        { method: 'GET', aws: { signQuery: true } });
      const response = await read(url, { method: 'GET', headers: { Range: 'bytes=0-31' }, signal, redirect: 'error' });
      const bytes = Number(/^bytes 0-31\/(\d+)$/.exec(response.headers.get('content-range') || '')?.[1]);
      if (response.status !== 206 || !Number.isSafeInteger(bytes) || bytes < 32) {
        await response.body?.cancel();
        if (response.status === 404) return { key, error: 'Không tìm thấy kho hoặc tệp. Kiểm tra tên và đường dẫn.' };
        if ([400,401,403].includes(response.status)) return { key, error: 'R2 từ chối yêu cầu. Kiểm tra khóa, địa chỉ S3 và quyền đọc kho.' };
        return { key, error: 'Không đọc được phần đầu tệp (HTTP ' + response.status + ').' };
      }
      const data = new Uint8Array(await response.arrayBuffer());
      const matches = key === 'test/test.jpg'
        ? data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
        : (data[0] === 73 && data[1] === 68 && data[2] === 51) || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0);
      if (!matches || data.length !== 32) return { key, error: 'Nội dung không khớp định dạng tệp mẫu.' };
      return { key, bytes, url };
    } catch {
      // Network errors can contain signed URLs. Never return or log them.
      return { key, error: signal.aborted ? 'R2 chưa phản hồi sau 10 giây.' : 'Máy chủ chưa kết nối được với R2.' };
    }
  }
  return { files: await Promise.all(samples.map(check)) };
}
