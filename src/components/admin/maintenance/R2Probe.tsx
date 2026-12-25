import { useEffect, useRef, useState } from 'react';
import { formatBytes, type R2ProbeFile, type R2ProbeResult } from '../../../shared/maintenance';

function Sample({ file }: { file: R2ProbeFile }) {
  const [failed, setFailed] = useState(false);
  return <>
    <strong>{file.key}{file.url && ' · ' + formatBytes(file.bytes)}</strong>
    {file.error || failed
      ? <div className="maintenance-error" role="alert">{file.error || 'Trình duyệt không mở được tệp. Hãy kiểm tra lại để lấy liên kết mới.'}</div>
      : file.key === 'test/test.jpg'
        ? <img src={file.url} referrerPolicy="no-referrer" alt="Ảnh thử từ R2" onError={() => setFailed(true)} />
        : <audio controls preload="metadata" aria-label="Nghe thử MP3 từ R2" src={file.url} onError={() => setFailed(true)} />}
  </>;
}

interface Props {
  request: (endpoint: string, body: object, signal: AbortSignal) => Promise<R2ProbeResult>;
}
export default function R2Probe({ request }: Props) {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<R2ProbeResult | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function check() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setResult(null);
    try {
      const data: R2ProbeResult = await request('/r2/probe', {}, controller.signal);
      if (!data || !('files' in data) || !Array.isArray(data.files)) throw new Error('Máy chủ chưa hỗ trợ kiểm tra R2.');
      if (!controller.signal.aborted) setResult(data);
    } catch (error) {
      if (!controller.signal.aborted) setResult({ error: error instanceof Error ? error.message : 'Không kiểm tra được R2.' });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return <section id="maintenance-r2" className="maintenance-card" aria-label="Kiểm tra Cloudflare R2">
    <div className="maintenance-header">
      <div><h3>Cloudflare R2</h3><small>Chỉ kiểm tra ảnh và MP3 trong thư mục test. Thao tác này giữ nguyên nguồn đọc của bài học.</small></div>
      <button id="maintenance-r2-check" type="button" data-kind="secondary" disabled={pending} onClick={check}>
        {pending ? 'Đang kiểm tra…' : 'Kiểm tra R2'}
      </button>
    </div>
    {result && ('error' in result
      ? <div role="alert" className="maintenance-error">{result.error}</div>
      : <>
          <p role="status">Máy chủ đọc được {result.files.filter(f => f.url).length}/2 tệp mẫu.
            {result.files.some(f => f.url) && ' Liên kết xem thử có hiệu lực 5 phút.'}</p>
          <div className="r2-samples">{result.files.map(file => <div key={file.key}><Sample file={file} /></div>)}</div>
        </>)}
  </section>;
}
