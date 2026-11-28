import { unzipSync, type UnzipFileInfo } from 'fflate';
import { imageLocations, imagePath } from '../../shared/competition/imageFiles';
import { normalizeMedia, record } from '../../shared/competition/import';
import type { Media } from '../../shared/competition/types';

export const ZIP_LIMITS = { compressed: 50 * 1024 * 1024, expanded: 150 * 1024 * 1024, entries: 5000, image: 10 * 1024 * 1024, json: 1500000 };
export interface ZipImage { path: string; bytes: Uint8Array; mime: string }
export interface ZipMatch { row: number; sourceNumber: string; prompt: string; location: string; path: string }
export interface CompetitionZip { rows: Record<string, unknown>[]; images: Map<string, ZipImage>; matches: ZipMatch[]; unusedImages: number }
const imageExtension = /\.(png|jpe?g|webp|gif)$/i;

export function parseCompetitionJson(source: string): Record<string, unknown>[] {
  if (new TextEncoder().encode(source).byteLength > ZIP_LIMITS.json) throw new Error('JSON vượt quá 1,5 MB.');
  let value: unknown;
  try { value = JSON.parse(source.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new Error('JSON không hợp lệ. Hãy kiểm tra dấu ngoặc, dấu phẩy và dấu nháy.'); }
  const rows = Array.isArray(value) ? value : record(value).questions;
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error('Nhập từ 1 đến 500 câu trong mảng questions.');
  return rows.map(record);
}
function imageMime(bytes: Uint8Array, path: string): string {
  const starts = (values: number[]) => values.every((v, i) => bytes[i] === v);
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (/\.png$/i.test(path) && starts([137,80,78,71,13,10,26,10])) return 'image/png';
  if (/\.jpe?g$/i.test(path) && starts([255,216,255])) return 'image/jpeg';
  if (/\.gif$/i.test(path) && ['GIF87a','GIF89a'].includes(ascii(0,6))) return 'image/gif';
  if (/\.webp$/i.test(path) && ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP') return 'image/webp';
  throw new Error(`Ảnh ${path} không đúng định dạng PNG/JPG/WebP/GIF.`);
}
const ignored = (name: string) => name.startsWith('__MACOSX/') || name.split('/').pop() === '.DS_Store';

/** Inspect sizes/names first; inflate only questions.json and images actually referenced. */
export function readCompetitionZip(bytes: Uint8Array): CompetitionZip {
  if (!bytes.length || bytes.length > ZIP_LIMITS.compressed) throw new Error('ZIP phải có dung lượng từ 1 byte đến 50 MB.');
  const entries = new Map<string, UnzipFileInfo>(); let expanded = 0, count = 0;
  const extract = (filter: (file: UnzipFileInfo) => boolean) => {
    try { return unzipSync(bytes, { filter }); }
    catch (error) { throw new Error(`Không đọc được ZIP: ${error instanceof Error ? error.message : 'tệp hỏng hoặc không được hỗ trợ'}`); }
  };
  extract(file => {
    if (++count > ZIP_LIMITS.entries || (expanded += file.originalSize) > ZIP_LIMITS.expanded) throw new Error('ZIP vượt quá 5.000 mục hoặc 150 MB sau giải nén.');
    if (file.name.endsWith('/')) { imagePath(file.name.slice(0,-1)); return false; }
    const path = imagePath(file.name);
    if (entries.has(path)) throw new Error(`Tên tệp bị trùng: ${path}`);
    if (!ignored(path)) entries.set(path, file);
    return false;
  });
  // Also accept the single enclosing folder produced by "Compress folder".
  let prefix = '';
  if (!entries.has('questions.json')) {
    const candidates = [...entries.keys()].filter(name => /^[^/]+\/questions\.json$/.test(name));
    if (candidates.length === 1 && [...entries.keys()].every(name => name.startsWith(candidates[0].slice(0,-'questions.json'.length)))) prefix = candidates[0].slice(0,-'questions.json'.length);
  }
  const jsonEntry = entries.get(prefix + 'questions.json');
  if (!jsonEntry) throw new Error('ZIP cần questions.json ở thư mục gốc, cạnh thư mục images.');
  if (jsonEntry.originalSize > ZIP_LIMITS.json) throw new Error('questions.json vượt quá 1,5 MB.');
  const jsonData = extract(file => file.name === jsonEntry.name)[jsonEntry.name];
  if (!jsonData || jsonData.length !== jsonEntry.originalSize) throw new Error('questions.json bị hỏng.');
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(jsonData); } catch { throw new Error('questions.json phải được lưu với mã hóa UTF-8.'); }
  const rows = parseCompetitionJson(source), matches: ZipMatch[] = [], wanted = new Map<string, UnzipFileInfo>();
  rows.forEach((row, index) => {
    const content = row.content ? record(row.content) : row;
    for (const location of imageLocations(row)) {
      if (!location.files.length) continue;
      const media = normalizeMedia(location.target.media);
      if (media.length + location.files.length > 4) throw new Error(`Câu ${index + 1}, ${location.label}: tối đa 4 ảnh/audio tại một vị trí.`);
      for (const path of location.files) {
        if (!imageExtension.test(path)) throw new Error(`Ảnh ${path} phải là PNG, JPG, WebP hoặc GIF.`);
        const entry = entries.get(prefix + path);
        if (!entry) throw new Error(`Câu ${index + 1}, ${location.label}: thiếu ảnh ${path}. Kiểm tra cả chữ hoa/chữ thường.`);
        if (!entry.originalSize || entry.originalSize > ZIP_LIMITS.image) throw new Error(`Ảnh ${path} phải có dung lượng từ 1 byte đến 10 MB.`);
        wanted.set(path, entry);
        matches.push({ row: index + 1, sourceNumber: String(row.sourceNumber || ''), prompt: String(content.prompt ?? row.question ?? row.text ?? ''), location: location.label, path });
      }
    }
  });
  const originals = new Set([...wanted.values()].map(entry => entry.name));
  const decoded = extract(file => originals.has(file.name));
  const images = new Map<string, ZipImage>();
  for (const [path, entry] of wanted) {
    const data = decoded[entry.name];
    if (!data || data.length !== entry.originalSize) throw new Error(`Ảnh ${path} bị hỏng.`);
    images.set(path, { path, bytes: data, mime: imageMime(data, path) });
  }
  return { rows, images, matches, unusedImages: [...entries.keys()].filter(name => imageExtension.test(name) && !originals.has(entries.get(name)!.name)).length };
}

/** Upload cache belongs to this preview. Retry never uploads a successful file twice. */
export async function materializeCompetitionZip(bundle: CompetitionZip, upload: (image: ZipImage) => Promise<Media>, cache: Map<string, Media>, progress: (done: number, total: number) => void = () => {}) {
  let done = 0; progress(done, bundle.images.size);
  for (const [path, image] of bundle.images) {
    if (!cache.has(path)) {
      const media = (await upload(image));
      const checked = normalizeMedia([media])[0];
      if (checked.kind !== 'image' || !checked.assetId) throw new Error(`Ảnh ${path} chưa được tải lên hợp lệ.`);
      cache.set(path, checked);
    }
    progress(++done, bundle.images.size);
  }
  const rows: Record<string, unknown>[] = structuredClone(bundle.rows);
  for (const row of rows) {
    for (const { target, files } of imageLocations(row)) {
      if (files.length) target.media = [...normalizeMedia(target.media), ...files.map(path => ({ ...cache.get(path)! }))];
      delete target.imageFile; delete target.imageFiles;
    }
    delete row.imageFile; delete row.imageFiles;
  }
  return rows;
}
