# QuizBridge AI Development & Learnings History

This document serves as a persistent memory and learnings transfer document for developers and AI agents working on the **QuizBridge** project. Read this to avoid repeating past mistakes or breaking resolved features during future updates.

---

## 1. The LaTeX Math Delimiter & PLC Hash Bug
### The Issue:
In technical quizzes (such as PLC programming), questions commonly reference memory addresses like `$#N7:15$`. 
- The raw text contains `$#N7:15$`, `$10$`, etc.
- Markdown parsers and browser math engines (MathJax/KaTeX) treat `$...$` as math blocks.
- KaTeX/MathJax compilation of `#` inside math blocks crashes with:
  `ParseError: KaTeX parse error: Expected 'EOF', got '#'` or `You can't use 'macro parameter character #' in math mode`.
- Escaping `#` as `\#` inside math mode *still* crashes KaTeX strict modes.

### The Solution:
PLC variables (like `#N7:15`) are not actual math formulas and should not be typeset by the TeX engine.
- **Rule**: If a LaTeX/math block (delimited by `\(...\)`, `\[...\]`, `$..$`, `$$..$$`) contains a `#` character, we **strip the math delimiters entirely**, rendering it as plain text (e.g. `calculation, such as #N7:15 with...`).
- This completely avoids feeding PLC variables to the TeX compiler, resolving both HTML and Markdown rendering crashes.
- Shared logic implementation is in `fixMathLatex()` inside `utils.js`.

---

## 2. Filename Slicing & "No Quiz" Truncation
### The Issue:
When downloading quizzes, the filename was generated with the text `_-_No_Quiz.pdf` instead of the descriptive title.
- **Root Cause**: The `sanitizeTitle()` function used `.slice(0, 60)` to restrict filename lengths.
- When exporting a quiz named `"Allen-Bradley PLC Indirect and Indexed Addressing Modes - Note"`, the string length was 64 characters.
- Slicing at exactly 60 characters cut the word `Note` into `No`.
- The filename builder then appended `_Quiz`, resulting in `..._Modes_-_No_Quiz.pdf` (which looked like "No Quiz").

### The Solution:
- Increased the filename slice limit from 60 to 120 characters in `sanitizeTitle()` inside `popup.js`.
- Modern filesystems support up to 255 characters, so 120 is extremely safe and prevents truncating words at the end of descriptive titles.

---

## 3. Parser De-duplication (Scraped vs. Pasted Sync)
### The Issue:
In early versions, the raw text parsing regexes were duplicated in `content.js` (for scraping) and `popup.js` (for manual copy-paste).
- When a bug was fixed in one parser, the other was forgotten, causing mismatch bugs (e.g. paste worked but scraper failed, or vice versa).
- Parsing was extremely fragile to Azerbaijani/Turkish letter casings and markdown syntax.

### The Solution:
- Consolidated all parser hooks into a single [utils.js](file:///C:/Users/avaza/Documents/antigravity/zealous-fermi/utils.js).
- `utils.js` is loaded prior to main files in both environments.
- Azerbaijani/Turkish answer prefixes like `Düzgün Cavab:` are normalized using uppercase matches.
- All markdown tags (`**`, `*`) are stripped from lines before type matching.

---

## 4. Interactive Quiz Grid Navigation & Button States
### The Issue:
When students navigate the interactive quiz, they need an exam-like visual dashboard rather than a simple stats page.
- Need a clickable grid of circular question buttons.
- Must support **four states**:
  - **Grey (Boz)**: Unanswered (no option selected).
  - **Yellow (Sarı)**: Option selected but not yet submitted.
  - **Green (Yaşıl)**: Submitted and correct.
  - **Red (Qırmızı)**: Submitted and incorrect.
- **Free Navigation**: Users must be allowed to click navigation badges to jump to any question index freely without being blocked by unsubmitted answers.
- **Finish Button Behavior**:
  - The "Finish Quiz" button should only appear when the user is on the very last question (`currentQuestionIndex === totalQuestions - 1`).
  - It must remain disabled until all questions in the quiz have been successfully submitted (`isSubmitted: true`).
  - Disabled states must use premium slate/grey colors to look high-end rather than default browser styling.

### The Solution:
- Formatted status badge CSS rules and color hierarchies in `template_quiz.html`.
- Controlled the display property of `#finishBtn` dynamically in `loadQuestion()`.
- Wired `ArrowLeft` / `ArrowRight` event listeners to previous/next navigation.

---

## 5. Google OAuth & Silent Settings Redirection
### The Issue:
If the user was not authenticated, clicking "Create Google Form" popped up multiple confirm boxes or crashed quietly.

### The Solution:
- The popup now instantly detects authentication status and silently shifts the user to the Settings tab with a clean toast alert explaining they need to authenticate.
- Kept the Google Forms API configuration client-side and secure.

---

## 6. Global NotebookLM Scrubbing & Punctuation Spacing
### The Issue:
Although defaults like `"NotebookLM Quiz"` were changed to `"Active Quiz"`, raw scraped data from the top frame library sidebar or Angular AppData contained literal strings containing `"NotebookLM"` (e.g. `"Allen-Bradley PLC Indirect and Indexed Addressing Modes - NotebookLM Quiz"`). When exported, the word `"NotebookLM"` leaked into filenames and file contents.
Furthermore, replacing the word `"NotebookLM"` left double spaces or loose punctuation spaces (e.g. `"on NotebookLM."` -> `"on ."`).

### The Solution:
- Added a structural sanitization wrapper `sanitizeQuizObject()` in `utils.js` that cleans all quiz titles, question texts, choices, and rationales.
- Intercepted all format exports inside `runExportProcess()` in `popup.js` to run the wrapper.
- Added punctuation spacing collapses inside `cleanTextString()` (`cleaned.replace(/\s+([.,?!;])/g, '$1')`) to cleanly join words with trailing punctuation.

---

## 7. CSS Specifity & HTML Inline Style Priority Overrides
### The Issue:
In `template_quiz.html`, the disabled `#finishBtn` button rendered a purple gradient background with dark gray text, making it look very messy.
- **Root Cause**: The HTML element possessed an inline style: `style="background: linear-gradient(...);"`.
- Inline styles possess higher specificity/priority than CSS stylesheet selectors like `#finishBtn:disabled`.
- The browser kept rendering the active background gradient even though the button was disabled.

### The Solution:
- Completely removed the inline background style from the HTML tag.
- Placed the violet-to-indigo gradient background within the stylesheet's `#finishBtn` rule so that when the button is disabled, the browser correctly falls back to `#finishBtn:disabled` styling.
