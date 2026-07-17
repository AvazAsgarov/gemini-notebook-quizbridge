// tests/test_edge_cases.js
// Edge-case battery for QuizBridge: manual-paste parsing, NotebookLM AppData
// scraping, LaTeX/math handling, special characters, filenames, Forms payloads,
// and export-injection safety. Dependency-free: run with `node tests/test_edge_cases.js`.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

console.log("=============================================================");
console.log("QuizBridge Edge-Case Test Suite");
console.log("=============================================================\n");

// ---- Load utils.js into this scope ----
eval(fs.readFileSync(path.resolve(__dirname, '../src/utils.js'), 'utf8'));

// ---- Extract standalone functions from popup.js ----
const popupJsCode = fs.readFileSync(path.resolve(__dirname, '../src/popup/popup.js'), 'utf8');
function extractFunctionBody(code, funcName) {
  const regex = new RegExp(`(?:async\\s+)?function\\s+${funcName}\\s*\\(([^)]*)\\)\\s*\\{`, 'g');
  const match = regex.exec(code);
  if (!match) throw new Error(`Could not find function: ${funcName}`);
  const startIndex = match.index + match[0].length - 1;
  let braceCount = 1, endIndex = startIndex + 1;
  while (braceCount > 0 && endIndex < code.length) {
    if (code[endIndex] === '{') braceCount++;
    else if (code[endIndex] === '}') braceCount--;
    endIndex++;
  }
  return new Function(match[1], code.substring(startIndex + 1, endIndex - 1));
}
global.sanitizeTitle = extractFunctionBody(popupJsCode, 'sanitizeTitle');
global.quizFileName = extractFunctionBody(popupJsCode, 'quizFileName');
global.buildGradedChoiceItem = extractFunctionBody(popupJsCode, 'buildGradedChoiceItem');
global.pdfCleanText = extractFunctionBody(popupJsCode, 'pdfCleanText');
global.getPrefixMapping = extractFunctionBody(popupJsCode, 'getPrefixMapping');

let testCount = 0, passedCount = 0;
function runTest(name, fn) {
  testCount++;
  try { fn(); passedCount++; console.log(`[PASS] ${name}`); }
  catch (e) { console.error(`[FAIL] ${name}: ${e.message}`); }
}

// ================= A. MANUAL-PASTE PARSER EDGE CASES =================

runTest("Parser: Windows CRLF line endings", () => {
  const r = parseRawQuizText("My Quiz\r\n1. What is 2+2?\r\nA) Three\r\nB) Four\r\nAnswer: B\r\n");
  assert.strictEqual(r.questions.length, 1);
  assert.deepStrictEqual(r.questions[0].options, ["Three", "Four"]);
  assert.strictEqual(r.questions[0].answerIndex, 1);
});

runTest("Parser: Azerbaijani text + 'Düzgün Cavab' answer key", () => {
  const r = parseRawQuizText("Paytaxt testi\n1. Azərbaycanın paytaxtı haradır?\na) Gəncə\nb) Bakı\nc) Sumqayıt\nDüzgün Cavab: b\nİzah: Bakı paytaxtdır.");
  assert.strictEqual(r.questions[0].answerIndex, 1);
  assert.strictEqual(r.questions[0].options[1], "Bakı");
  assert.strictEqual(r.questions[0].explanation, "Bakı paytaxtdır.");
});

runTest("Parser: bulleted lowercase options (* a) — NotebookLM markdown style", () => {
  const r = parseRawQuizText("Quiz\n1. Pick one?\n* a) First\n* b) Second\nCorrect Answer: Option b");
  assert.deepStrictEqual(r.questions[0].options, ["First", "Second"]);
  assert.strictEqual(r.questions[0].answerIndex, 1);
  assert.strictEqual(r.questions[0].optionStyle, "lowercase");
});

runTest("Parser: markdown bold options (**A.**) and bold answer line", () => {
  const r = parseRawQuizText("Quiz\nWhich is prime?\n**A.** Four\n**B.** Seven\n**Correct Answer:** Option B");
  assert.deepStrictEqual(r.questions[0].options, ["Four", "Seven"]);
  assert.strictEqual(r.questions[0].answerIndex, 1);
});

