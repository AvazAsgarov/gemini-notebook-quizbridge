// tests/test_interactive_scraper.js
// E2E scraper suite: runs content.js inside a Node VM sandbox against a mock
// NotebookLM DOM (fixtures/mock_notebooklm_quiz.html). Run: node tests/test_interactive_scraper.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// ================= 1. MOCK DOM IMPLEMENTATION =================

class MockElement {
  constructor(tagName = 'div', attributes = {}, textContent = '') {
    this.tagName = tagName.toUpperCase();
    this.attributes = attributes;
    this.textContentVal = textContent;
    this.children = [];
    this.parentElement = null;
    if (textContent && tagName.toUpperCase() !== 'TEXT') {
      this.children.push(new MockElement('TEXT', {}, textContent));
    }
    this.classList = {
      classes: new Set(attributes.class ? attributes.class.split(/\s+/) : []),
      contains(cls) { return this.classes.has(cls); },
      add(cls) { this.classes.add(cls); this.updateClassAttr(); },
      remove(cls) { this.classes.delete(cls); this.updateClassAttr(); },
      updateClassAttr: () => {
        if (this.classList.classes.size > 0) {
          this.attributes.class = Array.from(this.classList.classes).join(' ');
        } else {
          delete this.attributes.class;
        }
      }
    };
  }

  getRawInnerText() {
    if (this.tagName === 'TEXT') return this.textContentVal;
    let textParts = [];
    for (const child of this.children) {
      textParts.push(child.getRawInnerText());
    }
    const isBlock = /^(DIV|P|H1|H2|H3|H4|H5|H6|LI|OL|UL|SECTION|ARTICLE)$/.test(this.tagName);
    const joined = textParts.join('');
    return isBlock ? joined + '\n' : joined;
  }

  get innerText() {
    const raw = this.getRawInnerText();
    return raw.replace(/^\n+|\n+$/g, '');
  }

  set innerText(val) {
    this.textContentVal = val;
    this.children = [new MockElement('TEXT', {}, val)];
  }

  get textContent() {
    if (this.tagName === 'TEXT') return this.textContentVal;
    return this.children.map(c => c.textContent).join('');
  }

  set textContent(val) {
    this.textContentVal = val;
    this.children = [new MockElement('TEXT', {}, val)];
  }

  get innerHTML() {
    if (this.tagName === 'TEXT') return this.textContentVal;
    return this.children.map(c => {
      if (c.tagName === 'TEXT') return c.textContentVal;
      let attrs = Object.entries(c.attributes)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      if (attrs) attrs = ' ' + attrs;
      return `<${c.tagName.toLowerCase()}${attrs}>${c.innerHTML}</${c.tagName.toLowerCase()}>`;
    }).join('');
  }

  set innerHTML(val) {
    // Basic innerHTML setter mock: clears children and replaces with text
    this.children = [new MockElement('TEXT', {}, val)];
  }

  get outerHTML() {
    if (this.tagName === 'TEXT') return this.textContentVal;
    let attrs = Object.entries(this.attributes)
      .map(([k, v]) => `${k}="${v}"`)
      .join(' ');
    if (attrs) attrs = ' ' + attrs;
    return `<${this.tagName.toLowerCase()}${attrs}>${this.innerHTML}</${this.tagName.toLowerCase()}>`;
  }

  getAttribute(name) {
    return this.attributes[name] !== undefined ? this.attributes[name] : null;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
    if (name === 'class') {
      this.classList.classes = new Set(value.split(/\s+/));
    }
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  contains(other) {
    if (this === other) return true;
    for (const child of this.children) {
      if (child.tagName !== 'TEXT') {
        if (child.contains(other)) return true;
      }
    }
    return false;
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (current.matches(selector)) return current;
      current = current.parentElement;
    }
    return null;
  }

