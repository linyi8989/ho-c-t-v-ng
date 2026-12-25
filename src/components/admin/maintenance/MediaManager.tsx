import { useEffect, useRef, useState } from 'react';
import { mediaActions, mediaGroups, mediaLimit, nextStepDelay, releasePhrase, transferRate, type MediaAction, type MediaGroup, type MediaJob, type MediaStatus } from '../../../shared/r2Media';
import { formatBytes } from '../../../shared/maintenance';

type Props = {token:string;request:(endpoint:string,body?:unknown,signal?:AbortSignal)=>Promise<MediaStatus>};
const groupNames = Object.keys(mediaGroups) as MediaGroup[];
const actions = Object.keys(mediaActions) as MediaAction[];
function canResume(job:MediaJob):job is MediaJob & {action:MediaAction} {
  return Object.hasOwn(mediaActions,job.action);
}
const gb = (value:number) => (value/1e9).toLocaleString('vi-VN',{maximumFractionDigits:3})+' GB';
const speed = (value:number) => value<0.01 ? '< 0,01' : value.toLocaleString('vi-VN',{maximumFractionDigits:2});
function duration(seconds:number) {
  if(seconds<60) return seconds+' giây';
  const minutes=Math.ceil(seconds/60);
  if(minutes<60) return minutes+' phút';
  return Math.floor(minutes/60)+' giờ '+(minutes%60)+' phút';
}
const detail:Record<MediaAction,string> = {
  direct:'Dùng R2 ngay khi tải lên thành công. Tận dụng bản chờ đã khớp và giữ bản gốc trên hosting.',
  restore:'Đưa từng tệp về hosting và chuyển nguồn đọc sau khi xác minh. Vẫn giữ bản R2. Kiểm tra dung lượng trống trên cPanel trước.',
  release:'Chỉ gỡ tệp trên hosting nếu website đã đọc từ R2 và hai bản còn khớp. Cần thử bài học và sao lưu độc lập trước.',
};

