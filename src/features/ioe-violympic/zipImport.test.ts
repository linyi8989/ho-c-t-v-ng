import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { importQuestions, normalizeQuestion, buildImportPrompt, buildZipImportPrompt } from '../../shared/competition/import';
import { imageLocations, imagePath } from '../../shared/competition/imageFiles';
import { materializeCompetitionZip, parseCompetitionJson, readCompetitionZip, ZIP_LIMITS } from './zipImport';
import type { Media, Scope } from '../../shared/competition/types';

const scope: Scope = { subject: 'math', grade: 3, level: 'school' };
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOfoAAAAASUVORK5CYII=', 'base64'));
const old = { prompt: '8 × 7 = ...', options: [], answer: '56', explanation: '8 nhân 7 bằng 56.', teacherNote: 'Riêng giáo viên.' };
const imageRow = () => ({ sourceNumber: '1', prompt: 'Chọn hình đúng.', imageFiles: ['images/q1.png','images/shared.png'], options: [{ text: '', imageFiles: ['images/a.png'] }, { text: 'B', imageFile: 'images/shared.png' }], answer: 'A', explanation: 'Chọn hình đúng theo dữ kiện.', teacherNote: 'Ghi chú riêng.' });
const pack = (questions: unknown, files: Record<string, Uint8Array> = {}, prefix = '') => zipSync(Object.fromEntries(Object.entries({ 'questions.json': strToU8(JSON.stringify(questions)), ...files }).map(([name, data]) => [prefix + name, data])));
const complete = () => pack({ questions: [imageRow(), old] }, { 'images/q1.png': png, 'images/shared.png': png, 'images/a.png': png, 'images/unused.png': png });

