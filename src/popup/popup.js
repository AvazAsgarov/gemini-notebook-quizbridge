// QuizBridge - popup.js

// Set to true to enable verbose frame-scan / scrape-attempt logging in DevTools.
const QB_DEBUG = false;
const qbLog = (...args) => { if (QB_DEBUG) console.log('[QuizBridge]', ...args); };

// Global state
let currentQuiz = null;

let googleAccessToken = null;
let detectedStudioItems = [];
let exportMode = 'single'; // 'single' or 'studio'

// DOM Elements
const navTabs = document.querySelectorAll('.nav-tab');
const tabPanels = document.querySelectorAll('.tab-panel');
const statusBadge = document.getElementById('statusBadge');
const detectionAlert = document.getElementById('detectionAlert');
const detectionText = document.getElementById('detectionText');
const rescanBtn = document.getElementById('rescanBtn');
const quizDetailsCard = document.getElementById('quizDetailsCard');
const quizDetectedTitle = document.getElementById('quizDetectedTitle');
const quizMeta = document.getElementById('quizMeta');
const exportActions = document.getElementById('exportActions');

// Studio Quizzes elements
const studioQuizzesSection = document.getElementById('studioQuizzesSection');
const studioQuizzesList = document.getElementById('studioQuizzesList');
const combineQuizzes = document.getElementById('combineQuizzes');
const selectAllQuizzes = document.getElementById('selectAllQuizzes');

// Export Buttons
const exportGFormBtn = document.getElementById('exportGFormBtn');
const exportHTMLBtn = document.getElementById('exportHTMLBtn');
const exportPDFBtn = document.getElementById('exportPDFBtn');
const exportMarkdownBtn = document.getElementById('exportMarkdownBtn');
const exportTxtBtn = document.getElementById('exportTxtBtn');
const exportJSONBtn = document.getElementById('exportJSONBtn');

// Advanced Toggle
const advancedToggle = document.getElementById('advancedToggle');
const advancedGrid = document.getElementById('advancedGrid');

// Manual Paste
const manualPasteText = document.getElementById('manualPasteText');
const processManualBtn = document.getElementById('processManualBtn');

// Settings Inputs
const connectGoogleBtn = document.getElementById('connectGoogleBtn');
const disconnectGoogleBtn = document.getElementById('disconnectGoogleBtn');
const driveStatusText = document.getElementById('driveStatusText');

// Options inputs
const gformName = document.getElementById('gformName');
const gformEmail = document.getElementById('gformEmail');
const gformClass = document.getElementById('gformClass');
const pdfAnswerKey = document.getElementById('pdfAnswerKey');

// Initialize popup
document.addEventListener('DOMContentLoaded', async () => {
  setupTabs();
  setupAdvancedToggle();
  setupSettingsListeners();

  // Keep the footer version in sync with manifest.json automatically
  const versionLabel = document.getElementById('versionLabel');
  if (versionLabel && chrome.runtime && chrome.runtime.getManifest) {
    versionLabel.textContent = `QuizBridge v${chrome.runtime.getManifest().version} • Privacy-First`;
  }

  // Attempt to check if Google OAuth token is already stored/valid
  checkStoredGoogleToken();

  // Scan current tab
  scanActiveTab();

  // Select All Quizzes listener
  selectAllQuizzes.addEventListener('change', () => {
    const cbs = studioQuizzesList.querySelectorAll('.studio-quiz-cb');
    cbs.forEach(cb => {
      cb.checked = selectAllQuizzes.checked;
    });
  });
});

// Rescan button
rescanBtn.addEventListener('click', scanActiveTab);

// 1. Navigation & Tabs Setup
function setupTabs() {
  navTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetTabId = tab.dataset.tab;
      
      // Update tab classes
      navTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      
      // Update panel classes
      tabPanels.forEach(panel => {
        if (panel.id === targetTabId) {
          panel.classList.add('active');
        } else {
          panel.classList.remove('active');
        }
      });
      

    });
  });
}

// 2. Advanced Section Toggle
function setupAdvancedToggle() {
  advancedToggle.addEventListener('click', () => {
    advancedToggle.classList.toggle('active');
    if (advancedGrid.style.display === 'none') {
      advancedGrid.style.display = 'grid';
    } else {
      advancedGrid.style.display = 'none';
    }
  });
}

