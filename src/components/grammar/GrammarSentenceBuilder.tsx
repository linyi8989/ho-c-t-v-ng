import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { GrammarQuestionImage as ImageReference } from '../../types';
import { moveGrammarSentenceToken, type GrammarSentenceToken } from '../../lib/grammarRearrange';
import GrammarQuestionImage from './GrammarQuestionImage';
import './GrammarSentenceBuilder.css';

interface Props { key?: string; tokens: GrammarSentenceToken[]; order: string[]; onChange: (order: string[]) => void; disabled: boolean; image?: ImageReference; onCheck?: () => void; checking?: boolean }
type Destination = { zone: 'bank' | 'answer'; index: number };
type HeldAppearance = { offsetX: number; offsetY: number; appearance: CSSProperties };
type Gesture = HeldAppearance & { id: string; pointer: number; x: number; y: number; started: boolean };

/** A sentence answer stays plain text; tiles only change how the learner composes it. */
export default function GrammarSentenceBuilder({ tokens, order, onChange, disabled, image, onCheck, checking }: Props) {
  const hintId = useId(), gesture = useRef<Gesture | null>(null), suppressClick = useRef({ id: '', until: 0 });
  const [drag, setDrag] = useState<HeldAppearance & { id: string; x: number; y: number; destination: Destination | null } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const used = new Set(order), labels = new Map(tokens.map(token => [token.id, token.text]));
  useEffect(() => { if (disabled) { gesture.current = null; setDrag(null); } }, [disabled]);

  const change = (next: string[], message: string, root?: Element | null, id?: string) => {
    if (disabled) return;
    onChange(next); setAnnouncement(message);
    if (root && id) requestAnimationFrame(() => root.querySelector<HTMLButtonElement>(`[data-sentence-token="${id}"]`)?.focus());
  };
  const destination = (x: number, y: number, root: Element | null, id: string): Destination | null => {
    const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-sentence-zone]');
    if (!zone || !root?.contains(zone)) return null;
    if (zone.dataset.sentenceZone === 'bank') return { zone: 'bank', index: 0 };
    const buttons = [...zone.querySelectorAll<HTMLButtonElement>('button[data-sentence-token]')].filter(button => button.dataset.sentenceToken !== id);
    const index = buttons.findIndex(button => { const rect = button.getBoundingClientRect(); return y < rect.top || y <= rect.bottom && x < rect.left + rect.width / 2; });
    return { zone: 'answer', index: index < 0 ? buttons.length : index };
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect(), style = getComputedStyle(event.currentTarget);
    gesture.current = {
      id, pointer: event.pointerId, x: event.clientX, y: event.clientY, started: false,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      appearance: { width: rect.width, height: rect.height, font: style.font, color: style.color, background: style.background, border: style.border, borderRadius: style.borderRadius, padding: style.padding, letterSpacing: style.letterSpacing, textAlign: style.textAlign as CSSProperties['textAlign'] },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId || disabled) return;
    if (!active.started && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 8) return;
    active.started = true; event.preventDefault();
    setDrag({ id: active.id, x: event.clientX, y: event.clientY, offsetX: active.offsetX, offsetY: active.offsetY, appearance: active.appearance, destination: destination(event.clientX, event.clientY, event.currentTarget.closest('[data-grammar-rearrange]'), active.id) });
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null; setDrag(null);
    if (!active.started || disabled) return;
    suppressClick.current = { id: active.id, until: performance.now() + 400 };
    const root = event.currentTarget.closest('[data-grammar-rearrange]'), target = destination(event.clientX, event.clientY, root, active.id);
    if (target) change(target.zone === 'bank' ? order.filter(id => id !== active.id) : moveGrammarSentenceToken(order, active.id, target.index), target.zone === 'bank' ? `Đã trả ${labels.get(active.id)} về khay.` : `Đã đặt ${labels.get(active.id)} ở vị trí ${target.index + 1}.`, root, active.id);
  };
  const cancel = () => {
    if (gesture.current?.started) suppressClick.current = { id: gesture.current.id, until: performance.now() + 400 };
    gesture.current = null; setDrag(null);
  };
  const click = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    if (disabled || event.detail > 0 && suppressClick.current.id === id && performance.now() < suppressClick.current.until) return;
    change(used.has(id) ? order.filter(item => item !== id) : [...order, id], used.has(id) ? `Đã trả ${labels.get(id)} về khay.` : `Đã thêm ${labels.get(id)} vào câu.`, event.currentTarget.closest('[data-grammar-rearrange]'), id);
  };
  const remaining = order.filter(id => id !== drag?.id), before = drag?.destination?.zone === 'answer' ? remaining[drag.destination.index] || 'end' : '';
  const tokenButton = (id: string, placed: boolean) => <button type="button" key={id} className="grammar-sentence-token" data-sentence-token={id} data-placed={placed || undefined}
    data-dragging={drag?.id === id || undefined} data-insert-before={before === id || undefined} disabled={disabled} draggable={false}
    aria-label={placed ? `${labels.get(id)}, vị trí ${order.indexOf(id) + 1}. Bấm để gỡ; Alt và mũi tên để đổi vị trí.` : `${labels.get(id)}. Bấm để thêm vào câu.`}
    onClick={event => click(event, id)} onPointerDown={event => begin(event, id)} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onKeyDown={event => {
      if (disabled) return;
      if (event.key === 'Escape') { cancel(); return; }
      const root = event.currentTarget.closest('[data-grammar-rearrange]');
      if (placed && (event.key === 'Delete' || event.key === 'Backspace')) { event.preventDefault(); change(order.filter(item => item !== id), `Đã trả ${labels.get(id)} về khay.`, root, id); }
      if (placed && event.altKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? order.length - 1 : Math.max(0, Math.min(order.length - 1, order.indexOf(id) + (event.key === 'ArrowLeft' ? -1 : 1)));
        change(moveGrammarSentenceToken(order, id, nextIndex), `Đã chuyển ${labels.get(id)} đến vị trí ${nextIndex + 1}.`, root, id);
      }
    }}>{labels.get(id)}</button>;

  return <div className="grammar-sentence-builder" data-grammar-rearrange aria-describedby={hintId}>
    <div className="grammar-question grammar-sentence-source">
      <p className="grammar-sentence-instruction">Sắp xếp các từ/cụm từ thành câu hoàn chỉnh.</p>
      <div className="grammar-sentence-bank" data-sentence-zone="bank" role="group" aria-label="Các từ và cụm từ cho sẵn" data-drop-active={drag?.destination?.zone === 'bank' || undefined}>
        {tokens.filter(token => !used.has(token.id)).map(token => tokenButton(token.id, false))}
        {used.size === tokens.length && <span>Đã dùng tất cả thẻ. Có thể đổi thứ tự ở phía dưới.</span>}
      </div>
      <GrammarQuestionImage image={image} />
    </div>
    <p id={hintId} className="grammar-sentence-hint">Bấm thẻ để ghép câu hoặc kéo thả vào vị trí muốn đặt. Bấm thẻ đã xếp để gỡ. Dùng Alt + ← / → để đổi thứ tự bằng bàn phím.</p>
    <h3 className="grammar-answer-label">Câu trả lời của em</h3>
    <div className="grammar-sentence-answer" data-sentence-zone="answer" role="group" aria-label="Câu trả lời được sắp xếp" data-drop-active={drag?.destination?.zone === 'answer' || undefined} aria-disabled={disabled}>
      {order.map(id => tokenButton(id, true))}
      {!order.length && <span className="grammar-sentence-placeholder">Bấm hoặc kéo thẻ từ phía trên vào đây…</span>}
      {before === 'end' && <span className="grammar-sentence-end-marker" aria-hidden="true" />}
    </div>
    <div className="grammar-sentence-tools"><span>{order.length}/{tokens.length} thẻ đã xếp</span>{onCheck && <button type="button" id="grammar-sentence-feedback-btn" className="grammar-sentence-check" disabled={disabled || !order.length || checking} onClick={onCheck}>{checking ? 'Đang kiểm tra…' : 'Nộp Bài/Xem Đáp Án'}</button>}</div>
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    {drag && createPortal(<div id="grammar-sentence-drag-layer" className="grammar-sentence-ghost" aria-hidden="true" style={{ ...drag.appearance, left: drag.x - drag.offsetX, top: drag.y - drag.offsetY }}>{labels.get(drag.id)}</div>, document.body)}
  </div>;
}
