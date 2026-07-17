# CLAUDE.md

Guidance for working in this repository. Read this before making changes.

---

## 🟢 HANDOFF STATUS — read this first (last updated by prior agent)

**Goal of the current work:** refactor, optimize, and clean up the QuizBridge codebase. Fully modularize the text parsing and utility functions into `utils.js` shared across content script frames and popup environments, clean up the workspace, improve UI/UX styling, and ensure all unit/E2E test suites pass successfully.

### ⭐ LATEST SESSION — Code review + edge-case hardening (done + verified)
- **Parser answer-key bug FIXED (severe)** — `parseOptionLine` over-matches prose: a
  wrapped question line beginning with a lone letter (e.g. the Allen-Bradley address
  `I: the input instruction?`) was swallowed as **option 1**, shifting every
  `answerIndex` by one and exporting the *wrong correct answer*. Fix: a question's
  FIRST option must be labeled `A`/`a`/`1` (or be an unlabeled bullet) —
  `getOptionLabel()` + `isValidFirstOptionLabel()` in `utils.js`. Regression-tested.
- **Markdown answer-line bug FIXED** — detection stripped `**` only at line edges, so
  the real NotebookLM md export form `* **Correct Answer:** Option b (Bakı)` never
  matched `isAnswerLine` → answer silently defaulted to A. Added `stripMdForDetection()`
  (drops leading bullet + ALL bold markers) used by every classifier; the option branch
  now also excludes answer/explanation lines (bulleted answers matched the bullet
  option pattern and were eaten as an extra option).
- **`</script>` injection FIXED** — quiz text containing a literal `</script>` broke the
  exported interactive HTML. `performHTMLExport` now escapes `</` → `<\/` in the
  injected JSON (identical runtime value, cannot terminate the inline script).
- **Currency bug FIXED** — `pdfCleanText` stripped `$` pairs greedily, turning
  "costs $10 and $20" into "costs 10 and 20". Now only unwraps `$…$` that looks like
  math (no spaces, or contains math operators).
- **`node -c` docs bug FIXED** — `node -c a.js b.js` **silently ignores every argument
  after the first** (verified: a syntactically broken 2nd file exits 0). README/CLAUDE
  now use a `for` loop. Anything that "passed" the old command was never checked.
- **UI** — removed the redundant `📊 Quiz` prefix from studio rows (the list only ever
  contains quizzes); rows show just `1 source · 89d ago`. Also removed the `'Quiz'`
  meta fallback in `content.js getStudioItems`.
- **Structure** — `scratch/` → **`tests/`** (+ `tests/fixtures/`), now **tracked in git**
  so the README's test instructions work for anyone cloning (previously `scratch/` was
  gitignored while the README told users to run it). Packaging still excludes tests
  (verified: 639 KB zip, no test files).
- **New suite** — `tests/test_edge_cases.js`, **41 cases**: CRLF, Azerbaijani +
  `Düzgün Cavab`, bulleted/bold/bracket/numeric options, multi-line questions, prose
  false-positives, HTML `<ol>`/entities, LaTeX vs currency vs PLC registers, Unicode &
  emoji filenames, Forms duplicate/empty/out-of-range payloads, `</script>` injection,
  AppData scrape (valid/malformed/missing/Unicode).
- **Refuted during review (do not re-flag):** top-level bindings in `utils.js`/`content.js`
  are all `var`/`function`, so repeated `executeScript` re-injection is safe (no
  "already declared" throw); every `getElementById` id in `popup.js` exists in
  `popup.html`; the template only reads `quizData.questions`/`.title`, both always
  injected; real-template injection verified (not just the mock).
- **Totals** — 7/7 + 30/30 + 41/41 = **78 tests green**; jsdom PDF emits real `%PDF-`.

### Earlier session — Publish-Readiness QA Sweep (done + verified)
- **Manifest hardened for Chrome Web Store review** — removed unused `storage` and
  `activeTab` permissions (nothing referenced them; store review flags unneeded
  permissions) and the unused `drive.file` OAuth scope (`forms.body` alone covers
  form create + batchUpdate). Fixed the description ("Google Studio" → accurate
  NotebookLM wording; descriptive trademark use in the description is fine, the
  extension *name* stays "QuizBridge").
- **Google Forms sign-in UX fixed** — clicking *Create Google Form* while signed out
  used to silently switch to the Settings tab; now it also shows an explanatory toast
  (both studio and single-quiz paths).