export default function MediaManager({request,token}:Props) {
  const [status,setStatus] = useState<MediaStatus|null>(null);
  const [groups,setGroups] = useState<MediaGroup[]>(['audio']);
  const [action,setAction] = useState<MediaAction>('direct');
  const [busy,setBusy] = useState('');
  const [rate,setRate] = useState<ReturnType<typeof transferRate>>(null);
  const [waiting,setWaiting] = useState(false);
  const [error,setError] = useState('');
  const [phrase,setPhrase] = useState('');
  const [backup,setBackup] = useState(false);
  const [replace,setReplace] = useState(false);
  const [policy,setPolicy] = useState(false);
  const stop = useRef(false);
  const controller = useRef<AbortController|null>(null);
  const saved = status?.job;
  const job = saved && canResume(saved) ? saved : null;
  const remaining = saved && saved.total>saved.done;
  const destructive = job?.action==='release';
  const running = busy==='step' || busy==='pausing';

  function resetConfirm() { setPhrase(''); setBackup(false); setReplace(false); }
  async function download() {
    setBusy('backup'); setError('');
    try {
      const response = await fetch('/api/admin/maintenance/r2/catalog',{headers:{Authorization:'Bearer '+token}});
      if (!response.ok || !response.headers.get('content-type')?.includes('application/octet-stream')) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href=url;
      link.download='media-r2-'+Date.now()+'.sqlite';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch { setError('Chưa tải được danh mục. Vui lòng thử lại.'); }
    finally { setBusy(''); }
  }
  async function run(command:'status'|'usage'|'destination'|'preview'|'step') {
    if(controller.current) return;
    const current = new AbortController();
    controller.current=current;
    stop.current=false;
    setBusy(command); setError('');
    const started=performance.now();
    if(command==='step'||command==='preview'||command==='status') setRate(null);
    try {
      let retry = Boolean(job?.failed);
      let hostRetries=0;
      do {
        const body = command==='status' ? undefined : command==='preview'
          ? {action,groups,replaceId:replace ? saved?.id : undefined}
          : command==='destination' ? {destination:status?.destination==='r2'?'local':'r2'}
          : command==='step' ? {id:job?.id,backup,confirmation:phrase,retry,slow:hostRetries>0} : {};
        let next:MediaStatus;
        try {
          next=await request('/r2/'+command,body,current.signal);
        } catch(e) {
          const temporary=e instanceof TypeError || (e instanceof Error && 'status' in e &&
            [408,429,502,503,504,508].includes(Number(e.status)));
          if(command!=='step' || job?.action!=='direct' || !temporary || hostRetries>=2 || current.signal.aborted || stop.current) throw e;
          setWaiting(true);
          await new Promise(resolve=>setTimeout(resolve,++hostRetries===1?1000:3000));
          continue;
        }
        hostRetries=0;
        setWaiting(false);
        if(current.signal.aborted) return;
        if(!next || !Array.isArray(next.managed)) throw new Error('Máy chủ chưa hỗ trợ quản lý media R2.');
        if(command==='status' && next.job && !canResume(next.job))
          setGroups(next.job.groups);
        if(command==='step' && job?.action==='direct' && next.job)
          setRate(transferRate(job,next.job,performance.now()-started));
        setStatus(next);
        setPolicy(false);
        retry=false;
        if(command!=='step' || !next.job || next.job.done===next.job.total || next.job.failed || stop.current) break;
        const delay=nextStepDelay(next.job);
        await new Promise(resolve=>setTimeout(resolve,delay));
      } while (!current.signal.aborted && !stop.current);
    } catch(e) {
      if(!current.signal.aborted) setError(e instanceof Error ? e.message : 'Không cập nhật được tiến độ.');
    } finally {
      if(controller.current===current) { controller.current=null; setBusy(''); setWaiting(false); resetConfirm(); }
    }
  }
  useEffect(()=>{
    void run('status');
    return ()=>{stop.current=true;controller.current?.abort();controller.current=null;};
  },[request]);

  const usage = status?.used;
  const destination = status?.destination==='r2' ? 'R2' : 'Hosting';
  const warning = usage >= mediaLimit ? 'Đã chặn ghi mới vượt 9,5 GB.' : usage >= 9e9 ? 'Kho gần đầy. Kiểm tra hạn mức trước khi sao chép.' : usage >= 8e9 ? 'Kho đã dùng từ 8 GB.' : '';
  return <section id="media-manager" className="maintenance-card" aria-label="Quản lý media R2">
    <div className="maintenance-header">
      <h3>Lưu trữ ảnh và audio</h3>
      <div className="maintenance-actions">
        {status?.bucket && <button type="button" disabled={!!busy} onClick={download}>Tải bản sao danh mục</button>}
        <button type="button" disabled={!!busy} onClick={()=>void run('usage')}>{busy==='usage'?'Đang đo…':'Cập nhật dung lượng R2'}</button>
      </div>
    </div>
    {error && <div role="alert" className="maintenance-error">{error} <button disabled={!!busy} onClick={()=>void run('status')}>Tải lại trạng thái</button></div>}
    {!status && !error && <p role="status">Đang tải thông tin lưu trữ…</p>}
    {status && <>
      <div className="media-metrics">
        <div><small>Kho R2{status.bucket && ' · '+status.bucket}</small>
          <strong>{usage==null?'Chưa đo':gb(usage)+' / 9,5 GB'}</strong>
          {usage!=null && <progress aria-label="Dung lượng R2" max={mediaLimit} value={usage}/>}
          <small>{status.measured && new Date(status.measured).toLocaleString('vi-VN')+' · '}Ngưỡng của ứng dụng, chỉ tính kho này.</small>
          {warning && <div role="alert" data-level={usage>=9e9?'high':'warning'} className="maintenance-error">{warning}</div>}
        </div>
        <div><small>Nơi lưu tệp mới</small><strong>{destination}</strong>
          <button type="button" disabled={!!busy} onClick={()=>setPolicy(!policy)}>{policy?'Hủy':'Đổi nơi lưu'}</button>
          {policy && <div><small>Chỉ áp dụng cho tệp mới. Khi R2 đầy hoặc lỗi, ứng dụng sẽ báo lỗi để tránh ghi tràn hosting.</small>
            <button type="button" disabled={!!busy} data-kind="primary" onClick={()=>void run('destination')}>Lưu tệp mới vào {destination==='R2'?'hosting':'R2'}</button></div>}
        </div>
      </div>
      <fieldset disabled={!!busy}><legend>Chọn nhóm tệp</legend>
        {groupNames.map(g=>{
          const row = status.managed.find(r=>r.group===g);
          return <label key={g} className="media-choice"><input type="checkbox" checked={groups.includes(g)}
            onChange={e=>setGroups(e.target.checked?[...groups,g]:groups.filter(item=>item!==g))}/>
            <span><b>{mediaGroups[g]}</b><small>{g}/</small></span>
            <span>{row?formatBytes(row.bytes):'—'}<small>{row?.active||0} đang đọc từ R2 · {row?.staged||0} bản chờ</small></span>
          </label>;
        })}
        <label className="media-operation">Thao tác
          <select value={action} onChange={e=>setAction(e.target.value as MediaAction)}>
            {actions.map(id=><option key={id} value={id}>{mediaActions[id]}</option>)}
          </select>
        </label>
        <p>{detail[action]}</p>
        {remaining && <label className="media-choice"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>Thay danh sách đang dở bằng lượt quét mới. Tệp đã xử lý được giữ nguyên.</label>}
        <button id="r2-preview" type="button" disabled={!!busy||!groups.length||!!remaining&&!replace} onClick={()=>void run('preview')}>{busy==='preview'?'Đang quét…':'Quét và xem trước'}</button>
      </fieldset>
      {job && <div className="media-job">
        <h4>{mediaActions[job.action]} · {job.groups.join(', ')}</h4>
        <p>{job.total} tệp · {formatBytes(job.bytes)} · Bỏ qua {job.skipped} mục ngoài phạm vi hoặc đã xử lý.</p>
        {job.total>0 && <>
          <progress value={job.done} max={job.total} aria-label="Tiến độ xử lý"/>
          <p role="status">{running?'Đang chạy':!remaining?'Đã hoàn tất':job.done||job.failed?'Đã dừng':'Chờ xác nhận'} · {job.done}/{job.total} thành công · {job.failed} lỗi</p>
          {job.action==='direct' && (running||rate) && <div id="r2-speed">
            <span>Tốc độ xử lý <b>{rate?speed(rate.megabytes)+' MB/s':'Đang đo…'}</b></span>
            {rate && <span><b>{speed(rate.files)} tệp/giây</b></span>}
            {rate && running && remaining && <span>Còn khoảng <b>{duration(rate.remaining)}</b></span>}
          </div>}
          {job.action==='direct' && busy==='step' && (waiting||!!job.backoff) && !job.failed &&
            <small role="status">Đang giảm tốc và thử lại do lỗi tạm thời.</small>}
          {job.failed>0 && <div role="alert" className="maintenance-error">{job.errors.map(e=><div key={e.key}>{e.key} — {e.message}</div>)}</div>}
          {remaining && !running && <>
            <p>{detail[job.action]}</p>
            {destructive && <>
              <label className="media-choice"><input type="checkbox" checked={backup} onChange={e=>setBackup(e.target.checked)}/>Tôi đã thử các bài học và có bản sao độc lập của media, database và danh mục R2.</label>
              <label>Nhập chính xác <b>{releasePhrase(job)}</b><input type="text" autoComplete="off" value={phrase} onChange={e=>setPhrase(e.target.value)}/></label>
            </>}
            <button id="r2-start" type="button" data-kind={destructive?'danger':'primary'}
              disabled={!!busy||replace||destructive&&(!backup||phrase!==releasePhrase(job))}
              onClick={()=>void run('step')}>{job.failed?'Thử lại':job.done?'Tiếp tục':mediaActions[job.action]}</button>
          </>}
          {busy==='step' && <button type="button" onClick={()=>{stop.current=true;setBusy('pausing');}}>Tạm dừng</button>}
          {busy==='pausing' && <p>Đang hoàn tất nhóm tệp hiện tại…</p>}
          {remaining && <small>Giữ tab mở trong lúc chạy. Có thể tiếp tục sau khi dừng.</small>}
          {!remaining && job.action==='direct' && <small>Các tệp đã xử lý đang dùng R2. Bản gốc vẫn còn trên hosting.</small>}
        </>}
      </div>}
    </>}
  </section>;
}
