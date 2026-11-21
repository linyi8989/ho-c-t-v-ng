import type { GrammarQuestionImage } from '../types';

export const GRAMMAR_IMAGE_URL = /^\/listening-media\/[a-f0-9]{64}\.(?:png|jpe?g|webp|gif)$/i;
const invalidImage = (message: string): never => { throw Object.assign(new Error(message), { status: 400 }); };

/** Only managed image references are accepted. URLs are resolved again on save. */
export function parseGrammarImage(value: unknown): GrammarQuestionImage | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalidImage('Ảnh câu hỏi không hợp lệ.');
  const image = value as Record<string, unknown>;
  if (typeof image.assetId !== 'string' || !/^[\w-]{1,200}$/.test(image.assetId)) return invalidImage('Mã ảnh câu hỏi không hợp lệ.');
  if (image.url !== undefined && image.url !== '' && (typeof image.url !== 'string' || !GRAMMAR_IMAGE_URL.test(image.url))) return invalidImage('Ảnh câu hỏi phải dùng ảnh đã tải lên hệ thống.');
  if (image.alt !== undefined && (typeof image.alt !== 'string' || image.alt.length > 300 || /[\u0000-\u001f\u007f]/.test(image.alt))) return invalidImage('Mô tả ảnh không hợp lệ hoặc vượt quá 300 ký tự.');
  return { assetId: image.assetId, url: typeof image.url === 'string' ? image.url : '', ...(typeof image.alt === 'string' && image.alt.trim() ? { alt: image.alt.trim() } : {}) };
}

/** Read paths use a small public allowlist, including for malformed old drafts. */
export function safeGrammarImage(value: unknown): GrammarQuestionImage | undefined {
  try {
    const image = parseGrammarImage(value);
    return image && GRAMMAR_IMAGE_URL.test(image.url) ? image : undefined;
  } catch { return undefined; }
}