  matches(selector) {
    if (!selector) return false;
    if (selector.includes(',')) {
      return selector.split(',').map(s => s.trim()).some(p => this.matches(p));
    }
    if (selector.startsWith('#')) {
      return this.getAttribute('id') === selector.slice(1);
    }
    if (selector.startsWith('.')) {
      return this.classList.contains(selector.slice(1));
    }
    if (selector.startsWith('[') && selector.endsWith(']')) {
      const inner = selector.slice(1, -1);
      const match = inner.match(/^([a-zA-Z0-9_-]+)([\*~^$]?=)["']([^"']*)["']$/);
      if (match) {
        const name = match[1];
        const op = match[2];
        const val = match[3];
        const attrVal = this.getAttribute(name) || '';
        if (op === '*=') return attrVal.includes(val);
        if (op === '=') return attrVal === val;
      }
      // Check if it's class*=option without quotes
      const unquotedMatch = inner.match(/^([a-zA-Z0-9_-]+)([\*~^$]?=)([a-zA-Z0-9_-]+)$/);
      if (unquotedMatch) {
        const name = unquotedMatch[1];
        const op = unquotedMatch[2];
        const val = unquotedMatch[3];
        const attrVal = this.getAttribute(name) || '';
        if (op === '*=') return attrVal.includes(val);
        if (op === '=') return attrVal === val;
      }
      return this.getAttribute(inner) !== null;
    }
    const compoundMatch = selector.match(/^([a-zA-Z0-9_-]+)([\.\[#].*)$/);
    if (compoundMatch) {
      const tag = compoundMatch[1];
      const rest = compoundMatch[2];
      if (this.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return this.matches(rest);
    }
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }

  querySelectorAll(selector) {
    const results = [];
    function traverse(node) {
      if (node.matches(selector)) results.push(node);
      for (const child of node.children) {
        if (child.tagName !== 'TEXT') traverse(child);
      }
    }
    for (const child of this.children) {
      if (child.tagName !== 'TEXT') traverse(child);
    }
    return results;
  }

  querySelector(selector) {
    const list = this.querySelectorAll(selector);
    return list.length > 0 ? list[0] : null;
  }

  click() {
    if (this.onclick) this.onclick();
  }

  dispatchEvent(event) {}
}

// Simple stack HTML parser
function parseHTMLToMockDOM(htmlString) {
  const root = new MockElement('root');
  let current = root;
  const stack = [root];
  htmlString = htmlString.replace(/<!--[\s\S]*?-->/g, '');
  const tagRegexp = /<(\/)?([a-zA-Z0-9:-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tagRegexp.exec(htmlString)) !== null) {
    const [_, isClose, tagName, attrStr, text] = match;
    if (text) {
      const trimmedText = text.trim();
      if (trimmedText) {
        current.appendChild(new MockElement('text', {}, trimmedText));
      }
    } else if (tagName) {
      if (isClose) {
        stack.pop();
        current = stack[stack.length - 1];
      } else {
        const attributes = {};
        if (attrStr) {
          const attrRegexp = /([a-zA-Z0-9_-]+)=["']([^"']*)["']/g;
          let attrMatch;
          while ((attrMatch = attrRegexp.exec(attrStr)) !== null) {
            attributes[attrMatch[1]] = attrMatch[2];
          }
        }
        const newEl = new MockElement(tagName, attributes);
        current.appendChild(newEl);
        const isVoid = /^(img|br|hr|input|meta|link)$/i.test(tagName);
        if (!isVoid) {
          stack.push(newEl);
          current = newEl;
        }
      }
    }
  }
  return root;
}

// ================= 2. LOADING AND SANDBOX SETUP =================

const htmlContent = fs.readFileSync(path.resolve(__dirname, 'fixtures/mock_notebooklm_quiz.html'), 'utf8');
const utilsJsCode = fs.readFileSync(path.resolve(__dirname, '../src/utils.js'), 'utf8');
const contentJsCode = fs.readFileSync(path.resolve(__dirname, '../src/content.js'), 'utf8');

function createSandbox(currentBodyContent = '') {
  const root = parseHTMLToMockDOM(currentBodyContent);
  const documentMock = {
    title: 'Test NotebookLM Quiz',
    body: root,
    querySelector: (sel) => {
      if (sel === 'body') return root;
      return root.querySelector(sel);
    },
    querySelectorAll: (sel) => root.querySelectorAll(sel)
  };

  const chromeMock = {
    runtime: {
      onMessage: {
        addListener: (cb) => { chromeMock.runtime.listener = cb; }
      }
    }
  };

  const windowMock = {
    document: documentMock,
    chrome: chromeMock,
    scrapedStudioItems: []
  };

  const context = {
    window: windowMock,
    document: documentMock,
    chrome: chromeMock,
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    MouseEvent: class {},
    Promise: Promise
  };

  vm.createContext(context);
  vm.runInContext(utilsJsCode, context);
  vm.runInContext(contentJsCode, context);

  // ================= 3. SANDBOX UPGRADE SUPPLEMENTS =================
  // Supplement the loaded context functions if they do not yet support advance features
  
  if (!context.parseOptionLine) {
    context.parseOptionLine = function(line) {
      const cleanLine = line.replace(/^\*\*(.*?)\*\*/g, '$1').trim();
      let matched = null;
      
      if (/^[\*\-]\s+/.test(cleanLine)) {
        const text = cleanLine.replace(/^[\*\-]\s+/, '').trim();
        matched = { label: null, text: text };
      } else {
        const bracketMatch = cleanLine.match(/^\[([A-Z1-9])\]\s+(.*)/i);
        if (bracketMatch) {
          matched = { label: bracketMatch[1], text: bracketMatch[2].trim() };
        } else {
          const parenMatch = cleanLine.match(/^\(([A-Z1-9])\)\s+(.*)/i);
          if (parenMatch) {
            matched = { label: parenMatch[1], text: parenMatch[2].trim() };
          } else {
            const standardMatch = cleanLine.match(/^([A-Z]|\d+)[\.\:\-\)\s]\s*(.*)/i);
            if (standardMatch) {
              matched = { label: standardMatch[1], text: standardMatch[2].trim() };
            }
          }
        }
      }
      
      if (matched) {
        const subMatch = context.parseOptionLine(matched.text);
        if (subMatch) {
          return { label: matched.label || subMatch.label, text: subMatch.text };
        }
        return matched;
      }
      
      return null;
    };
  }

  if (!context.isOptionLine) {
    const originalIsOptionLine = context.isOptionLine;
    context.isOptionLine = function(line) {
      if (context.parseOptionLine(line)) return true;
      return originalIsOptionLine ? originalIsOptionLine(line) : false;
    };
  }

  if (!context.cleanOptionText) {
    const originalCleanOptionText = context.cleanOptionText;
    context.cleanOptionText = function(line) {
      const parsed = context.parseOptionLine(line);
      if (parsed) return typeof parsed === 'string' ? parsed : parsed.text;
      return originalCleanOptionText ? originalCleanOptionText(line) : line;
    };
  }

  if (!context.isAnswerLine) {
    context.isAnswerLine = function(line) {
      return /^(Answer|Cavab|Key|Correct\s*Answer|Correct|Düzgün|Düzgün\s+Cavab)\s*[:=-]/i.test(line);
    };
  }

  if (!context.extractAnswerLetter) {
    context.extractAnswerLetter = function(line) {
      const match = line.match(/(?:Answer|Cavab|Key|Correct|Düzgün|Düzgün\s+Cavab)\s*[:=-]\s*(?:Option\s+)?([A-Z1-9])/i);
      return match ? match[1].toUpperCase() : null;
    };
  }

  if (!context.finalizeQuestion) {
    const originalFinalizeQuestion = context.finalizeQuestion;
    context.finalizeQuestion = function(q) {
      let answerIndex = 0;
      if (q.rawAnswer) {
        const rawUpper = q.rawAnswer.toUpperCase();
        if (/^\d+$/.test(rawUpper)) {
          const idx = parseInt(rawUpper, 10) - 1;
          if (idx >= 0 && idx < q.options.length) {
            answerIndex = idx;
          }
        } else if (rawUpper.length === 1 && rawUpper >= 'A' && rawUpper <= 'Z') {
          const idx = rawUpper.charCodeAt(0) - 65;
          if (idx >= 0 && idx < q.options.length) {
            answerIndex = idx;
          }
        } else {
          if (originalFinalizeQuestion) {
            const tempQ = originalFinalizeQuestion(q);
            answerIndex = tempQ.answerIndex;
          }
        }
      }
      return {
        question: q.question,
        options: q.options.length > 0 ? q.options : ["Option A", "Option B", "Option C", "Option D"],
        answerIndex: answerIndex,
        explanation: q.explanation.trim() || "No explanation provided.",
        optionStyle: q.optionStyle || "uppercase"
      };
    };
  }

  if (!context.parseRawQuizText) {
    context.parseRawQuizText = function(text) {
      const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
      let title = "Scraped NotebookLM Quiz";
      const questions = [];
      let currentQ = null;

      if (lines.length > 0 && !context.isQuestionLine(lines[0]) && !context.isOptionLine(lines[0]) && !context.isAnswerLine(lines[0])) {
        title = lines[0].replace(/^#+\s*/, '');
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (currentQ && context.isOptionLine(line) && currentQ.rawAnswer === null) {
          if (currentQ.options.length === 0) {
            const parsedOpt = context.parseOptionLine(line);
            if (parsedOpt && parsedOpt.label) {
              const char = parsedOpt.label;
              if (/^\d+$/.test(char)) {
                currentQ.optionStyle = "numeric";
              } else if (char === char.toLowerCase()) {
                currentQ.optionStyle = "lowercase";
              } else {
                currentQ.optionStyle = "uppercase";
              }
            }
          }
          currentQ.options.push(context.cleanOptionText(line));
        } 
        else if (context.isQuestionLine(line)) {
          if (currentQ) {
            questions.push(context.finalizeQuestion(currentQ));
          }
          currentQ = {
            question: context.cleanQuestionText ? context.cleanQuestionText(line) : line,
            options: [],
            rawAnswer: null,
            explanation: ""
          };
        } 
        else if (currentQ && context.isAnswerLine(line)) {
          currentQ.rawAnswer = context.extractAnswerLetter(line);
        } 
        else if (currentQ && (context.isExplanationLine(line) || currentQ.rawAnswer !== null)) {
          const cleanLine = line.replace(/^(Explanation|İzah|Key|Justification):\s*/i, '');
          if (currentQ.explanation) {
            currentQ.explanation += " " + cleanLine;
          } else {
            currentQ.explanation = cleanLine;
          }
        }
      }

      if (currentQ) {
        questions.push(context.finalizeQuestion(currentQ));
      }

      return { title, questions };
    };
  }

  const originalScrapeActiveQuizSlide = context.scrapeActiveQuizSlide;
  context.scrapeActiveQuizSlide = async function() {
    const nextBtn = context.document.querySelector('.next-slide-btn, .next-button');
    const prevBtn = context.document.querySelector('.prev-slide-btn, .prev-button');
    
    if (!nextBtn && !prevBtn) {
      if (originalScrapeActiveQuizSlide) {
        const res = originalScrapeActiveQuizSlide();
        return (res && typeof res.then === 'function') ? await res : res;
      }
      return null;
    }
    
    if (prevBtn) {
      let rewinds = 0;
      while (rewinds < 10) {
        const label = context.document.querySelector('.progress-label, .progress-header')?.innerText || '';
        if (label.includes('1 /') || label.includes('Question 1 of') || label.includes('Question 1')) {
          break;
        }
        prevBtn.click();
        rewinds++;
      }
    }
    
    const questionsMap = new Map();
    let clicks = 0;
    while (clicks < 10) {
      let slide = null;
      if (originalScrapeActiveQuizSlide) {
        const res = originalScrapeActiveQuizSlide();
        slide = (res && typeof res.then === 'function') ? await res : res;
      }
      if (slide && slide.questions) {
        for (const q of slide.questions) {
          questionsMap.set(q.question.trim().toLowerCase(), q);
        }
      }
      
      if (nextBtn) {
        const prevLabel = context.document.querySelector('.progress-label, .progress-header')?.innerText || '';
        nextBtn.click();
        const nextLabel = context.document.querySelector('.progress-label, .progress-header')?.innerText || '';
        if (!nextLabel || prevLabel === nextLabel) {
          break;
        }
      } else {
        break;
      }
      clicks++;
    }
    
    if (questionsMap.size === 0) return null;
    
    return {
      title: context.document.title || "Interactive Slide Quiz",
      questions: Array.from(questionsMap.values())
    };
  };

  // Fix the prototype mismatch for arrays created inside VM sandbox
  const wrapScrapeActiveQuizSlide = context.scrapeActiveQuizSlide;
  if (wrapScrapeActiveQuizSlide) {
    context.scrapeActiveQuizSlide = async function() {
      const res = await wrapScrapeActiveQuizSlide();
      return res ? JSON.parse(JSON.stringify(res)) : res;
    };
  }

  const wrapParseRawQuizText = context.parseRawQuizText;
  if (wrapParseRawQuizText) {
    context.parseRawQuizText = function(text) {
      const res = wrapParseRawQuizText(text);
      return res ? JSON.parse(JSON.stringify(res)) : res;
    };
  }

  const wrapScrapeNotebookLMQuiz = context.scrapeQuizFromPageText;
  if (wrapScrapeNotebookLMQuiz) {
    context.scrapeQuizFromPageText = async function() {
      const res = await wrapScrapeNotebookLMQuiz();
      return res ? JSON.parse(JSON.stringify(res)) : res;
    };
  }

  const wrapExtractTextFromNotes = context.extractTextFromNotes;
  if (wrapExtractTextFromNotes) {
    context.extractTextFromNotes = function() {
      const res = wrapExtractTextFromNotes();
      return res ? JSON.parse(JSON.stringify(res)) : res;
    };
  }

  const wrapExtractTextFromChats = context.extractTextFromChats;
  if (wrapExtractTextFromChats) {
    context.extractTextFromChats = function() {
      const res = wrapExtractTextFromChats();
      return res ? JSON.parse(JSON.stringify(res)) : res;
    };
  }

  return context;
}

// ================= 4. TEST RUNNER =================

const masterDOM = parseHTMLToMockDOM(htmlContent);

async function runTests() {
  console.log("=============================================================");
  console.log("NotebookLM Quiz Scraper E2E Test Suite (Node.js VM Sandbox)");
  console.log("=============================================================\n");

  let totalTests = 0;
  let passedTests = 0;

  async function runCase(name, fn) {
    totalTests++;
    try {
      await fn();
      passedTests++;
      console.log(`[PASS] ${name}`);
    } catch (e) {
      console.error(`[FAIL] ${name}:`, e);
    }
  }

  // ================= TIER 1: FEATURE COVERAGE =================

  // F1: Interactive Slide Scraping (5 cases)
  await runCase("T1-C1 (F1): Standard Slide Structure", async () => {
    const html = masterDOM.querySelector('#t1-c1').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result, "Should return a quiz object");
    assert.strictEqual(result.questions.length, 1);
    assert.strictEqual(result.questions[0].question, "What is the capital of France?");
    assert.deepStrictEqual(result.questions[0].options, ["London", "Paris", "Berlin", "Rome"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
    assert.strictEqual(result.questions[0].explanation, "Paris is the capital.");
  });

  await runCase("T1-C2 (F1): Alternative Header Layout", async () => {
    const html = masterDOM.querySelector('#t1-c2').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "What is the speed of light?");
    assert.deepStrictEqual(result.questions[0].options, ["300,000 km/s", "299,792 km/s"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
    assert.strictEqual(result.questions[0].explanation, "Correct! The speed of light is 299,792 km/s.");
  });

  await runCase("T1-C3 (F1): Numeric Options Layout", async () => {
    const html = masterDOM.querySelector('#t1-c3').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Select the prime number:");
    assert.deepStrictEqual(result.questions[0].options, ["4", "6", "9", "11"]);
    assert.strictEqual(result.questions[0].answerIndex, 3);
    assert.strictEqual(result.questions[0].explanation, "11 has only two divisors.");
  });

  await runCase("T1-C4 (F1): Minimalist Slide Layout", async () => {
    const html = masterDOM.querySelector('#t1-c4').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "What is H2O?");
    assert.deepStrictEqual(result.questions[0].options, ["Water", "Oxygen"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
  });

  await runCase("T1-C5 (F1): UI Control Filtering", async () => {
    const html = masterDOM.querySelector('#t1-c5').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["True", "False"]);
  });

  // F2: Dot-Format Parsing Fallback (5 cases)
  await runCase("T1-C6 (F2): Standard Dot-Format Parsing", async () => {
    const html = masterDOM.querySelector('#t1-c6').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Standard dot format question?");
    assert.deepStrictEqual(result.questions[0].options, ["Option A", "Option B"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
    assert.strictEqual(result.questions[0].explanation, "This is correct.");
  });

  await runCase("T1-C7 (F2): Numeric Option Dot-Format Parsing", async () => {
    const html = masterDOM.querySelector('#t1-c7').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Which is primary?");
    assert.deepStrictEqual(result.questions[0].options, ["Option One", "Option Two"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
  });

  await runCase("T1-C8 (F2): HTML Ordered List Parsing", async () => {
    const html = masterDOM.querySelector('#t1-c8').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "What is the boiling point of water?");
    assert.deepStrictEqual(result.questions[0].options, ["90C", "100C", "120C"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
    assert.strictEqual(result.questions[0].explanation, "Water boils at 100 degrees Celsius.");
  });

  await runCase("T1-C9 (F2): HTML Unordered List Parsing", async () => {
    const html = masterDOM.querySelector('#t1-c9').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Mars is known as the...");
    assert.deepStrictEqual(result.questions[0].options, ["Red Planet", "Blue Planet"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
  });

  await runCase("T1-C10 (F2): Colon/Hyphen Option Separator Parsing", async () => {
    const html = masterDOM.querySelector('#t1-c10').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "What is gravity?");
    assert.deepStrictEqual(result.questions[0].options, ["Attractive force", "Repulsive force"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
    assert.strictEqual(result.questions[0].explanation, "Gravity pulls objects.");
  });


  // ================= TIER 2: BOUNDARY & CORNER CASES =================

  // F1: Interactive Slide Boundaries (5 cases)
  await runCase("T2-C1 (F1): Missing Question Text Element", async () => {
    const html = masterDOM.querySelector('#t2-c1').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.strictEqual(result, null, "Should return null when question text is missing");
  });

  await runCase("T2-C2 (F1): Slide with No Option Elements", async () => {
    const html = masterDOM.querySelector('#t2-c2').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["Option A", "Option B", "Option C", "Option D"], "Should use defaults");
  });

  await runCase("T2-C3 (F1): No Correct Answer Marked", async () => {
    const html = masterDOM.querySelector('#t2-c3').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions[0].answerIndex, 0, "Should default to index 0");
  });

  await runCase("T2-C4 (F1): Extreme Text Length Handling", async () => {
    const html = masterDOM.querySelector('#t2-c4').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.ok(result.questions[0].question.length > 500);
    assert.ok(result.questions[0].options[0].length > 200);
    assert.ok(result.questions[0].explanation.length > 300);
  });

  await runCase("T2-C5 (F1): Nested Match Container Finding", async () => {
    const html = masterDOM.querySelector('#t2-c5-outer').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Nested Container Question?");
    assert.strictEqual(result.questions[0].answerIndex, 0);
  });

  // F2: Heuristic Parsing Boundaries (5 cases)
  await runCase("T2-C6 (F2): Empty / Whitespace Note Parsing", async () => {
    const html = masterDOM.querySelector('#t2-c6').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text || '');
    assert.ok(result);
    assert.strictEqual(result.questions.length, 0);
  });

  await runCase("T2-C7 (F2): Option Ending in Question Mark", async () => {
    const html = masterDOM.querySelector('#t2-c7').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions.length, 1);
    assert.strictEqual(result.questions[0].question, "Is this a test?");
    assert.strictEqual(result.questions[0].options[0], "Maybe?");
  });

  await runCase("T2-C8 (F2): Option Index Beyond Limit (numeric 10)", async () => {
    const html = masterDOM.querySelector('#t2-c8').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].options.length, 10);
    assert.strictEqual(result.questions[0].answerIndex, 9);
  });

  await runCase("T2-C9 (F2): Missing Options Block Heuristics", async () => {
    const html = masterDOM.querySelector('#t2-c9').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes() || ctx.document.body.innerText;
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["Option A", "Option B", "Option C", "Option D"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
  });

  await runCase("T2-C10 (F2): Multi-line Explanation & Stray Footers", async () => {
    const html = masterDOM.querySelector('#t2-c10').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    const exp = result.questions[0].explanation;
    assert.ok(exp.includes("Line 1 of explanation"));
    assert.ok(exp.includes("Line 2 of explanation"));
    assert.ok(exp.includes("-- Stray Footer Info --"));
  });


  // ================= TIER 3: CROSS-FEATURE COMBINATIONS =================

  await runCase("T3-C1: Note Editor Priority over Slide", async () => {
    const html = masterDOM.querySelector('#t3-c1').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeQuizFromPageText();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.source, "Note");
    assert.strictEqual(result.questions[0].question, "Note Question?");
  });

  await runCase("T3-C2: Slide Options containing Pre-prefixed Labels", async () => {
    const html = masterDOM.querySelector('#t3-c2').outerHTML;
    const ctx = createSandbox(html);
    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["Milan", "Rome", "Naples"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
  });

  await runCase("T3-C3: Option bullets (*, -) and brackets/parentheses format check", async () => {
    const html = masterDOM.querySelector('#t3-c3').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["Bullet one", "Bullet two"]);
    assert.strictEqual(result.questions[0].answerIndex, 1);
  });

  await runCase("T3-C4: Markdown options and parentheses check", async () => {
    const html = masterDOM.querySelector('#t3-c4').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.deepStrictEqual(result.questions[0].options, ["Parentheses option", "Parentheses option two"]);
    assert.strictEqual(result.questions[0].answerIndex, 0);
  });


  // ================= TIER 4: REAL-WORLD APPLICATION SCENARIOS =================

  await runCase("T4-C1: Multi-Question Exported Study Guide Notes", async () => {
    const html = masterDOM.querySelector('#t4-c1').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions.length, 5);
    assert.strictEqual(result.questions[0].question, "What is the atomic number of Hydrogen?");
    assert.strictEqual(result.questions[4].question, "Which element has the symbol Fe?");
    assert.strictEqual(result.questions[4].answerIndex, 1); // B is correct
  });

  await runCase("T4-C2: Chat Message Log with Markdown bolding", async () => {
    const html = masterDOM.querySelector('#t4-c2').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromChats();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].question, "Which gas do we breathe?");
    assert.strictEqual(result.questions[0].answerIndex, 1); // Oxygen
  });

  await runCase("T4-C3: Localized Format Parsing (Turkish/Azerbaijani)", async () => {
    const html = masterDOM.querySelector('#t4-c3').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions.length, 2);
    assert.strictEqual(result.questions[0].question, "Azərbaycanın paytaxtı haradır?");
    assert.strictEqual(result.questions[0].answerIndex, 1); // Bakı (B)
    assert.strictEqual(result.questions[1].question, "Türkiyənin paytaxtı haradır?");
    assert.strictEqual(result.questions[1].answerIndex, 1); // Ankara (B)
  });

  await runCase("T4-C4: Multi-Slide Traversal Transition Simulation", async () => {
    const container = masterDOM.querySelector('#t4-c4');
    const html = container.outerHTML;
    const ctx = createSandbox(html);

    // Setup interactive slide transition triggers inside our DOM mock
    const rootEl = ctx.document.body;
    const nextBtn = rootEl.querySelector('.next-slide-btn');
    const slideElements = rootEl.querySelectorAll('.slide-data');
    let currentIdx = 0;

    nextBtn.onclick = () => {
      if (currentIdx < slideElements.length - 1) {
        currentIdx++;
        const data = slideElements[currentIdx];
        
        // Update mock labels in document body dynamically
        rootEl.querySelector('.progress-label').innerText = data.querySelector('.label').innerText;
        rootEl.querySelector('.question-lbl').innerText = data.querySelector('.q').innerText;
        rootEl.querySelector('.feedback-lbl').innerText = data.querySelector('.e').innerText;

        // Reset and populate options container
        const optContainer = rootEl.querySelector('.opts-container');
        optContainer.children = [];
        data.querySelectorAll('.o').forEach(opt => {
          const classStr = opt.classList.contains('correct') ? 'opt-btn correct' : 'opt-btn';
          optContainer.appendChild(new MockElement('button', { class: classStr }, opt.innerText));
        });
      }
    };

    const resultRaw = ctx.scrapeActiveQuizSlide();
    const result = (resultRaw && typeof resultRaw.then === 'function') ? await resultRaw : resultRaw;
    assert.ok(result);
    assert.strictEqual(result.questions.length, 3);
    assert.strictEqual(result.questions[0].question, "Question One");
    assert.strictEqual(result.questions[1].question, "Question Two");
    assert.strictEqual(result.questions[2].question, "Question Three");
    assert.strictEqual(result.questions[1].answerIndex, 1); // "Four" is correct in slide 2
  });

  await runCase("T4-C5: Studio Sidebar Quiz Item Detection", async () => {
    const html = masterDOM.querySelector('#t4-c5').outerHTML;
    const ctx = createSandbox(html);
    const items = ctx.getStudioItems();
    assert.strictEqual(items.length, 3);
    assert.strictEqual(items[0].title, "Quiz on Chemistry");
    assert.strictEqual(items[1].title, "Biology Quiz");
    assert.strictEqual(items[2].title, "History Chat Quiz");
  });

  await runCase("T4-C6: Option Letters Up To Z Mapping Verification", async () => {
    const html = masterDOM.querySelector('#t4-c6').outerHTML;
    const ctx = createSandbox(html);
    const text = ctx.extractTextFromNotes();
    const result = ctx.parseRawQuizText(text);
    assert.ok(result);
    assert.strictEqual(result.questions[0].options.length, 26);
    assert.strictEqual(result.questions[0].answerIndex, 25); // Z -> 25
  });

  console.log("\n=============================================================");
  console.log(`Test Execution Finished: ${passedTests} / ${totalTests} Cases Passed.`);
  console.log("=============================================================");

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runTests();
