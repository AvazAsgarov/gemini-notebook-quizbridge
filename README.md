<div align="center">

<img src="assets/icons/icon128.png" alt="QuizBridge logo" width="88" height="88">

# QuizBridge

### Get your quizzes *out* of Gemini Notebook.

A privacy-first Chrome extension that turns **Gemini Notebook** (formerly NotebookLM) Studio quizzes into **auto-graded Google Forms**, **interactive HTML**, **real PDFs**, **Markdown**, **plain text**, and **JSON** — in one click.

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)](manifest.json)
[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-coming_soon-lightgrey?logo=googlechrome&logoColor=white)](#-installation)
[![Tests](https://img.shields.io/badge/tests-82_passing-brightgreen)](#-testing--verification)
[![Dependencies](https://img.shields.io/badge/runtime_deps-0-success)](#-how-it-works)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

<img src="docs/demo-original.gif" alt="QuizBridge demo — detecting Studio quizzes and exporting them" width="100%">

</div>

---

## 💡 Why QuizBridge?

Gemini Notebook generates excellent quizzes from your sources — but they're **trapped inside the app**. There's no export button. You can't hand a quiz to a class, print it, or turn it into a graded form.

QuizBridge bridges that gap: it reads the quiz Gemini Notebook already made for you, **including the correct answers and explanations**, and gives it back to you in whatever format you actually need.

## ✨ Features

| Export | What you get |
|---|---|
| 📋 **Google Forms** | A real **auto-grading** quiz in your Drive — correct answers, per-question feedback, and optional Name/Email/Class fields |
| 🌐 **Interactive HTML** | A self-contained offline quiz app: question grid, live scoring, explanations, keyboard shortcuts, dark mode |
| 📄 **PDF** | A **true binary PDF** (not a print dialog) with a student header, optional answer key, and page numbers |
| 📝 **Markdown / Text** | Clean study-guide documents |
| 🔧 **JSON** | The raw quiz schema for developers |

**Also:**

- 📦 **Bulk export** — select multiple Studio quizzes; download separately or merged into one.
- ✍️ **Manual Paste fallback** — if Google changes the page structure, paste the quiz text instead. Handles `A)`, `A.`, `[A]`, `**A.**`, bullets, numeric options, multi-line questions, and English/Azerbaijani/Turkish answer keys.
- 🧮 **LaTeX-aware** — real math survives; PLC-style registers like `$#N7:15$` are protected from math renderers that would otherwise crash on `#`.
- 🌍 **Full Unicode** — Azerbaijani/Turkish (`ə ğ ı ş`) render correctly, including in PDFs and filenames.
- 🏷️ **Descriptive filenames** — exports land as `PLC_Fundamentals_Quiz.pdf`, not `download (3).pdf`.
- 🔒 **Privacy-first** — everything runs locally; zero analytics, zero servers.

---

## 📸 Screenshots

### The extension
<div align="center">
  <img src="docs/popup.png" alt="QuizBridge popup showing Studio Mode and export options" width="380">
</div>

The popup detects your notebook and switches to **Studio Mode**, listing every quiz it finds. Pick your fields, pick a format, done.

### Google Forms — auto-graded, ready to send
<div align="center">
  <img src="docs/export-google-forms.png" alt="Exported Google Form with graded multiple-choice questions" width="100%">
</div>

A genuine Google Form in your Drive: every question required, radio options intact, **Total points** wired up automatically. Share the link and Google grades it for you.

### Interactive HTML — a self-contained quiz app
<div align="center">
  <img src="docs/export-interactive-html.png" alt="Interactive HTML quiz with question grid and progress bar" width="100%">
</div>

One `.html` file, no internet needed. Jump between questions with the grid, submit answers, see explanations and your score. Includes a dark-mode toggle.

### PDF — a real printable test
<div align="center">
  <img src="docs/export-pdf.png" alt="Exported PDF quiz with student header and multiple-choice questions" width="100%">
</div>

An actual `.pdf` binary with a **Name / Date / Class** header, clean option layout, page numbers, and an optional answer key on its own page.

---

## 🚀 Installation

> **Chrome Web Store:** coming soon. For now, load it unpacked — it takes a minute.

1. **Get the code:**
   ```bash
   git clone https://github.com/AvazAsgarov/gemini-notebook-quizbridge.git
   ```
2. Open **`chrome://extensions/`** in Chrome.
3. Toggle **Developer mode** (top-right).
4. Click **Load unpacked** and select the project folder (the one containing `manifest.json`).
5. Pin QuizBridge from the puzzle-piece menu.

Open a notebook at [notebooklm.google.com](https://notebooklm.google.com), click the icon, and your quizzes appear.

> PDF, HTML, Markdown, Text, and JSON exports work immediately. **Google Forms** needs a one-time OAuth setup ↓

## ⚙️ Google Forms setup (optional)

Creating Forms in *your* Drive requires *your own* OAuth client — it's free:

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Forms API**.
2. Configure the **OAuth consent screen**, adding only the scope `.../auth/forms.body`.
   > QuizBridge requests **one scope** by design — it never asks for general Drive access.
3. Create an **OAuth Client ID** → type **Chrome Extension** → paste your extension's ID.
4. Put the client ID into `manifest.json` under `oauth2.client_id`, then reload the extension.

📖 Full walkthrough, including pinning a stable extension ID: **[docs/publishing-guide.md](docs/publishing-guide.md)**

---

## 🔍 How it works

The interesting part: **the quiz isn't in the page.** Gemini Notebook renders it inside a sandboxed **cross-origin iframe** (`*.usercontent.goog`), which a normal content script cannot read. QuizBridge injects into both frames and lets the popup orchestrate them.

```mermaid
flowchart TD
    A["🧩 Popup<br/>popup.js"]
    B["📄 Top frame<br/>notebooklm.google.com"]
    C["🔒 Quiz iframe<br/>usercontent.goog<br/>cross-origin"]
    D["📋 Google Forms"]
    E["🌐 Interactive HTML"]
    F["📄 PDF"]
    G["📝 MD / TXT / JSON"]

    A -->|"1 · detectStudio"| B
    B -->|"2 · quiz list"| A
    A -->|"3 · openStudioItem"| B
    B -->|"4 · clicks the quiz open"| C
    A -->|"5 · scrapeInteractiveQuiz"| C
    C -->|"6 · quiz + answers"| A
    A -->|"7 · sanitize + export"| D
    A --> E
    A --> F
    A --> G

    style A fill:#4f46e5,color:#fff,stroke:none
    style B fill:#64748b,color:#fff,stroke:none
    style C fill:#7c3aed,color:#fff,stroke:none
```

**Two ways the quiz gets read:**

| Path | How | Speed |
|---|---|---|
| **AppData** (preferred) | Reads the whole quiz — questions, answers, rationales — straight from the app's embedded data | ⚡ Instant, no side effects |
| **Slide walk** (fallback) | Reveals each answer and steps through the slides | 🐢 Slower; leaves the quiz answered (just hit **Retake**) |

Every export is passed through a sanitizer that strips product branding and repairs LaTeX before it reaches your file.

### Project structure

```
gemini-notebook-quizbridge/
├── manifest.json                   # MV3 config — must stay at the root (Chrome requirement)
│
├── src/                            # ── Extension source ──
│   ├── background.js               # Service worker
│   ├── content.js                  # Injected into BOTH frames: Studio detection + quiz scraping
│   ├── utils.js                    # Shared parser & sanitizer (used by popup AND content)
│   ├── popup/
│   │   ├── popup.html              # Popup markup
│   │   ├── popup.js                # UI, export generators, Forms API, cross-frame orchestration
│   │   └── popup.css               # Popup styling (light + dark)
│   └── templates/
│       └── quiz-template.html      # Template injected for the interactive HTML export
│
├── assets/icons/                   # Toolbar icons (16 / 48 / 128)
├── lib/                            # Bundled jsPDF + Unicode font — no CDN at runtime
│
├── tests/                          # ── Verification (not shipped) ──
│   ├── test_exports.js             # Export & sanitization logic
│   ├── test_interactive_scraper.js # E2E scraper vs. a mock DOM
│   ├── test_edge_cases.js          # Parsing, LaTeX, Unicode, Forms payloads, injection safety
│   └── fixtures/                   # Captured DOM used by the suites
│
├── docs/                           # Screenshots, demo, publishing guide
└── scripts/
    └── package-extension.ps1       # Builds a clean Web Store ZIP (src + assets + lib only)
```

> Only `manifest.json`, `src/`, `assets/`, and `lib/` are packaged into the published extension — `tests/`, `docs/`, and `scripts/` stay in the repo.

---

## 🛠️ Testing & Verification

**82 tests**, no browser and no dependencies required:

```bash
node tests/test_exports.js             # 7  — export & sanitization logic
node tests/test_interactive_scraper.js # 30 — E2E scraper vs. a mock DOM
node tests/test_edge_cases.js          # 45 — parsing, LaTeX, Unicode, Forms payloads, injection safety
```

Syntax check — note `node -c` **silently ignores every argument after the first**, so loop:

```bash
for f in src/*.js src/popup/popup.js; do node --check "$f" || echo "FAILED: $f"; done
```

Package for the Chrome Web Store (allowlist-based; refuses to run if a credential file is present):

```powershell
powershell -ExecutionPolicy Bypass -File .\package-extension.ps1
```

---

## 🔒 Privacy

All parsing, sanitization, and file generation happen **locally in your browser**. No quiz data touches any server — the single exception is the **Google Forms** export, which sends the quiz directly to Google's official Forms API using your own account, only when you click that button.

No analytics. No tracking. No third-party servers. [Read the code](src/popup/popup.js).

## 🤝 Contributing

Issues and pull requests are welcome. Please run the three test suites before opening a PR — and if you touch the parser, add a case to `tests/test_edge_cases.js`.

## 📬 Contact

**Avaz Asgarov** — [LinkedIn](https://www.linkedin.com/in/avaz-asgarov) · [GitHub](https://github.com/AvazAsgarov)

## 📄 License

[MIT](LICENSE) © Avaz Asgarov

---

<div align="center">
  <small style="display: block; line-height: 1.6; color: #64748b; margin-top: 2rem;">
    QuizBridge is an independent project, not affiliated with or endorsed by Google.<br>
    Gemini, Gemini Notebook, and NotebookLM are trademarks of Google LLC.<br>
    Scraping selectors may need updates when the UI changes — <strong>Manual Paste always works.</strong>
  </small>
</div>
