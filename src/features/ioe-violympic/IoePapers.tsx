import React, { useEffect, useState } from 'react';
import { LEVEL_LABELS, playable, type Paper, type PaperForm, type PaperSaveResult, type Question } from '../../shared/competition/types';
import { adminRequest, bRequest } from './api';
import CompetitionResults from './Results';
import QuestionPreview from './QuestionPreview';

export const paperForm = (paper?: Paper, copy = false): PaperForm => ({
  ...(!copy && paper ? { id: paper.id, versionId: paper.versionId } : {}),
  title: (paper?.title || '') + (copy ? ' (bản sao)' : ''), description: paper?.description || '',
  durationMinutes: paper?.durationMinutes ?? 30, visibility: paper?.visibility || 'public',
  shuffleQuestions: paper?.shuffleQuestions ?? true, shuffleOptions: paper?.shuffleOptions ?? true,
  allowRetry: paper?.allowRetry ?? true, showExplanation: paper?.showExplanation ?? true, addToBank: !copy && paper?.contributeOnPublish === true,
});

export function savedMessage({ paper, added, skipped, conflicts }: PaperSaveResult) {
  return (paper.status === 'published' ? 'Đã đăng ' : 'Đã lưu nháp ') + paper.title + ' (' + paper.total + ' câu).' +
    (added || skipped ? ' Đã thêm ' + added + ' câu vào kho, bỏ qua ' + skipped + ' câu trùng.' : '') +
    (conflicts.length ? ' Có đáp án khác trong kho ở câu ' + conflicts.join(', ') + '. Hãy kiểm tra lại. Đáp án trong kho được giữ nguyên.' : '');
}

export function PaperSettings({ value, change, busy, count, onSave, onPick, onSample, onClose, onPreview }: {
  value: PaperForm; change: (v: PaperForm) => void; busy: boolean; count: number;
  onSave: (status: 'draft' | 'published') => void; onPick: () => void; onSample: (count: number) => void;
  onClose: () => void; onPreview: () => void;
}) {
  const [sample, setSample] = useState(50);
  const update = (patch: Partial<PaperForm>) => change({ ...value, ...patch });
  return <fieldset className="competition-card ioe-settings" disabled={busy}>
    <h2>{value.id ? 'Chỉnh sửa bộ đề IOE' : 'Soạn bộ đề IOE'} · {count}/200 câu · {count * 10} điểm</h2>
    <div className="competition-toolbar">
      <label>Tên bộ đề<input maxLength={300} value={value.title} onChange={e => update({ title: e.target.value })} placeholder="IOE lớp 3 – Đề 01" /></label>
      <label>Thời gian (phút)<input type="number" min={1} max={180} value={value.durationMinutes || ''} onChange={e => update({ durationMinutes: Number(e.target.value) })} /></label>
      <label>Phạm vi đăng<select value={value.visibility} onChange={e => update({ visibility: e.target.value as Paper['visibility'], addToBank: false })}>
        <option value="public">Công khai</option><option value="assignment">Chỉ qua link giao lớp</option>
      </select></label>
    </div>
    <label>Mô tả<input maxLength={2000} value={value.description} onChange={e => update({ description: e.target.value })} /></label>
    <div className="competition-toolbar ioe-flags">
      {([['shuffleQuestions','Trộn câu hỏi'],['shuffleOptions','Trộn phương án'],['allowRetry','Cho phép làm lại'],
        ['showExplanation','Hiện giải thích sau khi nộp'],['addToBank','Thêm vào ngân hàng chung khi đăng']] as const).map(([field, label]) =>
        <label key={field}><input type="checkbox" checked={value[field]} onChange={e => update({ [field]: e.target.checked })} />{label}</label>)}
    </div>
    {value.addToBank && <p className="competition-notice">Học sinh thi thử có thể gặp các câu này, kể cả khi đề chỉ giao cho lớp. Câu đã có trong kho sẽ được bỏ qua.</p>}
    <div className="competition-toolbar">
      <button type="button" onClick={onPick}>Chọn từ ngân hàng</button>
      <label>Số câu rút ngẫu nhiên<input type="number" min={1} max={200-count} value={sample || ''} onChange={e => setSample(Number(e.target.value))} /></label>
      <button type="button" disabled={!Number.isInteger(sample) || sample < 1 || count + sample > 200} onClick={() => onSample(sample)}>Rút câu từ kho</button>
    </div>
    <p>Hoặc nhập JSON, ZIP và thêm câu thủ công bên dưới. Lưu nháp không thêm câu vào ngân hàng. Nếu đề đã đăng, lưu nháp sẽ gỡ đăng.</p>
    <div className="competition-toolbar">
      <button type="button" disabled={!count} onClick={onPreview}>Xem thử bộ đề</button>
      <button type="button" disabled={!count} onClick={() => onSave('draft')}>Lưu nháp</button>
      <button type="button" className="competition-primary" disabled={!count} onClick={() => onSave('published')}>{value.id ? 'Đăng phiên bản mới' : 'Đăng bài'}</button>
      <button type="button" onClick={onClose}>Hủy soạn đề</button>
    </div>
  </fieldset>;
}

