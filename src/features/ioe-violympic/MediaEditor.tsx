import React, { useState } from 'react';
import type { Media } from '../../shared/competition/types';
import type { ListeningAsset } from '../listening/types';
import FileDropPasteInput from '../listening/shared/FileDropPasteInput';
import AudioPreviewButton from '../listening/admin/AudioPreviewButton';
import { listeningApi } from '../listening/api';
import { MediaView } from './QuestionView';

export default function MediaEditor({ token, value, onChange, onAsset, onBusyChange }: {
  token: string; value: Media[]; onChange: (items: Media[]) => void; assets: ListeningAsset[]; onAsset: (asset: ListeningAsset) => void; onBusyChange?: (pending: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const upload = async (files: File[], kind: Media['kind'], replaceIndex?: number) => {
    if (!files[0]) return;
    if (replaceIndex === undefined && !value.some(item => item.kind === kind && kind === 'audio') && value.length >= 4) throw new Error('Mỗi vị trí có tối đa 4 ảnh/audio. Hãy gỡ một tệp trước khi thêm.');
    setBusy(true); onBusyChange?.(true);
    try {
      const asset = await listeningApi.uploadAsset(token, files[0], kind);
      onAsset(asset);
      const media = { kind, assetId: asset.id, url: asset.url };
      if (replaceIndex !== undefined) onChange(value.map((item, index) => index === replaceIndex ? media : item));
      else if (kind === 'audio') onChange([...value.filter(item => item.kind !== 'audio'), media]);
      else if (!value.some(item => item.kind === 'image' && item.url === asset.url)) onChange([...value, media]);
    } finally { setBusy(false); onBusyChange?.(false); }
  };
  return <div className="competition-media-editor">
    <div className="competition-toolbar" aria-label="Ảnh và audio của câu hỏi">
      <FileDropPasteInput compact pasteImages uploadLabel={value.some(item => item.kind === 'image') ? 'Thêm ảnh' : 'Tải ảnh'} disabled={busy || value.length >= 4}
        accept="image/jpeg,image/png,image/webp,image/gif" onFiles={files => upload(files, 'image')} />
      <FileDropPasteInput compact uploadLabel="Tải audio" disabled={busy || value.length >= 4 && !value.some(item => item.kind === 'audio')}
        accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4" onFiles={files => upload(files, 'audio')} />
      <AudioPreviewButton compact src={value.find(item => item.kind === 'audio')?.url} />
    </div>
    <MediaView items={value} />
    {value.map((item, i) => <div key={i} className="competition-toolbar">
      {item.kind === 'image' && <FileDropPasteInput compact accept="image/jpeg,image/png,image/webp,image/gif" uploadLabel={`Thay ảnh ${value.slice(0,i+1).filter(entry => entry.kind === 'image').length}`} disabled={busy} onFiles={files => upload(files, 'image', i)} />}
      <button type="button" disabled={busy} aria-label={`Gỡ ${item.kind === 'image' ? 'ảnh' : 'audio'} ở vị trí ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>Gỡ {item.kind === 'image' ? 'ảnh' : 'audio'}{item.kind === 'image' && value.filter(entry => entry.kind === 'image').length > 1 ? ` ${value.slice(0,i+1).filter(entry => entry.kind === 'image').length}` : ''}</button>
    </div>)}
    {busy && <p role="status">Đang tải media...</p>}
  </div>;
}
