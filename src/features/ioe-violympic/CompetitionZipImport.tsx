import { useEffect, useRef, useState } from 'react';
import { buildZipImportPrompt } from '../../shared/competition/import';
import type { Scope } from '../../shared/competition/types';
import { listeningApi } from '../listening/api';
import type { ListeningAsset } from '../listening/types';
import FileDropPasteInput from '../listening/shared/FileDropPasteInput';
import { materializeCompetitionZip, readCompetitionZip, type CompetitionZip } from './zipImport';
import type { Media } from '../../shared/competition/types';

export const ZIP_SAMPLE = { questions: [{ title: 'Câu minh họa — thay bằng nội dung đề của bạn', sourceNumber: '1', prompt: 'Quan sát các hình và chọn đáp án đúng.', imageFiles: ['images/cau001_01.png', 'images/cau001_02.png'], options: [{ text: '', imageFiles: ['images/cau001_A.png'] }, { text: '', imageFiles: ['images/cau001_B.png'] }], answer: 'A', explanation: 'Thay bằng lời giải và đáp án đúng theo đề nguồn.', teacherNote: '' }] };
const SAMPLE_TEXT = JSON.stringify(ZIP_SAMPLE, null, 2);
const TREE = 'de-violympic.zip\n├── questions.json\n└── images/\n    ├── cau001_01.png\n    ├── cau001_02.png\n    ├── cau001_A.png\n    └── cau001_B.png';