runTest("Parser: real NotebookLM md export format (* **Correct Answer:** Option b (Bakı))", () => {
  const r = parseRawQuizText([
    "# Manual Pasted Quiz",
    "### 1. Azərbaycan Respublikasının paytaxtı hansıdır?",
    "* a) Gəncə",
    "* b) Bakı",
    "* c) Sumqayıt",
    "* **Correct Answer:** Option b (Bakı)",
    "* **Explanation:** Bakı Azərbaycanın paytaxtıdır."
  ].join("\n"));
  assert.strictEqual(r.questions.length, 1);
  assert.strictEqual(r.questions[0].answerIndex, 1, "bold+bulleted answer line must resolve to b");
  assert.ok(r.questions[0].explanation.includes("paytaxtıdır"));
});

runTest("Parser: prose line starting with a lone letter is NOT stolen as option 1 (PLC 'I:' address)", () => {
  const r = parseRawQuizText("Quiz\n1. In ladder logic, what does the following do\nI: the input instruction?\nA) Reads\nB) Writes\nAnswer: A");
  assert.deepStrictEqual(r.questions[0].options, ["Reads", "Writes"], "prose must not become an option");
  assert.strictEqual(r.questions[0].answerIndex, 0);
  assert.strictEqual(r.questions[0].options[r.questions[0].answerIndex], "Reads", "answer key must not shift");
});

runTest("Parser: first option must be labeled A/a/1 — stray 'B)' before any option is not option 1", () => {
  const r = parseRawQuizText("Quiz\nWhat is it?\nB) stray line\nA) First\nB) Second\nAnswer: B");
  assert.strictEqual(r.questions[0].options[0], "First");
  assert.strictEqual(r.questions[0].answerIndex, 1);
});

runTest("Parser: unlabeled bullet lists still accepted as options", () => {
  const r = parseRawQuizText("Quiz\nPick one?\n* Bullet one\n* Bullet two\nAnswer: B");
  assert.deepStrictEqual(r.questions[0].options, ["Bullet one", "Bullet two"]);
  assert.strictEqual(r.questions[0].answerIndex, 1);
});

runTest("Parser: multi-line (wrapped) question merges into one", () => {
  const r = parseRawQuizText("Physics\n1. A very long question that wraps\nacross two lines and ends here?\nA) Yes\nB) No\nAnswer: A");
  assert.strictEqual(r.questions.length, 1);
  assert.ok(r.questions[0].question.includes("wraps across two lines"));
});

runTest("Parser: option ending in '?' is not misread as a new question", () => {
  const r = parseRawQuizText("Test\nIs this a test?\nA) Maybe?\nB) No way\nAnswer: A");
  assert.strictEqual(r.questions.length, 1);
  assert.strictEqual(r.questions[0].options[0], "Maybe?");
});

runTest("Parser: numeric options with numeric answer", () => {
  const r = parseRawQuizText("Quiz\nWhich is prime?\n1) Four\n2) Seven\nAnswer: 2");
  assert.strictEqual(r.questions[0].answerIndex, 1);
  assert.strictEqual(r.questions[0].optionStyle, "numeric");
});

runTest("Parser: 10 numeric options, answer index 10", () => {
  let text = "Big Quiz\nPick the tenth?\n";
  for (let i = 1; i <= 10; i++) text += `${i}) Option number ${i}\n`;
  text += "Answer: 10";
  const r = parseRawQuizText(text);
  assert.strictEqual(r.questions[0].options.length, 10);
  assert.strictEqual(r.questions[0].answerIndex, 9);
});

runTest("Parser: HTML <ol><li> input converts to lettered options", () => {
  const r = parseRawQuizText("<p>Boiling point?</p><ol><li>90C</li><li>100C</li></ol><p>Answer: B</p>");
  assert.deepStrictEqual(r.questions[0].options, ["90C", "100C"]);
  assert.strictEqual(r.questions[0].answerIndex, 1);
});

runTest("Parser: HTML entities are decoded (&amp; &lt; &quot;)", () => {
  const r = parseRawQuizText("<p>Which gate outputs 1 only when A &amp; B are 1?</p><ol><li>AND</li><li>OR</li></ol><p>Answer: A</p>");
  assert.ok(r.questions[0].question.includes("A & B"));
});

runTest("Parser: empty / whitespace / garbage input yields 0 questions without throwing", () => {
  assert.strictEqual(parseRawQuizText("").questions.length, 0);
  assert.strictEqual(parseRawQuizText("   \n \t \n").questions.length, 0);
  assert.strictEqual(parseRawQuizText("no quiz here just prose text").questions.length, 0);
});