// 3. Tab Scanning & Content Scraping Connection
async function scanActiveTab() {
  setScanningStatus('Scanning tab...');
  
  if (!chrome.tabs) {
    setNoQuizStatus('Local testing mode (No tab API)');
    loadDemoQuiz();
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      setNoQuizStatus('No active tab detected');
      return;
    }

    if (!tab.url || !tab.url.includes('notebooklm.google.com')) {
      setNoQuizStatus('Not on Gemini Notebook');
      return;
    }

    // Always inject scripts to all frames first to ensure blob: iframes get content.js
    await ensureScriptsInjected(tab.id);

    // Try detectStudio first (top frame only)
    chrome.tabs.sendMessage(tab.id, { action: 'detectStudio' }, { frameId: 0 }, async (response) => {
      if (chrome.runtime.lastError || !response) {
        // Broadcast scrapeQuiz to all frames as fallback
        const scrapeRes = await sendToAllFrames(tab.id, { action: 'scrapeQuiz' });
        if (scrapeRes && scrapeRes.success) {
          handleScrapedResult(scrapeRes);
        } else {
          setNoQuizStatus('No active quiz found. Try opening a Quiz under Studio.');
        }
        return;
      }
      if (response.success && response.items && response.items.length > 0) {
        handleStudioItemsResult(response.items);
        return;
      }
      // Fall back: broadcast scrapeQuiz to ALL frames (quiz may be open in iframe)
      const scrapeRes = await sendToAllFrames(tab.id, { action: 'scrapeQuiz' });
      if (scrapeRes && scrapeRes.success) {
        handleScrapedResult(scrapeRes);
      } else {
        setNoQuizStatus('No active quiz found. Try opening a Quiz under Studio.');
      }
    });

  } catch (err) {
    console.error("Error scanning tab:", err);
    setNoQuizStatus('Error scanning tab');
  }
}



// Handle scraped data
function handleScrapedResult(result) {
  if (result && result.success && result.quiz && result.quiz.questions && result.quiz.questions.length > 0) {
    currentQuiz = result.quiz;
    
    // Check for generic or counter titles (e.g. "Question 1 of 26")
    const title = currentQuiz.title || "";
    // Generic/placeholder titles worth replacing with the real Studio artifact title.
    // Includes both product brandings (NotebookLM was renamed Gemini Notebook 2026-07-16).
    const GENERIC_TITLES = ['Interactive Slide Quiz', 'NotebookLM Quiz', 'Gemini Notebook Quiz', 'Active Quiz', 'Quiz'];
    if (/Question\s+\d+/i.test(title) || /^\d+\s*\/\s*\d+/.test(title) || GENERIC_TITLES.includes(title)) {
      chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        if (tab) {
          chrome.tabs.sendMessage(tab.id, { action: 'getActiveQuizTitle' }, { frameId: 0 }, (response) => {
            void chrome.runtime.lastError; // no responder is fine — keep the fallback title
            if (response && response.success && response.title) {
              currentQuiz.title = response.title;
            }
            setQuizDetectedStatus(currentQuiz.title, currentQuiz.questions.length);
          });
        } else {
          setQuizDetectedStatus(currentQuiz.title, currentQuiz.questions.length);
        }
      });
    } else {
      setQuizDetectedStatus(currentQuiz.title, currentQuiz.questions.length);
    }
  } else {
    setNoQuizStatus(result.message || 'No active quiz found on page');
  }
}

function handleStudioItemsResult(items) {
  detectedStudioItems = items;
  exportMode = 'studio';
  
  statusBadge.textContent = 'Active (Studio Mode)';
  statusBadge.className = 'status-badge active';
  
  detectionText.textContent = `Found ${items.length} Studio items. Select which to export.`;
  
  quizDetailsCard.style.display = 'none';
  studioQuizzesSection.style.display = 'block';
  
  studioQuizzesList.innerHTML = '';
  items.forEach(item => {
    const row = document.createElement('div');
    row.className = 'studio-quiz-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'studio-quiz-cb';
    cb.dataset.id = item.id;
    cb.checked = item.isQuiz;

    const labelContainer = document.createElement('div');
    labelContainer.className = 'studio-quiz-label';
    labelContainer.addEventListener('click', () => {
      cb.checked = !cb.checked;
    });

    const titleSpan = document.createElement('span');
    titleSpan.className = 'studio-quiz-title';
    titleSpan.textContent = item.title;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'studio-quiz-meta';
    // The list only contains quizzes — repeating "Quiz" (or an emoji) per row is
    // redundant. Show just the source/date details, e.g. "1 source · 89d ago".
    metaSpan.textContent = item.meta;

    labelContainer.appendChild(titleSpan);
    labelContainer.appendChild(metaSpan);

    row.appendChild(cb);
    row.appendChild(labelContainer);

    studioQuizzesList.appendChild(row);
  });
  
  exportActions.style.opacity = '1';
  exportActions.style.pointerEvents = 'auto';
}

// Load a simple demo quiz for local development/testing
function loadDemoQuiz() {
  currentQuiz = {
    title: "Demo Quiz: PLC Basics",
    questions: [
      {
        question: "What does PLC stand for?",
        options: [
          "Personal Logic Computer",
          "Programmable Logic Controller",
          "Process Line Control",
          "Pressure Level Calibrator"
        ],
        answerIndex: 1,
        explanation: "PLC stands for Programmable Logic Controller, which is an industrial solid-state computer."
      },
      {
        question: "Which programming language is most commonly used to program PLCs?",
        options: [
          "Python",
          "C++",
          "Ladder Logic",
          "JavaScript"
        ],
        answerIndex: 2,
        explanation: "Ladder Logic (LD) is a graphical programming language originally designed to mimic electrical relay schematics and is widely used in PLCs."
      }
    ]
  };
  setQuizDetectedStatus(currentQuiz.title, currentQuiz.questions.length);
}