test('old JSON object/array/fences and existing managed media are unchanged', async () => {
  for (const input of [JSON.stringify({ questions: [old] }), JSON.stringify([old]), '```json\n'+JSON.stringify([old])+'\n```']) {
    assert.deepEqual(parseCompetitionJson(input), [old]);
    assert.deepEqual(normalizeQuestion(parseCompetitionJson(input)[0],scope), normalizeQuestion(old,scope));
  }
  const media: Media = { kind:'image',assetId:'existing',url:'/listening-media/existing.png' };
  const row = { ...old, media:[media], imageFiles:[] };
  const bundle=readCompetitionZip(pack([row]));let calls=0;
  const rows=await materializeCompetitionZip(bundle,async()=>{calls++;return media;},new Map());
  assert.equal(calls,0);assert.deepEqual(rows[0].media,[media]);assert.deepEqual(normalizeQuestion(rows[0],scope),normalizeQuestion({...old,media:[media]},scope));
});
test('ZIP retains question/option ordering and aliases, reuses shared file and retains old content', async () => {
  const bundle=readCompetitionZip(complete());assert.equal(bundle.rows.length,2);assert.equal(bundle.images.size,3);assert.equal(bundle.matches.length,4);assert.equal(bundle.unusedImages,1);
  assert.deepEqual(bundle.matches.map(m=>m.location),['Câu hỏi','Câu hỏi','Phương án A','Phương án B']);
  const calls:string[]=[],cache=new Map<string,Media>();
  const rows=await materializeCompetitionZip(bundle,async image=>{calls.push(image.path);return{kind:'image',assetId:image.path.replaceAll('/','-'),url:'/listening-media/'+image.path.split('/').pop()};},cache);
  assert.equal(calls.length,3);assert.deepEqual(bundle.rows[0],imageRow(),'Preview data is immutable.');
  const question=normalizeQuestion(rows[0],scope);assert.deepEqual(question.media.map(m=>m.url),['/listening-media/q1.png','/listening-media/shared.png']);
  assert.equal(question.options[0].text,'');assert.equal(question.options[0].media.length,1);assert.deepEqual(question.answerSpec,{kind:'single-choice',correctOptionId:'option-1'});
  assert.deepEqual(normalizeQuestion(rows[1],scope),normalizeQuestion(old,scope));assert.equal(JSON.stringify(rows).includes('imageFiles'),false);assert.equal(JSON.stringify(rows).includes('imageFile'),false);
});
test('content-style legacy questions and matching pairs receive their own images', async () => {
  const input={content:{title:'Nối',prompt:'Nối hình.',imageFile:'images/q.png'},pairs:{left:[{text:'L1',imageFile:'images/q.png'},'L2'],right:['R1',{text:'R2',imageFiles:['images/q.png']}]},answerSpec:{kind:'matching',correctPairMatches:{A:'B',B:'A'}}};
  const bundle=readCompetitionZip(pack([input],{'images/q.png':png},'de01/'));
  assert.deepEqual(bundle.matches.map(m=>m.location),['Câu hỏi','Cột trái A','Cột phải B']);
  const [row]=await materializeCompetitionZip(bundle,async()=>({kind:'image',assetId:'a',url:'/listening-media/q.png'}),new Map());
  const normalized=normalizeQuestion(row,scope);assert.equal(normalized.media.length,1);assert.equal(normalized.pairs!.left[0].media.length,1);assert.equal(normalized.pairs!.right[1].media.length,1);
});
test('upload failure leaves all preview rows unchanged and retry uses successful uploads', async () => {
  const bundle=readCompetitionZip(complete()),cache=new Map<string,Media>(),calls:string[]=[];let fail=true;
  const upload=async(image:{path:string}):Promise<Media>=>{calls.push(image.path);if(fail&&image.path==='images/shared.png')throw Error('upload failed');return{kind:'image',assetId:image.path,url:'/listening-media/'+image.path.split('/').pop()};};
  await assert.rejects(materializeCompetitionZip(bundle,upload,cache),/upload failed/);assert.equal(cache.size,1);assert.deepEqual(bundle.rows[0],imageRow());
  fail=false;const rows=await materializeCompetitionZip(bundle,upload,cache);assert.equal(calls.filter(p=>p==='images/q1.png').length,1);assert.equal(normalizeQuestion(rows[0],scope).media.length,2);
});
test('missing/case-mismatched files, fake images, unsupported extension and excess media fail before upload', () => {
  assert.throws(()=>readCompetitionZip(pack([imageRow()],{'images/Q1.png':png})),/thiếu ảnh/);
  assert.throws(()=>readCompetitionZip(pack([{...old,imageFile:'images/x.png'}],{'images/x.png':strToU8('not a PNG')})),/đúng định dạng/);
  assert.throws(()=>readCompetitionZip(pack([{...old,imageFile:'images/x.svg'}],{'images/x.svg':strToU8('<svg/>')})),/PNG/);
  assert.throws(()=>readCompetitionZip(pack([{...old,media:Array.from({length:4},()=>({kind:'audio',url:'/audio/x.mp3'})),imageFile:'images/x.png'}],{'images/x.png':png})),/tối đa 4/);
  assert.throws(()=>readCompetitionZip(pack([{...old,imageFiles:['a','b','c','d','e']}])) ,/tối đa 4/);
});
test('safe paths, duplicate names, ZIP boundaries and malformed JSON are checked without writing files', () => {
  for(const path of ['../x.png','/x.png','C:\\x.png','images/../x.png','https://x/a.png','images//x.png','x\u0000.png'])assert.throws(()=>imagePath(path));
  assert.equal(imagePath('images\\cau001.png'),'images/cau001.png');
  assert.throws(()=>readCompetitionZip(zipSync({'../questions.json':strToU8('[]')})),/Đường dẫn/);
  assert.throws(()=>readCompetitionZip(zipSync({'questions.json':strToU8('[]'),'images/a.png':png,'images\\a.png':png})),/trùng/);
  assert.throws(()=>readCompetitionZip(new Uint8Array([1,2,3])),/ZIP/);
  assert.throws(()=>readCompetitionZip(zipSync({'other.json':strToU8('{}')})),/questions.json/);
  assert.throws(()=>parseCompetitionJson('{}'),/1 đến 500/);assert.throws(()=>parseCompetitionJson('{'),/JSON không hợp lệ/);
  assert.throws(()=>readCompetitionZip(pack([old],{'huge.txt':new Uint8Array(ZIP_LIMITS.expanded+1)})),/150 MB/);
});
test('pending local references cannot silently pass old JSON or backend normalization; empty references remain compatible', () => {
  const result=importQuestions([imageRow()],scope);assert.equal(result.questions.length,0);assert.match(result.errors[0].message,/Nhập ZIP/);
  assert.throws(()=>normalizeQuestion({...old,imageFiles:'x.png'},scope),/imageFiles/);
  assert.deepEqual(normalizeQuestion({...old,imageFiles:[],imageFile:''},scope),normalizeQuestion(old,scope));
  assert.equal(imageLocations({ ...old, imageFile:'a.png', imageFiles:['a.png'] })[0].files.length,1);
  assert.match(buildZipImportPrompt(scope),/imageFiles/);assert.doesNotMatch(buildImportPrompt(scope),/imageFiles/);
});
