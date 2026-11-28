type Row = Record<string, unknown>;
export interface ImageLocation { target: Row; label: string; files: string[] }
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);

/** ZIP paths are references within a package, never OS paths or remote URLs. */
export function imagePath(value: unknown): string {
  if (typeof value !== 'string' || !value || value !== value.trim()) throw new Error('Tên ảnh phải là đường dẫn không rỗng, không có khoảng trắng ở đầu/cuối.');
  const path = value.replaceAll('\\', '/').normalize('NFC');
  if (path.length > 500 || /[\u0000-\u001f\u007f:]/.test(path) || path.startsWith('/') || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Đường dẫn không hợp lệ: ${value}`);
  return path;
}
function references(node: Row): string[] {
  const result: string[] = [];
  if (node.imageFiles !== undefined) {
    if (!Array.isArray(node.imageFiles) || node.imageFiles.length > 4) throw new Error('imageFiles phải là danh sách tối đa 4 đường dẫn ảnh.');
    result.push(...node.imageFiles.map(imagePath));
  }
  if (node.imageFile !== undefined && node.imageFile !== '') result.push(imagePath(node.imageFile));
  return [...new Set(result)];
}
export function imageLocations(question: Row): ImageLocation[] {
  const content = object(question.content) ? question.content : question;
  const locations: ImageLocation[] = [{ target: content, label: 'Câu hỏi', files: [...new Set([...references(question), ...(content !== question ? references(content) : [])])] }];
  const add = (items: unknown, prefix: string) => {
    if (Array.isArray(items)) items.forEach((item, index) => {
      if (object(item)) locations.push({ target: item, label: `${prefix} ${String.fromCharCode(65 + index)}`, files: references(item) });
    });
  };
  add(question.options, 'Phương án');
  if (object(question.pairs)) { add(question.pairs.left, 'Cột trái'); add(question.pairs.right, 'Cột phải'); }
  return locations;
}
export function requireUploadedImages(question: Row): void {
  if (imageLocations(question).some(location => location.files.length)) throw new Error('Câu có ảnh local chưa được tải lên. Hãy dùng Nhập ZIP kèm ảnh; không thể bỏ qua các đường dẫn ảnh.');
}