runTest("Parser: LaTeX math preserved; PLC register delimiters stripped (via finalizeQuestion)", () => {
  const r = parseRawQuizText("Math Quiz\n1. Solve $x^2 + 1 = 5$?\nA) $x = 2$\nB) Register $#N7:15$\nAnswer: A");
  assert.ok(r.questions[0].question.includes("$x^2 + 1 = 5$"), "real math keeps delimiters");
  assert.ok(r.questions[0].options[1].includes("#N7:15"), "register content kept");
  assert.ok(!r.questions[0].options[1].includes("$#N7:15$"), "register delimiters stripped");
});

runTest("Parser: multi-line explanation joins lines after answer", () => {
  const r = parseRawQuizText("Quiz\n1. Why?\nA) X\nB) Y\nAnswer: A\nExplanation: Line one.\nLine two continues.");
  assert.ok(r.questions[0].explanation.includes("Line one."));
  assert.ok(r.questions[0].explanation.includes("Line two continues."));
});

runTest("Parser: two questions split correctly after answer line releases the guard", () => {
  const r = parseRawQuizText("Quiz\n1. First?\nA) a1\nB) b1\nAnswer: A\n2. Second?\nA) a2\nB) b2\nAnswer: B");
  assert.strictEqual(r.questions.length, 2);
  assert.strictEqual(r.questions[1].answerIndex, 1);
});

// ================= B. SANITIZER / NotebookLM SCRUB =================

runTest("Sanitizer: 'NotebookLM' scrubbed + punctuation spacing collapsed", () => {
  const q = sanitizeQuizObject({ title: "PLC - NotebookLM Quiz", questions: [{ question: "Made on NotebookLM .", options: ["a NotebookLM b", "c"], answerIndex: 0, explanation: "By NotebookLM." }] });
  assert.strictEqual(q.title, "PLC - Quiz");
  assert.strictEqual(q.questions[0].question, "Made on.");
  assert.strictEqual(q.questions[0].options[0], "a b");
});

runTest("Sanitizer: new 'Gemini Notebook' branding scrubbed (renamed from NotebookLM 2026-07-16)", () => {
  const q = sanitizeQuizObject({
    title: "PLC Basics - Gemini Notebook Quiz",
    questions: [{ question: "Made in Gemini Notebook .", options: ["a", "b"], answerIndex: 0, explanation: "Built with gemini notebook." }]
  });
  assert.strictEqual(q.title, "PLC Basics - Quiz");
  assert.strictEqual(q.questions[0].question, "Made in.");
  assert.strictEqual(q.questions[0].explanation, "Built with.");
});

runTest("Sanitizer: both old and new branding scrubbed in one string", () => {
  assert.strictEqual(cleanTextString("Exported from NotebookLM and Gemini Notebook today"), "Exported from and today");
});

runTest("Sanitizer: bare 'Gemini' is NOT scrubbed (would corrupt real content)", () => {
  assert.strictEqual(cleanTextString("Which model is Gemini 2.5 Pro?"), "Which model is Gemini 2.5 Pro?");
});

runTest("Sanitizer: live '- Gemini Note' title suffix scrubbed (observed in a real export)", () => {
  // Real title seen in a produced Google Form; the product appends its own suffix.
  assert.strictEqual(
    cleanTextString("Allen-Bradley PLC Indirect and Indexed Addressing Modes - Gemini Note"),
    "Allen-Bradley PLC Indirect and Indexed Addressing Modes"
  );
  assert.strictEqual(cleanTextString("My Quiz - Gemini Notes"), "My Quiz");
  assert.strictEqual(cleanTextString("My Quiz - Gemini Notebooks"), "My Quiz");
});

runTest("Sanitizer: empty/undefined title falls back to 'Quiz'", () => {
  assert.strictEqual(sanitizeQuizObject({ title: "", questions: [] }).title, "Quiz");
  assert.strictEqual(sanitizeQuizObject({ questions: [] }).title, "Quiz");
});

runTest("Sanitizer: fixMathLatex strips only #-containing math blocks", () => {
  const s = cleanTextString("Use $#N7:0$ then add $5 + x$ measured.");
  assert.ok(s.includes("#N7:0"));
  assert.ok(!s.includes("$#N7:0$"));
  assert.ok(s.includes("$5 + x$"), "normal math untouched");
});