// Status modifiers
function setScanningStatus(msg) {
  if (studioQuizzesSection) studioQuizzesSection.style.display = 'none';
  statusBadge.className = 'status-badge scanning';
  statusBadge.textContent = 'Scanning...';
  detectionText.textContent = msg;
  detectionAlert.style.display = 'flex';
  quizDetailsCard.style.display = 'none';
  exportActions.style.opacity = '0.5';
  exportActions.style.pointerEvents = 'none';
}

function setQuizDetectedStatus(title, count) {
  exportMode = 'single';
  if (studioQuizzesSection) studioQuizzesSection.style.display = 'none';
  
  statusBadge.className = 'status-badge detected';
  statusBadge.textContent = 'Quiz Detected';
  
  detectionAlert.style.display = 'none';
  
  quizDetectedTitle.textContent = title || 'Untitled Quiz';
  quizMeta.textContent = `${count} Question${count > 1 ? 's' : ''} Loaded`;
  quizDetailsCard.style.display = 'block';
  
  exportActions.style.opacity = '1';
  exportActions.style.pointerEvents = 'auto';
}

function setNoQuizStatus(msg) {
  exportMode = 'single';
  if (studioQuizzesSection) studioQuizzesSection.style.display = 'none';

  statusBadge.className = 'status-badge error';
  statusBadge.textContent = 'No Quiz';
  
  detectionText.textContent = msg;
  detectionAlert.style.display = 'flex';
  quizDetailsCard.style.display = 'none';
  exportActions.style.opacity = '0.5';
  exportActions.style.pointerEvents = 'none';
}

// 4. Manual Paste Parser (Zero-Failure Fallback Engine)
processManualBtn.addEventListener('click', () => {
  const text = manualPasteText.value.trim();
  if (!text) {
    showToast("Please paste some text first.", "error");
    return;
  }

  try {
    const parsedQuiz = parseRawQuizText(text);
    if (!parsedQuiz || parsedQuiz.questions.length === 0) {
      throw new Error("No questions found. Check format.");
    }
    
    currentQuiz = parsedQuiz;
    setQuizDetectedStatus(currentQuiz.title, currentQuiz.questions.length);
    showToast("Quiz loaded successfully!", "success");
    
    // Switch to export tab automatically
    document.querySelector('[data-tab="tab-export"]').click();
  } catch (err) {
    showToast("Parsing Error: " + err.message, "error");
  }
});



// Returns a label array long enough for any number of options (A..Z / a..z / 1..26+).
// Previously capped at 6, which produced `undefined)` prefixes for larger quizzes.
function getPrefixMapping(optionStyle, count = 26) {
  const n = Math.max(count, 26);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (optionStyle === 'numeric') {
      out.push(String(i + 1));
    } else if (optionStyle === 'lowercase') {
      out.push(i < 26 ? String.fromCharCode(97 + i) : String(i + 1));
    } else {
      out.push(i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
    }
  }
  return out;
}

// ---- Filesystem-friendly, descriptive filenames ----
// Keeps unicode letters (Azerbaijani/Turkish titles stay readable) but strips
// characters that are illegal in filenames, collapses whitespace to "_", and
// appends "_Quiz" when the title doesn't already say it.
function sanitizeTitle(title) {
  const s = (title || 'Quiz')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return s || 'Quiz';
}

function quizFileName(title, suffix, ext) {
  const base = sanitizeTitle(title);
  const withQuiz = /quiz/i.test(base) ? base : `${base}_Quiz`;
  return suffix ? `${withQuiz}_${suffix}.${ext}` : `${withQuiz}.${ext}`;
}



// 5. Export Logic implementation

async function performHTMLExport(quiz) {
  if (!quiz) return;
  let templateText;
  if (chrome.runtime && chrome.runtime.getURL) {
    const response = await fetch(chrome.runtime.getURL('src/templates/quiz-template.html'));
    templateText = await response.text();
  } else {
    showToast("Interactive HTML export is only available inside the extension.", "info");
    return;
  }

  const quizPayload = {
    title: quiz.title,
    questions: quiz.questions
  };

  const regex = /(\/\*\s*\{\{QUIZ_DATA\}\}\s*\*\/)[\s\S]*?(\n\s*\}\s*;)/;
  // Escape "</" as "<\/" inside the JSON: identical string value at runtime, but it
  // prevents a literal "</script>" in quiz text from terminating the inline <script>
  // block of the exported HTML file (which would silently break the whole quiz).
  const safeJson = JSON.stringify(quizPayload, null, 2).replace(/<\//g, '<\\/');
  const outputHtml = templateText.replace(regex, (match, p1) => {
    return p1 + " " + safeJson + ";";
  });

  triggerBlobDownload(outputHtml, quizFileName(quiz.title, 'Interactive', 'html'), 'text/html');
}

