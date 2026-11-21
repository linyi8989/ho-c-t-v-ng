import { useEffect, useState } from 'react';
import { safeGrammarImage } from '../../lib/grammarImages';
import ExamImageViewer from '../../features/exam-media/ExamImageViewer';
import './GrammarQuestionImage.css';

export default function GrammarQuestionImage({ image }: { image?: unknown }) {
  const source = safeGrammarImage(image);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source?.url]);
  if (!source) return null;
  const alt = source.alt || 'Ảnh minh họa câu hỏi';
  return <figure className="grammar-question-image" data-grammar-question-image>
    {failed ? <p role="status">Không tải được ảnh câu hỏi.</p> : <>
      <img src={source.url} alt={alt} onError={() => setFailed(true)} />
      <div className="grammar-question-image-actions"><ExamImageViewer src={source.url} alt={alt} triggerOnly /></div>
    </>}
  </figure>;
}