// ================= C. FILENAMES =================

runTest("Filename: illegal characters become underscores, unicode kept", () => {
  assert.strictEqual(quizFileName('Bakı/Test:*?', '', 'md'), 'Bakı_Test_Quiz.md');
});

runTest("Filename: 64-char title survives (no mid-word truncation at 60)", () => {
  const t = "Allen-Bradley PLC Indirect and Indexed Addressing Modes - Note";
  const f = quizFileName(t, '', 'pdf');
  assert.ok(f.includes("Note"), `should keep 'Note', got ${f}`);
  assert.ok(!f.includes("No_Quiz"), "must not produce the old No_Quiz artifact");
});

runTest("Filename: title already containing 'quiz' doesn't get double suffix", () => {
  assert.strictEqual(quizFileName('PLC Quiz', '', 'pdf'), 'PLC_Quiz.pdf');
});

runTest("Filename: emoji-only / symbol-only title falls back to Quiz", () => {
  const f = quizFileName('📊📊📊', '', 'json');
  assert.strictEqual(f, 'Quiz.json');
});

// ================= D. GOOGLE FORMS PAYLOAD =================

runTest("GForm: duplicate options de-duplicated, correct answer preserved", () => {
  const item = buildGradedChoiceItem({ question: "Q", options: ["Same", "Same", "Other"], answerIndex: 2 }, 0);
  const vals = item.createItem.item.questionItem.question.choiceQuestion.options.map(o => o.value);
  assert.strictEqual(new Set(vals).size, vals.length);
  assert.strictEqual(item.createItem.item.questionItem.question.grading.correctAnswers.answers[0].value, "Other");
});

runTest("GForm: out-of-range answerIndex clamps instead of crashing", () => {
  const item = buildGradedChoiceItem({ question: "Q", options: ["a", "b"], answerIndex: 99 }, 0);
  assert.strictEqual(item.createItem.item.questionItem.question.grading.correctAnswers.answers[0].value, "b");
});

runTest("GForm: numeric / non-string option values coerced to strings", () => {
  const item = buildGradedChoiceItem({ question: "Q", options: [1200, 700], answerIndex: 0 }, 0);
  const vals = item.createItem.item.questionItem.question.choiceQuestion.options.map(o => o.value);
  assert.deepStrictEqual(vals, ["1200", "700"]);
});

runTest("GForm: whitespace-only question is skipped (returns null)", () => {
  assert.strictEqual(buildGradedChoiceItem({ question: "  \t ", options: ["a", "b"] }, 0), null);
});

// ================= E. EXPORT INJECTION SAFETY =================

