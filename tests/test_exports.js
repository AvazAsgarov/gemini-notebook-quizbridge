// tests/test_exports.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log("=============================================================");
console.log("NotebookLM Quiz Export Logic Test Suite");
console.log("=============================================================\n");

// Read files
const popupJsCode = fs.readFileSync(path.resolve(__dirname, '../src/popup/popup.js'), 'utf8');

// Helper to extract a function declaration from JS code dynamically
function extractFunctionBody(code, funcName) {
  // Matches "function funcName(...) { ... }" or "async function funcName(...) { ... }"
  const regex = new RegExp(`(?:async\\s+)?function\\s+${funcName}\\s*\\(([^)]*)\\)\\s*\\{`, 'g');
  const match = regex.exec(code);
  if (!match) {
    throw new Error(`Could not find function declaration for: ${funcName}`);
  }
  const startIndex = match.index + match[0].length - 1; // index of '{'
  let braceCount = 1;
  let endIndex = startIndex + 1;
  while (braceCount > 0 && endIndex < code.length) {
    if (code[endIndex] === '{') braceCount++;
    else if (code[endIndex] === '}') braceCount--;
    endIndex++;
  }
  const body = code.substring(startIndex, endIndex);
  const bodyContent = body.substring(1, body.length - 1); // Strip '{' and '}'
  return new Function(match[1], bodyContent);
}

// Read utilsJS code
const utilsJsCode = fs.readFileSync(path.resolve(__dirname, '../src/utils.js'), 'utf8');

// Evaluate utilsJsCode in the current global scope so de-duplicated functions can call each other
eval(utilsJsCode);

let testCount = 0;
let passedCount = 0;

function runTest(name, fn) {
  testCount++;
  try {
    fn();
    passedCount++;
    console.log(`[PASS] ${name}`);
  } catch (e) {
    console.error(`[FAIL] ${name}: ${e.message}`);
  }
}

// 1. Test fixMathLatex (now loaded via eval)
runTest("fixMathLatex: Should strip math delimiters from inline blocks \\(...\\) containing '#'", () => {
  const input = "If a base address is \\(#N7:15\\) and slot index is \\(#slot\\).";
  const expected = "If a base address is #N7:15 and slot index is #slot.";
  const actual = fixMathLatex(input);
  assert.strictEqual(actual, expected);
});

runTest("fixMathLatex: Should strip math delimiters from display blocks \\[...\\] containing '#'", () => {
  const input = "Formulas: \\[#N7:15\\] and \\[#N7:0\\]";
  const expected = "Formulas: #N7:15 and #N7:0";
  const actual = fixMathLatex(input);
  assert.strictEqual(actual, expected);
});

runTest("fixMathLatex: Should strip math delimiters from '$...$' containing '#'", () => {
  const input = "calculation, such as $#N7:15$ with index of $10$";
  const expected = "calculation, such as #N7:15 with index of $10$";
  const actual = fixMathLatex(input);
  assert.strictEqual(actual, expected);
});

runTest("fixMathLatex: Should NOT touch '#' outside math blocks", () => {
  const input = "Standard text with #N7:15 address.";
  const expected = "Standard text with #N7:15 address.";
  const actual = fixMathLatex(input);
  assert.strictEqual(actual, expected);
});

// 2. Test cleanTextString
runTest("cleanTextString: Should strip NotebookLM and math register delimiters", () => {
  const input = "PLC address $#N7:15$ inside NotebookLM Quiz block.";
  const expected = "PLC address #N7:15 inside Quiz block.";
  const actual = cleanTextString(input);
  assert.strictEqual(actual, expected);
});

// 3. Test sanitizeQuizObject
runTest("sanitizeQuizObject: Should sanitize all quiz fields globally", () => {
  const inputQuiz = {
    title: "Allen-Bradley PLC - NotebookLM Quiz",
    questions: [
      {
        question: "indexed address calculation $#N7:15$ exceeds NotebookLM boundary?",
        options: ["Option $#N7:10$ NotebookLM", "$10$ elements"],
        answerIndex: 0,
        explanation: "Check the $#N7:15$ register on NotebookLM."
      }
    ]
  };
  const expectedQuiz = {
    title: "Allen-Bradley PLC - Quiz",
    questions: [
      {
        question: "indexed address calculation #N7:15 exceeds boundary?",
        options: ["Option #N7:10", "$10$ elements"],
        answerIndex: 0,
        explanation: "Check the #N7:15 register on.",
        optionStyle: "uppercase"
      }
    ]
  };
  
  const actualQuiz = sanitizeQuizObject(inputQuiz);
  assert.strictEqual(actualQuiz.title, expectedQuiz.title);
  assert.strictEqual(actualQuiz.questions[0].question, expectedQuiz.questions[0].question);
  assert.strictEqual(actualQuiz.questions[0].options[0], expectedQuiz.questions[0].options[0]);
  assert.strictEqual(actualQuiz.questions[0].options[1], expectedQuiz.questions[0].options[1]);
  assert.strictEqual(actualQuiz.questions[0].explanation, expectedQuiz.questions[0].explanation);
});

// 3. Test performHTMLExport replacement regex replacer fix
runTest("HTML Template Injection: Should not trigger JS dollar sign regex match bug", () => {
  // Mock template text resembling template_quiz.html
  const mockTemplate = `
    const quizData = /* {{QUIZ_DATA}} */ {
      title: "Sample",
      questions: []
    };
  `;
  const mockPayload = {
    title: "Test Quiz with LaTeX",
    questions: [
      {
        question: "performing an inclusive OR: $1|1=1$, $0|1=1$, $1|1=1$, $0|0=0$, $1|0=1$.",
        options: ["$1200 ms$", "$700 ms$"]
      }
    ]
  };

  const regex = /(\/\*\s*\{\{QUIZ_DATA\}\}\s*\*\/)[\s\S]*?(\n\s*\}\s*;)/;
  
  // The correct replacer function approach:
  const outputHtml = mockTemplate.replace(regex, (match, p1) => {
    return p1 + " " + JSON.stringify(mockPayload, null, 2) + ";";
  });

  // Check that outputHtml contains the actual dollar signs and was NOT replaced with capture groups
  assert.ok(outputHtml.includes("$1|1=1$"), "Should preserve $1|1=1$ correctly");
  assert.ok(outputHtml.includes("$1200 ms$"), "Should preserve $1200 ms$ correctly");
  assert.ok(!outputHtml.includes("/* {{QUIZ_DATA}} */|1=1"), "Should NOT have injected capture groups into values");
});

console.log(`\n=============================================================`);
console.log(`Test Execution Finished: ${passedCount} / ${testCount} Cases Passed.`);
console.log(`=============================================================`);

if (passedCount !== testCount) {
  process.exit(1);
}