// Register the bundled Unicode font (DejaVu Sans) so Azerbaijani/Turkish/Greek and
// common math glyphs render correctly. jsPDF's built-in fonts are WinAnsi-only and
// would mangle characters like ə/ğ/ı/ş. Returns the font family name to use.
function registerPdfFont(doc) {
  try {
    if (window.QUIZBRIDGE_FONT_B64) {
      doc.addFileToVFS('DejaVuSans.ttf', window.QUIZBRIDGE_FONT_B64);
      doc.addFont('DejaVuSans.ttf', 'DejaVuSans', 'normal');
      doc.addFont('DejaVuSans.ttf', 'DejaVuSans', 'bold'); // faux-bold (same glyphs)
      return 'DejaVuSans';
    }
  } catch (e) {
    console.warn('[QuizBridge] PDF font registration failed, falling back:', e);
  }
  return 'helvetica';
}

// Best-effort LaTeX → readable text for PDF (jsPDF can't render MathJax). Keeps the
// math content, drops the $ / \( \) delimiters, and maps a few common commands.
// $...$ pairs are only unwrapped when the content actually looks like math
// (no spaces, or contains math operators) so currency text like
// "costs $10 and $20" is left untouched.
function pdfCleanText(t) {
  if (t === null || t === undefined) return '';
  return String(t)
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^\$]+)\$/g, (match, inner) => {
      if (!/\s/.test(inner) || /[\\^_{}=+*/<>≤≥]/.test(inner)) return inner;
      return match;
    })
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\pm/g, '±')
    .replace(/\\leq/g, '≤').replace(/\\geq/g, '≥').replace(/\\neq/g, '≠')
    .replace(/\\cdot/g, '·').replace(/\\sqrt/g, '√').replace(/\\infty/g, '∞')
    .replace(/\\left|\\right/g, '')
    .replace(/[{}]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// True binary PDF via the locally-bundled jsPDF (no runtime network requests).
function performPDFExport(quiz) {
  if (!quiz) return;
  if (!window.jspdf || !window.jspdf.jsPDF) {
    showToast("PDF engine not loaded. Reload the extension and try again.", "error");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const FONT = registerPdfFont(doc);

  // Embedded document metadata (shows in PDF readers' "Properties")
  doc.setProperties({
    title: quiz.title || 'Quiz',
    subject: 'Multiple-choice quiz',
    author: 'QuizBridge',
    creator: 'QuizBridge Chrome Extension'
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 56;
  const maxW = pageW - M * 2;
  let y = M;

  const ensure = (h) => { if (y + h > pageH - M) { doc.addPage(); y = M; } };
  const write = (text, opts = {}) => {
    const { x = M, size = 11, style = 'normal', rgb = [30, 41, 59], gap = 0, indent = 0 } = opts;
    doc.setFont(FONT, style);
    doc.setFontSize(size);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    const lines = doc.splitTextToSize(pdfCleanText(text), maxW - indent);
    const lh = size * 1.4;
    for (const ln of lines) { ensure(lh); doc.text(ln, x + indent, y); y += lh; }
    y += gap;
  };

  // Header
  write(quiz.title || 'Quiz', { size: 20, style: 'bold', rgb: [15, 23, 42], gap: 8 });
  doc.setFont(FONT, 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  ensure(18);
  doc.text('Name: _____________________    Date: ___________    Class: ___________', M, y);
  y += 16;
  doc.setDrawColor(203, 213, 225);
  ensure(8); doc.line(M, y, pageW - M, y); y += 18;

  // Questions
  quiz.questions.forEach((q, idx) => {
    const pm = getPrefixMapping(q.optionStyle, q.options.length);
    ensure(36);
    write(`${idx + 1}. ${q.question}`, { size: 12, style: 'bold', rgb: [15, 23, 42], gap: 4 });
    q.options.forEach((opt, oi) => {
      write(`${pm[oi]})  ${opt}`, { size: 11, indent: 18, gap: 2, rgb: [30, 41, 59] });
    });
    y += 8;
  });

  // Answer key (optional, on its own page)
  if (pdfAnswerKey && pdfAnswerKey.checked) {
    doc.addPage(); y = M;
    write('Answer Key & Explanations', { size: 16, style: 'bold', rgb: [15, 23, 42], gap: 10 });
    quiz.questions.forEach((q, idx) => {
      const pm = getPrefixMapping(q.optionStyle, q.options.length);
      ensure(28);
      write(`Question ${idx + 1}:  Option ${pm[q.answerIndex]} — ${q.options[q.answerIndex] || ''}`,
        { size: 11, style: 'bold', rgb: [22, 101, 52], gap: 2 });
      if (q.explanation && q.explanation !== 'No explanation provided.') {
        write(`Explanation: ${q.explanation}`, { size: 10, indent: 14, rgb: [71, 85, 105], gap: 8 });
      } else {
        y += 6;
      }
    });
  }

  // Footer on every page: "Page X of Y" (centered) + generation date (right)
  const totalPages = doc.getNumberOfPages();
  const dateStr = new Date().toLocaleDateString();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont(FONT, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`Page ${p} of ${totalPages}`, pageW / 2, pageH - 24, { align: 'center' });
    doc.text(dateStr, pageW - M, pageH - 24, { align: 'right' });
  }

  triggerBlobDownload(doc.output('blob'), quizFileName(quiz.title, '', 'pdf'), 'application/pdf');
}

function performMarkdownExport(quiz) {
  if (!quiz) return;
  
  let md = `# ${quiz.title}\n\n`;

  quiz.questions.forEach((q, idx) => {
    const prefixMapping = getPrefixMapping(q.optionStyle);
    md += `### ${idx + 1}. ${q.question}\n`;
    q.options.forEach((opt, oIdx) => {
      md += `* ${prefixMapping[oIdx]}) ${opt}\n`;
    });
    md += `\n* **Correct Answer:** Option ${prefixMapping[q.answerIndex]} (${q.options[q.answerIndex]})\n`;
    md += `* **Explanation:** ${q.explanation}\n\n`;
    md += `---\n\n`;
  });

  triggerBlobDownload(md, quizFileName(quiz.title, '', 'md'), 'text/markdown');
}


function performTxtExport(quiz) {
  if (!quiz) return;

  let txt = `Quiz: ${quiz.title}\n`;
  txt += `Generated on: ${new Date().toLocaleDateString()}\n`;
  txt += `=============================================================\n\n`;

  quiz.questions.forEach((q, idx) => {
    const prefixMapping = getPrefixMapping(q.optionStyle);
    txt += `${idx + 1}. ${q.question}\n`;
    q.options.forEach((opt, oIdx) => {
      txt += `   ${prefixMapping[oIdx]}) ${opt}\n`;
    });
    txt += `\nCorrect Answer: Option ${prefixMapping[q.answerIndex]} (${q.options[q.answerIndex]})\n`;
    txt += `Explanation: ${q.explanation}\n`;
    txt += `-------------------------------------------------------------\n\n`;
  });

  triggerBlobDownload(txt, quizFileName(quiz.title, '', 'txt'), 'text/plain');
}

function performJSONExport(quiz) {
  if (!quiz) return;
  const jsonStr = JSON.stringify(quiz, null, 2);
  triggerBlobDownload(jsonStr, quizFileName(quiz.title, '', 'json'), 'application/json');
}

// Ensure content.js is injected into all frames of the tab (including blob iframes).
// This is critical because blob:usercontent.goog iframe elements are loaded dynamically,
// and Chrome's manifest matches do not automatically inject into blob schemes.
async function ensureScriptsInjected(tabId) {
  return new Promise(resolve => {
    try {
      chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['src/utils.js', 'src/content.js']
      }, () => {
        // Silently consume errors (e.g. restricted frames)
        if (chrome.runtime.lastError) { /* ignore */ }
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

// Send a message to the top frame only (frameId=0). Resolves null on error.
function sendTabMessage(tabId, msg) {
  return new Promise(resolve => {
    try {
      chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }, (response) => {
        if (chrome.runtime.lastError) { resolve(null); return; }
        resolve(response);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

// Find the Chrome-assigned frameId of the quiz usercontent.goog iframe.
// Chrome's internal frameIds are NOT the same as the DOM iframe element order.
// We use window.location.href to detect blob:usercontent.goog iframe URLs.
async function findQuizFrameId(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.location.href
    });
    const quizFrame = results.find(r => r.result && r.result.includes('usercontent.goog'));
    qbLog('Frame scan results:', results.map(r => ({ frameId: r.frameId, url: r.result })));
    return quizFrame ? quizFrame.frameId : null;
  } catch (e) {
    console.error('[QuizBridge] findQuizFrameId error:', e);
    return null;
  }
}

// Send a message to a specific frameId. Resolves null on error.
function sendFrameMessage(tabId, frameId, msg) {
  return new Promise(resolve => {
    try {
      chrome.tabs.sendMessage(tabId, msg, { frameId }, (resp) => {
        if (chrome.runtime.lastError) { resolve(null); return; }
        resolve(resp);
      });
    } catch { resolve(null); }
  });
}

// Broadcast to ALL frames (both top + quiz iframe).
// First resolves a successful (success===true) response, or null.
async function sendToAllFrames(tabId, msg) {
  try {
    // Get all frames' URLs to find the quiz iframe's real frameId
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.location.href
    });
    const responses = await Promise.all(results.map(r => sendFrameMessage(tabId, r.frameId, msg)));
    return responses.find(r => r && r.success) || null;
  } catch (e) {
    console.error('[QuizBridge] sendToAllFrames error:', e);
    return null;
  }
}

function delayMs(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// Open a Studio quiz (top frame clicks it) then scrape it from the quiz iframe.
async function openAndScrapeStudioQuiz(tabId, id) {
  // Step 1: tell the top frame to click the quiz open
  await sendTabMessage(tabId, { action: 'openStudioItem', id });

  // Step 2: wait for the quiz DOM to render inside the iframe, then scrape.
  // We periodically re-run ensureScriptsInjected to ensure that when the blob
  // iframe is created dynamically, our content.js gets injected into it immediately.
  for (let attempt = 0; attempt < 30; attempt++) {
    await delayMs(600);
    
    // Inject scripts to all frames to cover the dynamically created blob iframe
    await ensureScriptsInjected(tabId);
    
    // Find the current frameId of the usercontent.goog iframe
    const quizFrameId = await findQuizFrameId(tabId);
    qbLog('Quiz iframe frameId (attempt ' + attempt + '):', quizFrameId);

    let res = null;
    if (quizFrameId !== null) {
      // Direct, fast path: message the exact frame we know is the quiz iframe
      res = await sendFrameMessage(tabId, quizFrameId, { action: 'scrapeInteractiveQuiz' });
    } else {
      // Fallback: scan all frames
      res = await sendToAllFrames(tabId, { action: 'scrapeInteractiveQuiz' });
    }
    
    if (res && res.success && res.quiz && res.quiz.questions && res.quiz.questions.length) {
      return res.quiz;
    }
    if (res && !res.success) {
      qbLog('scrapeInteractiveQuiz attempt', attempt, 'failed:', res.message);
    }
  }
  return null;
}


async function runExportProcess(formatName, performFn, button, originalText, successText) {
  if (exportMode === 'studio') {
    const checkedCbs = Array.from(studioQuizzesList.querySelectorAll('.studio-quiz-cb:checked'));
    const checkedIds = checkedCbs.map(cb => parseInt(cb.dataset.id, 10));
    if (checkedIds.length === 0) {
      showToast("Please select at least one quiz to export.", "error");
      return;
    }

    // Require Google sign-in up front (before doing the scraping work).
    if (formatName === 'gform' && !googleAccessToken) {
      document.querySelector('[data-tab="tab-settings"]').click();
      showToast("Sign in with Google first, then try Create Google Form again.", "info");
      return;
    }

    button.disabled = true;

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      // Open + scrape each selected quiz, one at a time (each opens in the
      // shared quiz iframe, so they can't be scraped in parallel).
      const quizzes = [];
      for (let i = 0; i < checkedIds.length; i++) {
        const id = checkedIds[i];
        const item = detectedStudioItems.find(it => it.id === id);
        const title = item ? item.title : `Quiz ${id + 1}`;
        button.textContent = `Scraping ${i + 1}/${checkedIds.length}...`;

        const quiz = await openAndScrapeStudioQuiz(tab.id, id);
        if (quiz && quiz.questions && quiz.questions.length) {
          quiz.title = title;
          quizzes.push(sanitizeQuizObject(quiz));
        }
      }

      if (quizzes.length === 0) {
        showToast("No quizzes could be read. Open a Quiz manually and try again.", "error");
        button.textContent = originalText;
        button.disabled = false;
        return;
      }

      if (combineQuizzes.checked) {
        const combinedTitle = quizzes.length > 1
          ? 'Combined ' + quizzes.map(q => q.title).join(' & ')
          : quizzes[0].title;
        const combinedQuiz = {
          title: combinedTitle,
          questions: []
        };
        quizzes.forEach(q => combinedQuiz.questions.push(...q.questions));
        await performFn(sanitizeQuizObject(combinedQuiz));
        showTemporaryButtonText(button, successText, originalText);
      } else {
        for (const q of quizzes) {
          await performFn(q);
        }
        showTemporaryButtonText(button, "All Saved!", originalText);
      }
    } catch (err) {
      showToast("Export error: " + err.message, "error");
      button.textContent = originalText;
      button.disabled = false;
    }
  } else {
    if (!currentQuiz) return;
    
    if (formatName === 'gform' && !googleAccessToken) {
      document.querySelector('[data-tab="tab-settings"]').click();
      showToast("Sign in with Google first, then try Create Google Form again.", "info");
      return;
    }

    button.textContent = "Processing...";
    button.disabled = true;
    
    try {
      const sanitized = sanitizeQuizObject(currentQuiz);
      await performFn(sanitized);
      showTemporaryButtonText(button, successText, originalText);
    } catch (err) {
      showToast("Export error: " + err.message, "error");
      button.textContent = originalText;
      button.disabled = false;
    }
  }
}

// Click Listeners
exportHTMLBtn.addEventListener('click', () => {
  runExportProcess('html', performHTMLExport, exportHTMLBtn, "Download HTML File", "HTML Downloaded!");
});

exportPDFBtn.addEventListener('click', () => {
  runExportProcess('pdf', performPDFExport, exportPDFBtn, "Download PDF", "PDF Downloaded!");
});

exportMarkdownBtn.addEventListener('click', () => {
  runExportProcess('markdown', performMarkdownExport, exportMarkdownBtn, "Markdown (.md)", "MD Saved!");
});

exportTxtBtn.addEventListener('click', () => {
  runExportProcess('txt', performTxtExport, exportTxtBtn, "Plain Text (.txt)", "TXT Saved!");
});

exportJSONBtn.addEventListener('click', () => {
  runExportProcess('json', performJSONExport, exportJSONBtn, "JSON Schema", "JSON Saved!");
});

exportGFormBtn.addEventListener('click', () => {
  runExportProcess('gform', performGFormExport, exportGFormBtn, "Create Google Form", "Form Created!");
});

// Helper: download files locally
function triggerBlobDownload(content, filename, contentType) {
  const blob = (content instanceof Blob) ? content : new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  
  if (chrome.downloads) {
    chrome.downloads.download({
      url: url,
      filename: filename,
      saveAs: false
    }, () => {
      void chrome.runtime.lastError;
      // Give Chrome time to read the blob, then release it (avoids leaking object URLs)
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    });
  } else {
    // Standard web link download fallback
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}



function showTemporaryButtonText(button, tempText, originalText) {
  button.textContent = tempText;
  button.disabled = true;
  setTimeout(() => {
    button.textContent = originalText;
    button.disabled = false;
  }, 1200);
}

// 6. Settings Panel & Google OAuth management
function setupSettingsListeners() {
  connectGoogleBtn.addEventListener('click', initiateGoogleOAuth);
  disconnectGoogleBtn.addEventListener('click', disconnectGoogleAccount);
}

function checkStoredGoogleToken() {
  if (chrome.identity && chrome.identity.getAuthToken) {
    chrome.identity.getAuthToken({ interactive: false }, (token) => {
      if (chrome.runtime.lastError || !token) {
        setGoogleConnectionStatus(false);
      } else {
        googleAccessToken = token;
        setGoogleConnectionStatus(true);
      }
    });
  }
}

function setGoogleConnectionStatus(connected) {
  if (connected) {
    driveStatusText.className = 'badge badge-success';
    driveStatusText.textContent = 'Connected';
    connectGoogleBtn.style.display = 'none';
    disconnectGoogleBtn.style.display = 'block';
    // Enable Google Forms button
    exportGFormBtn.disabled = false;
    exportGFormBtn.classList.remove('btn-disabled-google');
  } else {
    driveStatusText.className = 'badge badge-error';
    driveStatusText.textContent = 'Disconnected';
    connectGoogleBtn.style.display = 'block';
    disconnectGoogleBtn.style.display = 'none';
    googleAccessToken = null;
    // Disable Google Forms button visually
    exportGFormBtn.disabled = false; // Keep clickable so it can prompt sign-in
  }
}

function initiateGoogleOAuth() {
  if (!chrome.identity) {
    showToast("Google Identity API not available in local test mode.", "error");
    return;
  }

  setScanningStatus("Signing in with Google...");

  chrome.identity.getAuthToken({ interactive: true }, (token) => {
    if (chrome.runtime.lastError || !token) {
      const errMsg = chrome.runtime.lastError ? (chrome.runtime.lastError.message || JSON.stringify(chrome.runtime.lastError)) : "No token retrieved";
      console.error("OAuth Error Details:", errMsg);
      showToast("Sign-in failed: " + errMsg, "error");
      setGoogleConnectionStatus(false);
      scanActiveTab();
      return;
    }

    googleAccessToken = token;
    setGoogleConnectionStatus(true);
    scanActiveTab();
    showToast("Connected to Google!", "success");
  });
}

function disconnectGoogleAccount() {
  if (!googleAccessToken) return;

  // Revoke the token server-side so next sign-in will prompt account selection
  fetch(`https://accounts.google.com/o/oauth2/revoke?token=${googleAccessToken}`)
    .catch(() => {}); // Best-effort revocation
  
  // Remove locally cached token
  chrome.identity.removeCachedAuthToken({ token: googleAccessToken }, () => {
    googleAccessToken = null;
    setGoogleConnectionStatus(false);
    showToast("Disconnected from Google Account.", "info");
  });
}

// 7. Google Forms Creator (Forms API Calls)
//
// Sanitizes each question into a valid Forms API payload (the common cause of the
// "Google Forms Error (400)" was empty/duplicate option values or empty titles),
// and throws a descriptive Error on any API failure so the caller shows the exact
// root cause instead of a false "Form Created!".
async function performGFormExport(quiz) {
  if (!quiz) return;
  if (!googleAccessToken) {
    throw new Error('Not signed in to Google. Open Settings → Sign In first.');
  }

  const formTitle = (quiz.title || 'Quiz').toString().trim().slice(0, 300) || 'Quiz';

  // Step A: Create Form
  let formId;
  try {
    const formResponse = await fetch('https://forms.googleapis.com/v1/forms', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${googleAccessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ info: { title: formTitle, documentTitle: formTitle } })
    });
    if (!formResponse.ok) throw await buildGFormError(formResponse);
    formId = (await formResponse.json()).formId;
    if (!formId) throw new Error('Google did not return a form id.');
  } catch (err) {
    if (err instanceof TypeError) throw new Error('Network error contacting Google Forms. Check your connection.');
    throw err;
  }

  // Step B: Build a sanitized batch payload
  const batchRequests = [{
    updateSettings: {
      settings: { quizSettings: { isQuiz: true } },
      updateMask: 'quizSettings.isQuiz'
    }
  }];
  let currentIndex = 0;

  if (gformName.checked) batchRequests.push(createTextFieldRequest('Full Name', currentIndex++));
  if (gformEmail.checked) batchRequests.push(createTextFieldRequest('Email Address', currentIndex++));
  if (gformClass.checked) batchRequests.push(createTextFieldRequest('Class / Section', currentIndex++));

  let skipped = 0;
  quiz.questions.forEach((q) => {
    const built = buildGradedChoiceItem(q, currentIndex);
    if (!built) { skipped++; return; }
    batchRequests.push(built);
    currentIndex++;
  });

  if (currentIndex === (gformName.checked + gformEmail.checked + gformClass.checked)) {
    throw new Error('No valid questions to export (all were empty or malformed).');
  }

  // Step C: Execute batchUpdate
  try {
    const updateResponse = await fetch(`https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${googleAccessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ requests: batchRequests })
    });
    if (!updateResponse.ok) throw await buildGFormError(updateResponse);
  } catch (err) {
    if (err instanceof TypeError) throw new Error('Network error while adding questions to the form.');
    throw err;
  }

  if (skipped > 0) showToast(`Form created — ${skipped} malformed question(s) were skipped.`, 'info');
  window.open(`https://docs.google.com/forms/d/${formId}/edit`, '_blank');
}

// Build a valid graded RADIO item, or null if the question can't be represented.
// Forms rejects empty option values and duplicate option values with a 400, so we
// trim, drop empties, and de-duplicate while keeping the correct answer aligned.
function buildGradedChoiceItem(q, index) {
  const title = (q.question || '').toString().trim();
  if (!title) return null;

  const seen = new Set();
  const options = [];
  (q.options || []).forEach(o => {
    let v = (o === null || o === undefined ? '' : String(o)).trim();
    if (!v) return;
    if (seen.has(v)) { let n = 2; const base = v; while (seen.has(v)) v = `${base} (${n++})`; }
    seen.add(v);
    options.push(v);
  });
  while (options.length < 2) {
    const v = `Option ${options.length + 1}`;
    if (seen.has(v)) break;
    seen.add(v); options.push(v);
  }
  if (options.length < 2) return null;

  const ai = (typeof q.answerIndex === 'number') ? q.answerIndex : 0;
  const correctVal = options[Math.min(Math.max(ai, 0), options.length - 1)] || options[0];
  const feedback = (q.explanation && q.explanation !== 'No explanation provided.')
    ? String(q.explanation).slice(0, 1000) : '';

  const grading = {
    pointValue: 1,
    correctAnswers: { answers: [{ value: correctVal }] }
  };
  if (feedback) {
    grading.whenRight = { text: feedback };
    grading.whenWrong = { text: feedback };
  }

  return {
    createItem: {
      item: {
        title: title.slice(0, 4000),
        questionItem: {
          question: {
            required: true,
            choiceQuestion: { type: 'RADIO', options: options.map(v => ({ value: v })) },
            grading
          }
        }
      },
      location: { index }
    }
  };
}

// Read a failed Forms API response and return a descriptive Error (root cause).
// Handles the SERVICE_DISABLED special case (offers to open the activation page).
async function buildGFormError(response) {
  const status = response.status;
  let bodyText = '';
  try { bodyText = await response.text(); } catch (e) { /* ignore */ }
  console.error(`[QuizBridge] Google Forms API ${status}:`, bodyText);

  let apiMsg = '';
  let details = [];
  try {
    const j = JSON.parse(bodyText);
    apiMsg = j?.error?.message || '';
    details = j?.error?.details || [];
  } catch (e) { /* non-JSON body */ }

  if (status === 403 && /SERVICE_DISABLED/.test(bodyText)) {
    let activationUrl = 'https://console.developers.google.com/apis/api/forms.googleapis.com/overview';
    for (const d of details) { if (d.metadata?.activationUrl) { activationUrl = d.metadata.activationUrl; break; } }
    if (confirm("Google Forms API is not enabled in your Google Cloud project.\n\nClick OK to open the activation page, press ENABLE, wait 1–2 minutes, then try again.")) {
      window.open(activationUrl, '_blank');
    }
    return new Error('Google Forms API is disabled for your project. Enable it, then retry.');
  }
  if (status === 401) {
    setGoogleConnectionStatus(false);
    return new Error('Google session expired. Sign out and sign in again (Settings).');
  }
  if (status === 403) {
    return new Error('Google denied access (403): ' + (apiMsg || 'check the OAuth scopes / account.'));
  }
  if (status === 429) {
    return new Error('Rate limited by Google (429). Wait a minute and try again.');
  }
  if (status === 400) {
    return new Error('Google rejected the quiz data (400): ' + (apiMsg || 'invalid question or option payload.'));
  }
  return new Error(`Google Forms error ${status}: ` + (apiMsg || 'unexpected error.'));
}

// Helper for building un-graded text field requests
function createTextFieldRequest(title, index) {
  return {
    createItem: {
      item: {
        title: title,
        questionItem: {
          question: {
            required: true,
            textQuestion: {}
          }
        }
      },
      location: {
        index: index
      }
    }
  };
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;

  // Stack above any toasts already on screen instead of overlapping them
  const existing = document.querySelectorAll('.toast').length;
  if (existing > 0) {
    toast.style.bottom = `${20 + existing * 48}px`;
  }

  document.body.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('show');
  }, 10);

  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, 3500);
}