- **PDF polish** — button/label text updated ("Download PDF"; it's a true binary PDF,
  not a print dialog); embedded PDF metadata via `doc.setProperties` (title/author/
  creator); every page now gets a "Page X of Y" + date footer.
- **AppData scraper hardened** — `scrapeQuizFromAppData()` (the instant Angular
  `data-app-data` extraction path, which avoids the click-walk AND the quiz-answering
  side effect) now guards missing `answerOptions` and filters malformed questions.
- **Console noise gated** — all diagnostic `console.log`s in `popup.js`/`content.js`
  sit behind a `QB_DEBUG = false` flag (flip to true when debugging frames);
  `console.error` kept. Removed the dead `diagFrame` handler (its Diagnose button was
  gone) and an unchecked `runtime.lastError` warning in the title-refetch callback.
- **UI/UX** — studio-list rows moved from theme-blind inline styles to `.studio-quiz-*`
  CSS classes with a hover state and a `--row-bg` var (light + dark); toasts now stack
  instead of overlapping; footer version reads `chrome.runtime.getManifest().version`
  dynamically (`#versionLabel`); object-URL leak in `triggerBlobDownload` fixed
  (delayed `revokeObjectURL`); combined-export titles join with " & ".
- **Repo restructured for GitHub + store** — added `README.md`, MIT `LICENSE`,
  `package-extension.ps1` (builds `dist/QuizBridge-v<version>.zip` from a strict
  allowlist, refuses if a `client_secret_*.json` is present — verified: 638 KB,
  manifest at zip root); rewrote stale parts of `publishing_guide.md` (single scope,
  packaging script, extension-ID stability note). Deleted `files/`,
  `manual paste files/`, `.agents/`, `scratch/debug.js` (user approved); moved
  `quiz_iframe.html.txt` → `scratch/quiz_iframe_capture.html`; `.gitignore` covers
  `files/` and `dist/`.
- **All checks green** — `node --check` on all JS, manifest JSON valid, 7/7 export
  tests, 30/30 scraper tests, jsdom PDF export (real `%PDF-`, Unicode filename) and
  10/10 Forms-payload/filename checks.
- **Still needs a LIVE browser pass** — reload the unpacked extension (manifest
  permissions changed → Chrome may prompt re-approval; the removed `drive.file` scope
  requires a fresh Google sign-in), then: popup light/dark visual check, one studio
  export, one Forms export.

### Previous session — Global NotebookLM Scrubbing, LaTeX Fixes & CSS Polish (done + verified)
- **Global NotebookLM Scrubbing** — Implemented `sanitizeQuizObject()` and `cleanTextString()` in `utils.js` and hooked them into `runExportProcess()` in `popup.js`. This automatically scrubs the word `"NotebookLM"` (case-insensitive) from all exported titles, questions, options, explanations, and filenames across all formats (HTML, PDF, Markdown, Text, Forms). Collapses any residual spaces before punctuation marks (e.g., `"on ."` -> `"on."`).
- **LaTeX Math Register Error Fix** — Automatically strips TeX math delimiters (`$`, `$$`, `\(`, `\)`, `\[`, `\]`) from blocks containing `#` (e.g. `$#N7:15$` -> `#N7:15`) globally before exporting, preventing browser MathJax/KaTeX parser crashes.
- **Finish Button CSS Polish** — Removed inline background styles from `#finishBtn` in `template_quiz.html` so that disabled states correctly display a solid, neutral gray/dark background instead of overlapping with the active gradient.
- **Unit Export Test Suite Passes** — Run `node tests/test_exports.js` — **all 7/7 test cases pass successfully**.
- **E2E VM Integration Test Suite passes** — Run `node tests/test_interactive_scraper.js` — **all 30/30 test cases pass successfully**.

### How to re-verify without a browser
1. **Unit tests for exports**: `node tests/test_exports.js` (7/7).
2. **E2E integration tests**: `node tests/test_interactive_scraper.js` (30/30).
3. **Edge-case suite**: `node tests/test_edge_cases.js` (41/41) — parser edge cases
   (CRLF, Azerbaijani, markdown, multi-line questions), LaTeX/currency handling,
   Unicode filenames, Forms payload sanitization, AppData scraping, injection safety.
4. **Syntax check** — ⚠️ `node -c a.js b.js` silently ignores every argument after the
   first (verified: a file with a syntax error in 2nd position exits 0). Always loop:
   ```bash
   for f in popup.js content.js background.js utils.js; do node --check "$f" || echo "FAILED: $f"; done
   ```