export function PaperPreview({ questions, onClose }: { questions: Question[]; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  return <QuestionPreview question={playable(questions[index])} number={index + 1} onClose={onClose} total={questions.length} changeIndex={setIndex} />;
}

interface ClassItem { id: string; name: string; status?: string; lifecycleStatus?: string; archivedAt?: string }
export default function IoePapers({ token, busy, work, onOpen }: {
  token: string; busy: boolean; work: (action: () => Promise<void>) => Promise<void>;
  onOpen: (paper?: Paper, questions?: Question[], copy?: boolean) => void;
}) {
  const [papers, setPapers] = useState<Paper[]>([]), [query, setQuery] = useState(''), [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [classes, setClasses] = useState<ClassItem[]>([]), [classId, setClassId] = useState(''), [assignId, setAssignId] = useState('');
  const [link, setLink] = useState(''), [results, setResults] = useState<Paper>(), [preview, setPreview] = useState<Question[]>();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    void adminRequest<Paper[]>(token, '/admin/ioe-papers', 'GET', undefined, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setPapers(rows); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, reload]);
  const read = (p: Paper) => adminRequest<{ paper: Paper; questions: Question[] }>(token, '/admin/ioe-papers/' + p.id);
  const share = async (p: Paper, access = '') => {
    const url = window.location.origin + '/ioe-violympic/paper/' + p.id + (access ? '?access=' + encodeURIComponent(access) : '');
    setLink(url);
    try { await navigator.clipboard.writeText(url); setMessage((access ? 'Đã giao lớp. ' : '') + 'Đã sao chép đường dẫn.'); }
    catch { setMessage((access ? 'Đã giao lớp. ' : '') + 'Chọn đường dẫn bên dưới để sao chép.'); }
  };
  const toggle = async (p: Paper) => {
    const status = p.status === 'published' ? 'draft' : 'published';
    const action = status === 'draft' ? 'Gỡ đăng ' : p.contributeOnPublish ? 'Đăng và thêm câu hỏi vào ngân hàng chung từ đề ' : 'Đăng ';
    if (!window.confirm(action + p.title + '?')) return;
    const data = await read(p);
    const result = await adminRequest<PaperSaveResult>(token, '/admin/ioe-papers', 'POST', { ...paperForm(p), subject: p.subject, grade: p.grade, level: p.level,
      status, questions: data.questions, requestId: crypto.randomUUID() });
    setAssignId(''); setLink(''); setMessage(status === 'draft' ? 'Đã chuyển đề về bản nháp.' : savedMessage(result)); setReload(n => n + 1);
  };
  if (results) return <><button type="button" onClick={() => setResults(undefined)}>Quay lại bộ đề</button><CompetitionResults token={token} paper={results} /></>;
  const visible = papers.filter(p => p.title.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  return <section>
    <h2>Bộ đề IOE</h2>
    <div className="competition-toolbar">
      <button type="button" className="competition-primary" disabled={busy} onClick={() => onOpen()}>Tạo bộ đề mới</button>
      <label>Tìm tên đề<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <button type="button" disabled={busy || loading} onClick={() => setReload(n => n + 1)}>Cập nhật</button>
    </div>
    {error && <p role="alert" className="competition-error">{error}</p>}
    {message && <p role="status" className="competition-notice">{message}</p>}
    {link && <input style={{ width: '100%' }} aria-label="Đường dẫn đề" value={link} readOnly onFocus={e => e.target.select()} />}
    {loading ? <p>Đang tải bộ đề…</p> : !visible.length && !error && <p>Chưa có bộ đề phù hợp.</p>}
    {visible.map(p => <fieldset className="competition-card" disabled={busy || loading} key={p.id}>
      <h3>{p.title}</h3>
      <p>Lớp {p.grade} · {LEVEL_LABELS[p.level]} · {p.total} câu · {p.durationMinutes} phút · {p.status === 'draft' ? 'Bản nháp' : 'Đã đăng'} · {p.visibility === 'public' ? 'Công khai' : 'Giao lớp'}{p.contributeOnPublish && ' · Thêm vào kho chung khi đăng'}</p>
      <div className="competition-toolbar">
        <button type="button" onClick={() => void work(async () => setPreview((await read(p)).questions))}>Xem thử</button>
        {[false, true].map(copy => <button key={String(copy)} type="button" onClick={() => void work(async () => {
          const data = await read(p); onOpen(data.paper, data.questions, copy);
        })}>{copy ? 'Nhân bản' : 'Chỉnh sửa'}</button>)}
        <button type="button" onClick={() => void work(() => toggle(p))}>{p.status === 'draft' ? 'Đăng bài' : 'Gỡ đăng'}</button>
        {p.status === 'published' && <>
          {p.visibility === 'public' && <button type="button" onClick={() => void work(() => share(p))}>Sao chép link</button>}
          <button type="button" onClick={() => void work(async () => {
            const rows = await bRequest<ClassItem[]>(token, '/api/classes');
            setClasses(rows.filter(c => !c.archivedAt && c.status !== 'archived' && c.lifecycleStatus !== 'archived'));
            setClassId(''); setAssignId(p.id); setMessage(''); setLink('');
          })}>Giao lớp</button>
        </>}
        <button type="button" onClick={() => setResults(p)}>Kết quả đề</button>
        <button type="button" className="competition-danger" onClick={() => void work(async () => {
          if (!window.confirm('Lưu trữ đề “' + p.title + '”? Học sinh sẽ không thể mở lượt mới.')) return;
          await adminRequest(token, '/admin/papers/' + p.id, 'DELETE'); setMessage('Đã lưu trữ bộ đề.'); setLink(''); setReload(n => n + 1);
        })}>Lưu trữ</button>
      </div>
      {assignId === p.id && <div className="competition-toolbar">
        <label>Lớp nhận bài<select value={classId} onChange={e => setClassId(e.target.value)}><option value="">{classes.length ? 'Chọn lớp' : 'Chưa có lớp đang hoạt động'}</option>
          {classes.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
        <button type="button" className="competition-primary" disabled={!classId} onClick={() => void work(async () => {
          const result = await bRequest<{ shareToken: string }>(token, '/api/assignments', 'POST', { classId, resourceType: 'competition', resourceId: p.id, title: p.title });
          await share(p, result.shareToken); setAssignId('');
        })}>Giao và lấy link</button>
        <button type="button" onClick={() => setAssignId('')}>Đóng</button>
      </div>}
    </fieldset>)}
    {preview && <PaperPreview questions={preview} onClose={() => setPreview(undefined)} />}
  </section>;
}

