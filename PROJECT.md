# Project: NotebookLM Quiz Scraper Update

## Architecture
- **Chrome Extension Frontend**: `content.js`, `popup.js`, `popup.html`, `manifest.json`.
- **Scraper Module (`content.js`)**: Parses NotebookLM interactive quiz modals and fallback text formats.
- **Verification Module**: `scratch/mock_notebooklm_quiz.html` (DOM mock) and `scratch/test_interactive_scraper.js` (scraper validator).

## Research & Approaches

### 1. NotebookLM Interactive Quiz DOM Structure
From analyzing local mocks and known patterns of Google's web applications:
- **Interactive Slides**: Quiz slides are presented one at a time. The current progress is tracked via a pattern like `X / Y` (e.g., `1 / 28`, `28 / 28`) or `Question X of Y`.
- **Question Text**: Typically contained in a high-level header tag (`H2`, `H3`) or class like `question-title` or `question-text`.
- **Options**: Displayed as clickable cards or lists with role `button`, `radio`, or classes containing `option`. Inside, there may be prefixes (like `A) `, `B) ` or `A. `, `B. `) and the option text.
- **Correct Answers**: Marked when an option is selected or quiz is submitted, indicated by classes like `correct`, `is-correct`, `selected-correct`, or `aria-checked="true"`.
- **Explanation**: Appears in a feedback box after submission, often containing headers like `Explanation` or class `explanation`.

### 2. Scraping Strategies
- **Approach A: Static Active Slide Scrape (Current Heuristics)**:
  - Scrapes only the active slide.
  - *Pros*: Simple, fast, no UI interaction needed.
  - *Cons*: Only gets 1 question at a time; fails to extract the entire quiz.
- **Approach B: Automated Multi-Slide Traversal (Recommended)**:
  - Programmatically navigates through the quiz slides by clicking the "Next" button.
  - Scrapes each slide incrementally, caching questions in an array.
  - Detects completion when the slide tracker `X` reaches `Y` (e.g., `28 / 28`) or when the "Next" button is disabled/results screen is shown.
  - *Pros*: Captures the entire multi-slide quiz automatically.
  - *Cons*: Requires brief delays to let DOM update between clicks.
- **Approach C: Text Parsing Fallback (R2)**:
  - Used when the user manually pastes raw quiz text or the extension falls back to scraping plain text notes/chat logs.
  - Needs to support dot format (`A. `, `B. `) and parentheses format (`A) `, `B) `).

### 3. Step-by-Step Implementation Plan
1. **Research & Definition**: Create a comprehensive DOM representation in `scratch/mock_notebooklm_quiz.html` that features:
   - Slide structure showing `X / Y` tracker.
   - Question text, multiple options with `.correct` class or aria attributes.
   - "Next" navigation button.
   - Text block containing dot-formatted options (`A. Option 1`) to test fallback regex.
2. **E2E Test Creation**: Create `scratch/test_interactive_scraper.js` to simulate the scraping traversal using a mock DOM environment, asserting correct extraction of title, questions, options, correct answers, and explanations.
3. **Scraper Code Update (`content.js`)**:
   - Update `scrapeActiveQuizSlide()` to handle the multi-slide traversal if multiple slides are detected, or return the single active slide if only one.
   - Support `X / Y` tracker format in slide detection regex.
   - Enhance option prefix regex inside `parseRawQuizText()` and `cleanOptionText()` to support dots (e.g., `/^[A-F][\)\.\:\-\s]\s*/i`).
4. **Validation**: Run the tests and perform Forensic Audit.

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| 1 | E2E Testing Track | Create opaque-box E2E test suite: mock DOM + test runner | None | IN_PROGRESS |
| 2 | Implementation Track | Modify content.js to scrape interactive slides & parse dots | None | IN_PROGRESS |
| 3 | Final Integration & Audit | E2E test verification + forensic audit + adversarial hardening | M1, M2 | PLANNED |

## Interface Contracts
### content.js ↔ popup.js (via Chrome messaging)
- Action: `scrapeQuiz`
  - Response: `{ success: true, quiz: { title: string, questions: Array<{ question: string, options: Array<string>, answerIndex: number, explanation: string }> } }`
- Action: `detectStudio`
  - Response: `{ success: true, items: Array<{ id: number, title: string, meta: string, isQuiz: boolean }> }`
- Action: `exportStudioItems`
  - Request payload: `{ ids: Array<number> }`
  - Response: `{ success: true, quizzes: Array<quizSchema> }`

## Code Layout
- `content.js` - Main extension content script containing the scraper logic.
- `popup.js` / `popup.html` - Extension popup UI and message dispatcher.
- `scratch/` - Target folder for mock HTML and test script.
- `.agents/` - Coordination and metadata folder.
