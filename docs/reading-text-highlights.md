# Reading Part 3 source text and temporary highlights

## Scope

- FCE B2 First Reading (`fce-reading-3-v1`) Part 3 accepts public source text as well as an optional teacher-owned image. Other FCE papers and Parts keep their existing authoring/validation contracts.
- PET B1 Preliminary Reading (`pet-reading-5-v1`) Part 3 also accepts source text or an optional teacher-owned image, retaining its flexible Yes/No statements. Earlier unversioned six-Part PET papers use their existing adapter.
- PET Reading and FCE Reading, including the released combined FCE Reading & Use of English player, support temporary yellow highlights in registered reading text regions. The reusable renderer can support IELTS later; IELTS is not enabled in this release. Listening and Writing are not enabled.

## Authoring FCE Reading Part 3

The whole-paper and focused-Part ChatGPT prompts request a complete, source-faithful transcription in `blocks[0].content.passage`, preserving headings, names, A–D labels, paragraph order and line breaks. Question rows, official answer-key provenance and private explanations retain their existing contracts. ChatGPT must not return media URLs, asset IDs, HTML, answer-key content inside the passage, or invent unreadable source text.

Example fragment (inside the existing `exam-bundle-import-v2` envelope):

```json
{
  "partNumber": 3,
  "blocks": [{
    "blockNumber": 1,
    "interaction": {
      "family": "text-entry",
      "subtype": "letter",
      "variant": "multiple-matching-letter-entry",
      "schemaVersion": 1
    },
    "content": {
      "passage": "TRAVELLERS\n\nA — Anna\nComplete source text A.\n\nB — Ben\nComplete source text B.\n\nC — Clara\nComplete source text C.\n\nD — David\nComplete source text D.",
      "questions": []
    }
  }]
}
```

The example omits the fifteen required question rows for brevity. Use the editor's copied prompt for the complete shape. No schema version bump or SQL migration is required: `passage` already exists.

The normalizer lifts first-block text into canonical `part.passage` and preserves it across editor changes, saves and publication. Optional Part 3 text must be a string of at most 20,000 characters; malformed values, control characters and oversized input are rejected before coercion/truncation. Empty text is valid when a managed image is selected. Existing image-only JSON remains valid. The editor preserves trailing newlines while typing.

Display order is **selected image first; otherwise nonblank text**. JSON import preserves existing teacher images. To use newly imported text in an existing image-based paper, use “Gỡ ảnh khỏi Part này để dùng văn bản”, then save/publish. This only removes the Part reference; it does not delete the library image. The image used as ChatGPT extraction input is not automatically attached to student content. Publication requires text or an authorized managed image; attached images retain ownership/status/kind validation even when text also exists.

Desktop shows the source at left and the fifteen A–D input rows at right. Mobile stacks source above questions. Long desktop text scrolls inside its source frame. The result viewer uses the same image/text fallback. Old published image-only papers continue to work and are not rewritten.

## Authoring PET Reading Part 3

The whole-paper and focused-Part ChatGPT prompts request the complete original title and article in `blocks[0].content.passage`, preserving paragraph order and line breaks. Each printed statement stays in `questions` with its existing Yes/No options, official answer key and private explanation. Question counts follow the source paper. An unreadable source can leave the passage empty and return bounded Part `warnings` for teacher review; the importer includes these warnings in its existing report.

The PET normalizer lifts first-block text into `part.passage` and retains explicit editor text, including trailing paragraph breaks, across save/reopen/publish. The JSON and Smart Import paths reject malformed, oversized or control-character text before coercion or truncation. The optional string limit is20,000 characters, matching FCE. Importing older image-only JSON remains supported and retains the selected teacher image. The existing field and `exam-bundle-import-v2` envelope are reused.

The editor provides “Nội dung bài đọc Part 3”, an optional image picker and “Gỡ ảnh khỏi Part này để dùng văn bản”. A selected image takes display priority; otherwise the article appears in a text frame at left, beside the Yes/No rows. On mobile, the article appears above the statements. The text uses the existing temporary highlight renderer. Post-submit visual review uses the same source presentation.

Publication requires nonblank valid text or a managed image. Attached images continue through ownership/status/kind checks even when source text is also present. Missing both sources produces a validation error. Removing an image reference affects only that Part and retains the library asset. Teachers can add source text to an existing image-based draft, remove the Part image reference and republish on the existing set URL. Old attempts retain their immutable version and original source.

## Student highlight behavior

1. Select reading text with the normal browser selection gesture.
2. One floating button, **Đánh dấu**, appears near the selection.
3. Click/tap it to apply black text (`#000000`) over one of four transparent yellow brush-stroke textures, at full text opacity. The paint extends above/below and beyond the selected text (`.2em .14em` padding); matching negative inline margins keep the text advance unchanged. The approved brush width stays fixed; `brightness(1.2) saturate(2.2)` makes the yellow more vivid against cream source frames. Pure black text stays black under these color filters. The texture repeats on each wrapped line without changing the text size, spacing or line breaks. The PNG source files are unchanged.

The first active run starts at a random brush; subsequent new runs and full browser reloads cycle through the four styles without immediately repeating. All marks in one active run share the same style, including when switching Parts or internally remounting the player. A small in-memory cache retains up to32 recent run/style pairs for internal remounts; a full reload clears it. Only the last numeric brush style (1–4) is kept in sessionStorage, without account/run IDs, source text, answers or mark positions. If browser session storage is blocked, in-page runs still cycle; a full reload then has no prior style to avoid.

The four original image assets are in `public/assets/reading-highlights`; the design briefs are in `docs/reading-highlight-assets.md`. Only the chosen image is preloaded at the start of the run. There are no color selectors, erase controls, comments or per-account settings. Overlapping/adjacent marks merge. Selection spanning inline answer gaps marks only source text; gap numbers, inputs and buttons are excluded. PET notices, person descriptions, shared A–H text banks and passages use stable field/fragment keys. FCE paragraphs, inline-gap source fragments, sentence banks and the new Part 3 text share the same renderer. Images cannot be text-highlighted.

Marks live exclusively in React memory for the active run, keyed by owner/set/version/client run. They remain when changing Parts, and disappear on page reload, successful submission, leaving the player or starting a fresh run. They are never saved in browser storage, imported JSON, teacher content, API answers, attempts or History. Existing answer recovery storage is unchanged. Post-submit review and author previews do not mount a highlight session.

The implementation renders controlled React `mark` spans from character intervals. It does not mutate React-owned DOM with `surroundContents`, save HTML, or alter question/input identities. Selection starting in paragraph padding is accepted when the resulting Range includes eligible source text. Source text changes cannot reuse old offsets.

## Verification and rollout

Evidence and disposable test artifacts: `.data/reading-text-highlight-qa`. Native backup and table fingerprint verification protect the local 58-table database. API tests use temporary copies, with no user database writes or paid AI calls.

Required regression cases include whole/focused import; malformed/oversized text; repeated normalization/save/publish; text-only/image-only/both/empty; managed-image ownership; immutable attempts/review/History; exact repeated phrases; overlapping highlights; selection across gaps and near text margins; Part navigation; refresh/submission/retry clearing; desktop/mobile layout and computed contrast.

Deploy the canonical client build and `dist/server.cjs`, then restart Node/Passenger. A push alone does not update a running process. Rollback to a server that requires a PET/FCE Part 3 image would make new text-only drafts unpublishable and older client renderers would not show their text: keep the corresponding fallback/validation when rolling back unrelated features, or restore a matching release before publishing text-only papers. Existing published versions and answers are never bulk-migrated.
