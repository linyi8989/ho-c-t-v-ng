# Flyers Reading & Writing Part 5: original story text

Part 5 supports the original story as editable text below its illustration in the left column. Sentence-completion questions and answer inputs remain in the right column. On narrow screens the order is image, story, then questions. The post-submit Flyers review uses the same source layout.

## Authoring

1. Open **Kho đề luyện thi → Flyers → Reading & Writing**, edit the set and select Part 5.
2. Copy the focused Part 5 ChatGPT prompt and send it with the original PDF/story pages and official answer key to ChatGPT Web. The whole-paper prompt supports the same field.
3. Paste the returned JSON or its single `json` code block into the existing import panel. The original story/title belongs in `blocks[0].content.passage`. Questions, the two unscored examples and official answers remain separate.
4. Review **Nội dung bài đọc từ đề gốc** below the image picker. Check the title, complete paragraph order, names and punctuation against the PDF, and correct any unreadable-source warnings. This field also accepts a manually pasted transcription.
5. Save and publish. An existing set keeps its URL; an already published version changes only when republished.

Source text is plain text, at most20,000 characters. Use `\n`/`\n\n` inside JSON strings for line/paragraph breaks. ChatGPT must transcribe the source faithfully rather than summarize, translate or invent a missing story. Text is rendered safely as text, not HTML. Images remain teacher-managed assets and are not included in the imported JSON.

Import preserves the selected image; the learner sees both the image and the story, with the story below the image. An image alone remains valid for old content, and a complete story without an attached image is also supported. Missing both sources prevents publication. Malformed or oversized imported text is rejected before applying the import; malformed saved text must be corrected before publication even if an image exists.

The screenshot supplied for implementation did not include the complete original story. No existing exam was automatically filled or rewritten. Teachers add the source story through the field or the updated JSON import.

## Compatibility and verification

The existing optional `passage` field and `exam-bundle-import-v2` envelope are reused. No database schema migration, question-count change or grading change is required. The sentence answers still accept up to four words. Old attempts remain linked to the immutable version they attempted.

Evidence is under `.data/flyer-reading-part5-text-qa`. Verification includes focused/full imports, strict input rejection, draft save/autosave/publication, revisions, managed-image ownership, immutable attempts/review/History, actual author/player/result browser fixtures at1366/390/320px, TypeScript, the canonical Node22 build and `test:phase2`. Database backup and final read-only table fingerprints protect the local user database; API tests write only disposable copies.

## Rollout

Deploy the matching client artifacts and `dist/server.cjs`, then restart Node/Passenger. A frontend-only update leaves the old backend normalizer able to discard Part5 text. No hosting deployment was performed during implementation.

If unrelated changes need rollback after text-only papers have been published, retain this Part5 text renderer, normalizer and publication validation, or restore a matching release. Old published versions and attempts must not be rewritten.