runTest("HTML export: literal </script> in quiz text cannot break the file", () => {
  const payload = { title: "T", questions: [{ question: "What does </script> mean?", options: ["a", "b"], answerIndex: 0 }] };
  const safeJson = JSON.stringify(payload, null, 2).replace(/<\//g, '<\\/');
  assert.ok(!safeJson.includes("</script>"), "no raw closing tag in embedded JSON");
  assert.strictEqual(JSON.parse(safeJson).questions[0].question, "What does </script> mean?", "runtime value unchanged");
});

runTest("HTML export: $-heavy content survives the template replacer", () => {
  const mockTemplate = "const quizData = /* {{QUIZ_DATA}} */ {\n  title: \"S\"\n};\n";
  const payload = { title: "L", questions: [{ question: "OR: $1|1=1$, $0|0=0$", options: ["$1200 ms$"], answerIndex: 0 }] };
  const regex = /(\/\*\s*\{\{QUIZ_DATA\}\}\s*\*\/)[\s\S]*?(\n\s*\}\s*;)/;
  const out = mockTemplate.replace(regex, (m, p1) => p1 + " " + JSON.stringify(payload, null, 2).replace(/<\//g, '<\\/') + ";");
  assert.ok(out.includes("$1|1=1$") && out.includes("$1200 ms$"));
});

// ================= F. PDF TEXT CLEANING =================

runTest("PDF: currency amounts are NOT stripped ($10 and $20 stay)", () => {
  const s = pdfCleanText("The part costs $10 and the kit costs $20 total.");
  assert.strictEqual(s, "The part costs $10 and the kit costs $20 total.");
});

runTest("PDF: real math $x^2 + 1$ has delimiters removed", () => {
  assert.strictEqual(pdfCleanText("Solve $x^2 + 1$ now"), "Solve x^2 + 1 now");
});

runTest("PDF: register $#N7:15$ unwrapped (no spaces → math-shaped)", () => {
  assert.strictEqual(pdfCleanText("Use $#N7:15$ here"), "Use #N7:15 here");
});

runTest("PDF: LaTeX commands map to unicode symbols", () => {
  assert.strictEqual(pdfCleanText("$a \\times b \\leq c$"), "a × b ≤ c");
});

runTest("PDF: prefix mapping handles 30 options without undefined", () => {
  const pm = getPrefixMapping('uppercase', 30);
  assert.strictEqual(pm[25], 'Z');
  assert.strictEqual(pm[29], '30');
  assert.ok(!pm.includes(undefined));
});

// ================= G. NOTEBOOKLM AppData SCRAPE (content.js) =================

function makeContentContext(appDataJson) {
  const appRoot = appDataJson === null ? null : {
    getAttribute: (name) => name === 'data-app-data' ? appDataJson : null
  };
  const documentStub = {
    title: 'Active Quiz',
    querySelector: (sel) => (sel === 'app-root' ? appRoot : null),
    querySelectorAll: () => [],
    body: {}
  };
  const ctx = {
    console,
    setTimeout, clearTimeout,
    window: { top: {}, self: {}, location: { href: 'https://x.scf.usercontent.goog/shim.html', hostname: 'x.scf.usercontent.goog' } },
    document: documentStub,
    chrome: { runtime: { onMessage: { addListener: () => {} } } },
    MouseEvent: class {}
  };
  ctx.window.document = documentStub;
  vm.createContext(ctx);
  const utilsCode = fs.readFileSync(path.resolve(__dirname, '../src/utils.js'), 'utf8');
  const contentCode = fs.readFileSync(path.resolve(__dirname, '../src/content.js'), 'utf8');
  vm.runInContext(utilsCode + '\n' + contentCode + '\n;this.__scrape = scrapeQuizFromAppData;', ctx);
  return ctx;
}

runTest("AppData: valid embedded quiz parses questions, answers, rationales", () => {
  const data = JSON.stringify({ quiz: [
    { question: "Q1?", answerOptions: [
      { text: "wrong", isCorrect: false, rationale: "no" },
      { text: "right", isCorrect: true, rationale: "yes indeed" }
    ]}
  ]});
  const quiz = makeContentContext(data).__scrape();
  assert.strictEqual(quiz.questions.length, 1);
  assert.strictEqual(quiz.questions[0].answerIndex, 1);
  assert.strictEqual(quiz.questions[0].explanation, "yes indeed");
  assert.strictEqual(quiz.source, "AppData");
});

runTest("AppData: entry missing answerOptions is filtered, valid ones kept", () => {
  const data = JSON.stringify({ quiz: [
    { question: "Broken?" },
    { question: "OK?", answerOptions: [ { text: "a", isCorrect: true, rationale: "" }, { text: "b", isCorrect: false } ] }
  ]});
  const quiz = makeContentContext(data).__scrape();
  assert.strictEqual(quiz.questions.length, 1);
  assert.strictEqual(quiz.questions[0].question, "OK?");
});

runTest("AppData: malformed JSON returns null (falls back to click walk)", () => {
  assert.strictEqual(makeContentContext("{not valid json").__scrape(), null);
});

runTest("AppData: no app-root element returns null", () => {
  assert.strictEqual(makeContentContext(null).__scrape(), null);
});

runTest("AppData: Azerbaijani unicode text survives the round trip", () => {
  const data = JSON.stringify({ quiz: [
    { question: "Azərbaycanın paytaxtı haradır?", answerOptions: [
      { text: "Gəncə", isCorrect: false }, { text: "Bakı", isCorrect: true, rationale: "Bakı paytaxtdır." }
    ]}
  ]});
  const quiz = makeContentContext(data).__scrape();
  assert.strictEqual(quiz.questions[0].options[1], "Bakı");
  assert.strictEqual(quiz.questions[0].explanation, "Bakı paytaxtdır.");
});

// ================= RESULT =================

console.log(`\n=============================================================`);
console.log(`Test Execution Finished: ${passedCount} / ${testCount} Cases Passed.`);
console.log(`=============================================================`);
if (passedCount !== testCount) process.exit(1);