### What is DONE and VERIFIED (in Node, and in the live extension)
- **Shared Code Modularization** — Duplicated text parsing and cleaning functions in `popup.js` and `content.js` have been successfully consolidated into `utils.js`. `manifest.json` and `popup.html` now load `utils.js` prior to main script files.
- **Robust Text Parsing Enhancements** — Hardened parser rules in `utils.js` to strip leading markdown bold/italic tags (`**`, `*`) from lines before evaluating question/option/answer types. Added Azerbaijani/Turkish localized answer key match (`Düzgün Cavab`).
- **Recursive Nested Option Prefix Cleaning** — Re-implemented `cleanOptionText` to recursively clean multiple nested option prefixes (e.g. `**A.** (A) option` is correctly cleaned to `option`), resolving all prefix-clearing bugs.
- **E2E VM Integration Test Suite Fixed** — Resolved all VM sandbox prototype mismatch bugs in `tests/test_interactive_scraper.js` by checking duck-typed thenables instead of context-isolated `Promise` instances. Updated `MockElement` constructors to correctly instantiate TEXT child nodes. Run it with `node tests/test_interactive_scraper.js` — **all 30/30 test cases pass successfully**.
- **Unit Export Test Suite Passes** — Run `node tests/test_exports.js` — **all 6/6 test cases pass successfully**.
- **Directory and Workspace Cleanup** — Removed all obsolete diagnostic JSON dumps, raw HTML captures, and temporary Cloud secrets from the project root.
- **UI/UX Toast Notifications** — Replaced raw, intrusive browser `alert()` popups in the manual-paste panel, export actions, and OAuth settings with a beautiful, responsive, glassmorphic toast notification component (`showToast` in `popup.js` and `.toast` styles in `styles.css`).
- **Active Status Pulse Indicators** — Added custom glowing pulse animations for the `Active (Studio Mode)` badge in the extension header.

### How to re-verify without a browser
1. **Unit tests for exports**: Run `node tests/test_exports.js` (6/6 passed).
2. **E2E integration tests**: Run `node tests/test_interactive_scraper.js` (30/30 passed).
3. **Syntax check**: Run `node -c popup.js content.js background.js utils.js`.

---

## What this is

**QuizBridge** — a Manifest V3 Chrome extension that extracts AI-generated
quizzes from Google **NotebookLM** and exports them to teacher-friendly formats:
Google Forms (auto-grading), interactive HTML, printable PDF, Markdown, Anki (TSV),
and raw JSON.

There is **no build step and no framework**. It is plain HTML/CSS/JS loaded directly
as an unpacked extension. Do not add a bundler unless explicitly asked.

## How to run / test

**Load the extension:**
1. Open `chrome://extensions`, enable **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Open a notebook on `https://notebooklm.google.com`, then click the toolbar icon.

**Verify changes (the reliable way).** The scraper's text-parsing
and slide traversal functions can be fully exercised in Node
without a browser using the mock test suite. Run the test commands listed in "How to re-verify without a browser".

## Architecture

| File | Role |
|------|------|
| `manifest.json` | MV3 manifest. Permissions, host match for `notebooklm.google.com`, OAuth2 config, content-script + service-worker registration. |
| `content.js` | **Injected into the NotebookLM page.** All DOM scraping + the canonical text parser. Responds to messages: `scrapeQuiz`, `detectStudio`, `exportStudioItems`. |
| `popup.js` | **Extension popup UI logic.** Tab handling, Manual-Paste parsing, all export generators, Google OAuth, Google Forms API calls. |
| `popup.html` / `styles.css` | Popup markup and styling. |
| `background.js` | Service worker. Currently only logs on install — nearly a no-op. |
| `template_quiz.html` | Standalone interactive-quiz template. The HTML exporter injects quiz JSON into it (see below). |
| `icons/` | Toolbar icons (16/48/128). |

**Not part of the shipped extension** (ignored via `.gitignore`): `.agents/`
(agent-orchestration metadata), `tests/` is tracked (dev suites + fixtures) but excluded from the store ZIP, `manual paste files/`
(sample exports), `generated_test_quiz.html`, `PROJECT.md`, `implementation_plan.md`,
`publishing_guide.md`.

## Data flow

```
popup.js  --chrome.tabs.sendMessage-->  content.js (in NotebookLM tab)
   scanActiveTab()                         onMessage listener
     -> {action:'detectStudio'}    ...->   getStudioItems()      -> [{id,title,meta,isQuiz}]
     -> {action:'scrapeQuiz'}      ...->   scrapeNotebookLMQuiz() -> quiz schema
     -> {action:'exportStudioItems', ids}  exportStudioItems(ids) -> [quiz, ...]
```

