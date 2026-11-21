import { GRAMMAR_IMAGE_URL, parseGrammarImage } from '../../lib/grammarImages';

interface ImageDatabase { collection(name: string): any }
const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };

/** Reuse shared Listening media; never trust a client-provided public URL. */
export async function resolveGrammarQuestionImages(db: ImageDatabase, set: any, actor: any, source: any = {}) {
  const inherited = new Set((source.questions || []).map((question: any) => question.image?.assetId).filter(Boolean));
  const assets = new Map<string, Promise<any>>();
  const questions = await Promise.all((set.questions || []).map(async (question: any) => {
    const image = parseGrammarImage(question.image);
    const { image: _image, ...withoutImage } = question;
    if (!image) return withoutImage;
    if (!assets.has(image.assetId)) assets.set(image.assetId, db.collection('listening_assets').doc(image.assetId).get());
    const doc = await assets.get(image.assetId)!;
    const asset = doc.exists ? doc.data() : null;
    if (!asset || asset.kind !== 'image' || asset.status !== 'active' || !GRAMMAR_IMAGE_URL.test(asset.url || '')) fail(400, 'Ảnh câu hỏi không còn khả dụng. Hãy chọn lại ảnh.');
    if (actor.role !== 'super_admin' && asset.ownerId !== actor.id && !inherited.has(image.assetId)) fail(403, 'Bạn không có quyền dùng ảnh này cho câu hỏi.');
    return { ...withoutImage, image: { ...image, url: asset.url } };
  }));
  return { ...set, questions };
}

/** Archive is infrequent: include drafts, archived sets and frozen old attempts. */
export async function grammarImageInUse(db: ImageDatabase, assetId: string) {
  for (const collection of ['grammar_sets', 'grammar_attempts']) {
    const snapshot = await db.collection(collection).get();
    let found = false;
    snapshot.forEach((document: any) => {
      if ((document.data().questions || []).some((question: any) => question.image?.assetId === assetId || question.imageSnapshot?.assetId === assetId)) found = true;
    });
    if (found) return true;
  }
  return false;
}