export default function CompetitionZipImport({ token, scope, disabled, onRows, onAsset, onBusyChange }: {
  token: string; scope: Scope; disabled: boolean; onRows: (rows: Record<string, unknown>[]) => void;
  onAsset: (asset: ListeningAsset) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [bundle, setBundle] = useState<CompetitionZip | null>(null), [name, setName] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [visible, setVisible] = useState(20);
  const [progress, setProgress] = useState({ done: 0, total: 0 }), [urls, setUrls] = useState<Map<string, string>>(new Map());
  const uploaded = useRef(new Map<string, Media>()), alive = useRef(true), lock = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const next = new Map<string, string>();
    bundle?.images.forEach((image, path) => next.set(path, URL.createObjectURL(new Blob([new Uint8Array(image.bytes)], { type: image.mime }))));
    setUrls(next);
    return () => { next.forEach(url => URL.revokeObjectURL(url)); };
  }, [bundle]);
  const work = async (operation: () => Promise<void>) => {
    if (lock.current || disabled) return;
    lock.current = true; setBusy(true); setError(''); setNotice(''); onBusyChange(true);
    try { await operation(); } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Không nhập được ZIP.'); }
    finally { lock.current = false; if (alive.current) setBusy(false); onBusyChange(false); }
  };
  const clear = () => { setBundle(null); setName(''); uploaded.current.clear(); setProgress({ done: 0, total: 0 }); setError(''); setVisible(20); };
  const apply = () => work(async () => {
    if (!bundle) return;
    const rows = await materializeCompetitionZip(bundle, async image => {
      const file = new File([new Uint8Array(image.bytes)], image.path.split('/').pop()!, { type: image.mime });
      const asset = await listeningApi.uploadAsset(token, file, 'image');
      if (!alive.current) throw new Error('Trang soạn đã đóng. Mở lại gói ZIP để tiếp tục.');
      onAsset(asset); return { kind: 'image', assetId: asset.id, url: asset.url };
    }, uploaded.current, (done, total) => { if (alive.current) setProgress({ done, total }); });
    if (!alive.current) return;
    onRows(rows); clear(); setNotice(`Đã ghép ${rows.length} câu vào bảng soạn. Kiểm tra nội dung và đáp án rồi bấm Lưu vào bank.`);
  });
  const download = () => {
    const url = URL.createObjectURL(new Blob([SAMPLE_TEXT], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'questions.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section id="competition-zip-import" className="competition-card" aria-labelledby="competition-zip-title">
    <h2 id="competition-zip-title">Hoặc nhập ZIP kèm ảnh</h2>
    <p>Chọn một gói gồm JSON và ảnh. Xem trước vị trí ghép rồi đưa vào bảng soạn; các câu đang soạn được giữ nguyên.</p>
    <FileDropPasteInput accept=".zip,application/zip,application/x-zip-compressed" uploadLabel="Chọn ZIP" disabled={busy || disabled} onFiles={files => work(async () => {
      const file = files[0]; if (!file) return;
      if (file.size > 50 * 1024 * 1024) throw new Error('ZIP vượt quá 50 MB. Hãy chia thành các gói nhỏ hơn.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Yield once so the loading state is painted before bounded ZIP inflation.
      await new Promise(resolve => setTimeout(resolve, 0));
      const result = readCompetitionZip(bytes);
      if (!alive.current) return;
      uploaded.current.clear(); setBundle(result); setName(file.name); setVisible(20); setProgress({ done: 0, total: result.images.size });
    })} />
    {error && <p role="alert" className="competition-error">{error}{bundle && ' Gói đang xem trước vẫn được giữ; có thể thử lại hoặc chọn gói khác.'}</p>}
    {notice && <p role="status" className="competition-notice">{notice}</p>}
    {busy && <p role="status">{progress.total ? `Đang tải ảnh ${progress.done}/${progress.total}…` : 'Đang kiểm tra gói ZIP…'}</p>}
    {bundle && <div data-competition-zip-preview>
      <h3>Xem trước: {name}</h3><p>{bundle.rows.length} câu · {bundle.images.size} tệp ảnh · {bundle.matches.length} vị trí ghép</p>
      {bundle.unusedImages > 0 && <p>{bundle.unusedImages} ảnh không được JSON sử dụng sẽ được bỏ qua, không tải lên.</p>}
      {!bundle.matches.length && <p>Gói chỉ có nội dung JSON hoặc ảnh đã tải lên trước đó. Có thể ghép như cách nhập cũ.</p>}
      <ol className="competition-zip-matches">{bundle.matches.slice(0, visible).map((match, index) => <li key={`${match.row}-${match.location}-${match.path}`} data-zip-match>
        <div><strong>Câu {match.row}{match.sourceNumber && ` · Số nguồn ${match.sourceNumber}`}</strong><p>{match.location} · Ảnh {bundle.matches.slice(0,index+1).filter(item => item.row === match.row && item.location === match.location).length}</p><p className="competition-zip-prompt">{match.prompt}</p><code>{match.path}</code></div>
        <img src={urls.get(match.path)} alt={`${match.location}, câu ${match.row}: ${match.path}`} />
      </li>)}</ol>
      {visible < bundle.matches.length && <button type="button" disabled={busy || disabled} onClick={() => setVisible(n => n + 20)}>Hiện thêm 20 vị trí</button>}
      <div className="competition-toolbar"><button type="button" className="competition-primary" data-zip-apply disabled={busy || disabled} onClick={() => void apply()}>Tải ảnh và ghép vào bảng soạn</button><button type="button" data-zip-clear disabled={busy || disabled} onClick={clear}>Bỏ gói ZIP</button></div>
      <p>Chưa lưu câu vào ngân hàng. Nếu tải ảnh lỗi, gói vẫn được giữ để thử lại; ảnh tải thành công sẽ được dùng lại.</p>
      <p>Gói ZIP đang xem trước chỉ giữ trong lần mở trang này. Ghép vào bảng soạn trước khi tải lại trang để nội dung và ảnh đã tải được lưu nháp như cũ.</p>
    </div>}
    <details><summary>Hướng dẫn đặt tên và đóng gói ZIP</summary>
      <ol><li>Chọn đúng môn/lớp/cấp ở phần soạn. Lưu nội dung vào <code>questions.json</code>, mã hóa UTF-8.</li><li>Đặt ảnh vào thư mục <code>images</code>. Dùng tên dễ đối chiếu: <code>cau001_01.png</code>, <code>cau001_A.png</code>. Nếu ghép nhiều đề, thêm tiền tố như <code>de01_cau001_01.png</code>.</li><li>Trong JSON, khai báo <code>imageFiles</code> ở từng câu/phương án, đúng đường dẫn và chữ hoa/thường. Thứ tự trong mảng là thứ tự hiển thị.</li><li>Chọn <code>questions.json</code> và thư mục <code>images</code> rồi nén cùng một ZIP. Có thể nhận thêm một thư mục bao ngoài.</li><li>Nhập ZIP, kiểm tra ảnh ghép, đưa vào bảng soạn rồi sửa/lưu như trước.</li></ol>
      <pre>{TREE}</pre><pre>{SAMPLE_TEXT}</pre>
      <p>PNG/JPG/WebP/GIF, tối đa 10 MB mỗi ảnh; tối đa 4 ảnh/audio tại mỗi câu hoặc phương án. ZIP tối đa 50 MB, giải nén tối đa 150 MB; JSON tối đa 500 câu/1,5 MB. Không đặt đường dẫn máy tính, URL hoặc base64 trong imageFiles.</p>
      <p>JSON cũ không có imageFiles, hoặc imageFiles:[], vẫn nhập như trước. imageFile cho một ảnh cũng được nhận. Không có đủ tệp ảnh thì báo thiếu, không tự bỏ ảnh. Các trường answer/answerSpec, explanation và teacherNote giữ nguyên.</p>
      <div className="competition-toolbar"><button type="button" disabled={busy || disabled} onClick={download}>Tải JSON mẫu cho ZIP</button><button type="button" disabled={busy || disabled} onClick={async () => { try { await navigator.clipboard.writeText(buildZipImportPrompt(scope)); setNotice('Đã sao chép hướng dẫn cho AI khi chuẩn bị ZIP.'); } catch { setNotice('Không sao chép tự động được. Dùng cấu trúc JSON mẫu và hướng dẫn ngay bên trên.'); } }}>Sao chép hướng dẫn cho AI (ZIP)</button></div>
    </details>
  </section>;
}