`scrapeNotebookLMQuiz()` tries sources in priority order: **note editors → chat logs
→ interactive quiz slide → whole-page heuristic**. Each candidate's text goes through
`parseRawQuizText`, except the interactive slide which is scraped structurally by
`scrapeActiveQuizSlide()` (it walks slides by clicking Next/Previous).

## ⚠️ The interactive Quiz runs in a CROSS-ORIGIN IFRAME (this is the big one)

Verified from real DOM captures (`quiz_open.html` / `quiz_answered.html`): when you
open a Studio **Quiz**, NotebookLM renders it as a sandboxed mini-app inside a
**cross-origin iframe**, not in the main page:

```
notebooklm.google.com (top frame — where content.js currently runs)
└─ <artifact-viewer> <app-viewer>
   └─ <iframe sandbox="allow-scripts allow-same-origin allow-forms"
             src="https://<random>.scf.usercontent.goog/notebooklm-apps/shim.html">
      └─ the actual quiz UI (questions, options, answer) lives HERE
```

A content script injected only into `notebooklm.google.com` **cannot read the quiz**
(same-origin policy). The iframe host is `*.scf.usercontent.goog` and the **subdomain
changes every session**, so it must be matched with a wildcard.

### How this is solved (implemented)

1. **Manifest** injects `content.js` into the iframe too:
   - `content_scripts`: `"all_frames": true` and `matches` includes
     `https://*.usercontent.goog/*`.
   - `host_permissions` includes `https://*.usercontent.goog/*`.
2. **`content.js` is frame-aware.** The same file runs in both the top frame and the
   quiz iframe, so each message action is owned by exactly one frame (a non-owner
   returns `false` and stays silent, leaving one responder — no `webNavigation`
   permission needed):
   - `detectStudio`, `openStudioItem` → **top frame** (`IS_TOP_FRAME`).
   - `scrapeInteractiveQuiz`, and `scrapeQuiz` when a quiz is open → **quiz iframe**
     (`frameHasInteractiveQuiz()`).
3. **Export flow** is orchestrated by the popup (only the popup can message both
   frames): for each selected quiz it sends `openStudioItem` (top frame clicks it
   open) then retries `scrapeInteractiveQuiz` (iframe scrapes) — see
   `openAndScrapeStudioQuiz()` in `popup.js`.

### Interactive quiz DOM (inside the iframe) + the answer-reveal side effect

Verified against `quiz_iframe.html`. `scrapeInteractiveQuizFrame()` (in `content.js`,
runs in the iframe) walks the slides using these hooks:

```
.quiz-container > quiz-question > multiple-choice-question
  .question-counter span            -> "1 / 30"
  h1.question-text                  -> the question
  .answer-options button.answer-btn -> options (each: .answer-prefix + .answer-text)
  button.answer-btn.correct         -> the correct option
  .answer-btn .rationale            -> per-option explanation
  .next-btn                         -> advance to the next question
```

⚠️ **NotebookLM hides the correct answer + rationale until an option is picked.** So
the scraper *clicks one option per question* to reveal them (`quizRevealAnswer()`),
then advances. **Side effect: exporting fully answers the quiz** — the user can hit
"Retake" afterwards. There is no answer key in the DOM before answering.

⚠️ **Live-tested parts vs. verified parts.** The DOM *extraction*
(`quizExtractCurrent`, `getStudioItems`) is verified in Node against captured DOM.
The *interaction timing* (synthetic clicks driving Angular, waiting for slide
transitions, and switching between multiple quizzes that share the one iframe) can
only be confirmed in the live extension and may need delay tuning.

### Studio panel DOM (top frame — safe to scrape here)

The Studio list itself IS in the top frame. `getStudioItems()` keys off the verified
structure — do not go back to fuzzy text scanning:

```
<artifact-library-item>            (quizzes / audio / video / flashcards / ...)
<artifact-library-note>            (user notes)
  button.artifact-stretched-button  -> click to open
  mat-icon.artifact-icon (text)     -> TYPE: "quiz" | "sticky_note_2" | "graphic_eq" | ...
  .artifact-title                   -> title
  .artifact-details                 -> "4 sources · 91d ago"
```

Only surface quizzes: `mat-icon.artifact-icon` text === `"quiz"`.

