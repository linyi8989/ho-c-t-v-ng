import type { ReactNode } from 'react';
import ExamSplitTaskLayout from '../../exam-media/ExamSplitTaskLayout';
import type { ExamPartContent } from '../types';
import ExamImageViewer from './ExamImageViewer';

/** Part 5 uses the same picture-then-story source in the player and review. */
export default function FlyerStoryCompletionLayout({ unit, children }: { unit: ExamPartContent; children: ReactNode }) {
  const passage = typeof unit.passage === 'string' && unit.passage.trim() ? unit.passage : undefined;
  return <section data-flyer-reading-part5>
    <ExamSplitTaskLayout stretchMedia media={<>
      {unit.imageUrl && <ExamImageViewer src={unit.imageUrl} alt="Ảnh bài Flyers Reading & Writing Part 5" maxHeight="min(70vh, 640px)" className="border border-slate-200 bg-white" />}
      {passage && <article data-flyer-reading-part5-passage aria-label="Bài đọc Part 5" className="whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-white p-5 text-base font-medium leading-8 text-slate-900 shadow-sm">{passage}</article>}
      {!unit.imageUrl && !passage && <p className="rounded-2xl border border-dashed border-amber-300 bg-amber-50 p-5 font-semibold text-amber-900">Chưa có ảnh hoặc nội dung bài đọc Part 5.</p>}
    </>}>{children}</ExamSplitTaskLayout>
  </section>;
}
