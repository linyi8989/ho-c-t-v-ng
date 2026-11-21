import { useEffect, useRef, useState } from 'react';
import type { GrammarQuestionImage as ImageReference } from '../../../types';
import { listeningApi } from '../../../features/listening/api';
import type { ListeningAsset } from '../../../features/listening/types';
import FileDropPasteInput from '../../../features/listening/shared/FileDropPasteInput';
import GrammarQuestionImage from '../../grammar/GrammarQuestionImage';

interface Props {
  token: string;
  questionId: string;
  image?: ImageReference;
  onChange: (image?: ImageReference) => void;
  onBusyChange?: (questionId: string, busy: boolean) => void;
}

export default function GrammarQuestionImageEditor({ token, questionId, image, onChange, onBusyChange }: Props) {
  const [open, setOpen] = useState(false), [assets, setAssets] = useState<ListeningAsset[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; onBusyChange?.(questionId, false); }; }, [questionId, onBusyChange]);
  const choose = (asset: ListeningAsset) => onChange({ assetId: asset.id, url: asset.url, ...(image?.alt ? { alt: image.alt } : {}) });
  const showLibrary = async () => {
    setOpen(true); setError('');
    try { const result = await listeningApi.listAssets(token); if (alive.current) setAssets(result.filter(asset => asset.kind === 'image' && asset.status === 'active')); }
    catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Không tải được thư viện ảnh.'); }
  };
  return <section className="grammar-image-editor space-y-3" aria-label="Ảnh câu hỏi" data-grammar-image-editor={questionId}>
    <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-slate-900">Ảnh câu hỏi (tùy chọn)</strong><div className="flex flex-wrap gap-2">
      <button type="button" className="grammar-image-action" disabled={busy || !token} onClick={() => void showLibrary()}>{image ? 'Thay ảnh' : 'Thêm ảnh'}</button>
      {image && <button type="button" className="grammar-image-action" disabled={busy} onClick={() => onChange(undefined)}>Gỡ ảnh</button>}
    </div></div>
    <GrammarQuestionImage image={image} />
    {open && <>
      <label className="block text-xs font-bold text-slate-700">Chọn từ thư viện ảnh<select aria-label="Chọn ảnh câu hỏi từ thư viện" className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-900" value={assets.some(asset => asset.id === image?.assetId) ? image!.assetId : ''} disabled={busy} onChange={event => { const asset = assets.find(item => item.id === event.target.value); if (asset) choose(asset); }}><option value="">Chọn ảnh…</option>{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>
      <FileDropPasteInput accept="image/jpeg,image/png,image/webp,image/gif" pasteImages disabled={busy} uploadLabel="Tải ảnh" onFiles={async files => {
        if (!files[0]) return;
        setBusy(true); setError(''); onBusyChange?.(questionId, true);
        try {
          const asset = await listeningApi.uploadAsset(token, files[0], 'image');
          if (alive.current) { setAssets(previous => [...previous.filter(item => item.id !== asset.id), asset]); choose(asset); }
        } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : 'Không tải được ảnh.'); }
        finally { if (alive.current) setBusy(false); onBusyChange?.(questionId, false); }
      }} />
    </>}
    {image && <label className="block text-xs font-bold text-slate-700">Mô tả ảnh (tùy chọn)<input value={image.alt || ''} disabled={busy} maxLength={300} onChange={event => onChange({ ...image, alt: event.target.value })} className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-900" /></label>}
    {busy && <p role="status" className="text-sm font-semibold text-slate-700">Đang tải ảnh…</p>}
    {error && <p role="alert" className="text-sm font-semibold text-rose-800">{error}</p>}
  </section>;
}