### Canonical quiz schema

Every exporter and the message layer speak this shape:

```js
{
  title: string,
  questions: [
    {
      question: string,
      options: string[],
      answerIndex: number,        // 0-based index into options
      explanation: string,
      optionStyle?: "uppercase" | "lowercase" | "numeric"  // controls A)/a)/1) rendering
    }
  ]
}
```

## 🟢 Shared Parser de-duplication (utils.js)

The text-parsing functions are fully consolidated into `utils.js` (used by both the live scraper in `content.js` and the Manual-Paste tab in `popup.js`). This ensures that the same quiz text parses identically regardless of whether it was scraped or pasted.

Shared functions include: `parseOptionLine`, `isQuestionLine`, `isOptionLine`, `isAnswerLine`, `isExplanationLine`, `cleanQuestionText`, `cleanOptionText`, `extractAnswerLetter`, `finalizeQuestion`, `parseRawQuizText`, `stripHtmlToPlainText`, and `fixMathLatex`.

### Parser rules that are easy to break
- **Option lines are matched before new-question lines** while a question is still
  collecting options (guard: `currentQ.rawAnswer === null`). This is deliberate: an
  option such as `A) Is it Paris?` ends in `?` and would otherwise be misread as a new
  question. The guard releases once an `Answer:` line is seen, so a following `2.`
  correctly starts the next question.
- `parseOptionLine` handles: markdown bold `**A.**`, brackets `[A]`, parens `(A)`,
  dot/paren/colon/dash separators (`A.` `A)` `A:` `A-`), bare `A option`, and plain
  bullets `*`/`-`. NotebookLM commonly emits bulleted lowercase (`* a) …`), so bullet
  handling matters.
- `finalizeQuestion` maps answer letters `A→0 … Z→25` via `charCodeAt`, and numeric
  answers `1→0`. Don't cap it at A–F.

## Export formats (all in `popup.js`)

- **Google Forms** (`performGFormExport`) — creates a quiz form via the Forms REST API
  using an OAuth bearer token, then `batchUpdate` to add student-info fields + graded
  questions. See OAuth caveats below.
- **Interactive HTML** (`performHTMLExport`) — fetches `template_quiz.html` and injects
  the quiz via a regex replacing the `/* {{QUIZ_DATA}} */ { … };` placeholder. If you
  edit the template, keep that placeholder comment and the object's terminating `};`
  intact or injection breaks.
- **PDF** (`performPDFExport`) — generates a true, styled binary PDF file client-side using bundled jsPDF and Unicode DejaVu Sans base64 fonts.
- **Markdown / Plain Text (.txt) / JSON** — Markdown and raw JSON schema builders. Plain Text (.txt) creates a formatted study guide note with indented choice blocks.

## Known issues & setup gotchas

1. **Google Forms sign-in requires the right OAuth client type.**
   `chrome.identity.getAuthToken` only works with a **"Chrome Extension"**-type OAuth
   client whose Application ID equals this extension's ID. The
   `client_secret_*.json` in the repo is an **`"installed"` (Desktop)** client — the
   wrong type — and is not referenced by any code (it's dead weight). To make Forms
   export work:
   - Pin the extension ID by adding a `"key"` to `manifest.json` (or publish it), so
     the ID is stable across reloads.
   - In Google Cloud Console, create an **OAuth client of type "Chrome Extension"**
     with that ID, and put its client_id in `manifest.json`'s `oauth2.client_id`.
   - **Enable the Google Forms API** in the same Cloud project (the code already shows
     a helpful prompt with the activation URL on the `SERVICE_DISABLED` 403).
2. **Do not ship `client_secret_*.json`.** It's confidential and gitignored. Delete it
   from the folder before zipping for the Chrome Web Store, or use a clean build dir.
3. **Scraping is heuristic and brittle.** NotebookLM's DOM is obfuscated and changes
   without notice, so `getStudioItems`/`scrapeActiveQuizSlide` rely on loose patterns
   (roles, class substrings, `X / Y` progress trackers). When automated detection
   breaks, **Manual Paste is the intended reliable fallback** — keep it robust.

## Conventions

- Vanilla ES, no external libraries. Match the existing procedural style and the
  existing comment density.
- Keep `content.js` free of anything that assumes the extension/popup context (it runs
  in the page). Keep Chrome-API and OAuth code in `popup.js`.
- The extension is privacy-first: quiz data stays local except the explicit Google
  Forms export. Don't add network calls or analytics without a clear reason.
