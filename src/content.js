// QuizBridge - content.js
//
// This script runs in the top notebooklm.google.com frame AND (via
// "all_frames": true + a https://*.usercontent.goog/* match in manifest.json)
// inside the cross-origin iframe that hosts the interactive Quiz.

var IS_TOP_FRAME = (typeof window !== 'undefined' && window.top && window.self) ? (window.top === window.self) : true;
var CURRENT_URL = (typeof window !== 'undefined' && window.location) ? window.location.href : '';

// True when THIS frame is the usercontent.goog quiz iframe.
// We use URL-based detection so this works even before the quiz DOM renders.
// Check CURRENT_URL to correctly identify blob:usercontent.goog URLs.
// Added fallback for sandboxed/mock test environments.
function isQuizIframe() {
  const loc = (typeof window !== 'undefined' && window.location) ? window.location : { hostname: '' };
  const hostname = loc.hostname || '';
  return CURRENT_URL.includes('usercontent.goog') || hostname.includes('usercontent.goog');
}

// Find elements inside the current document or nested same-origin iframes recursively.
// Since Gemini Notebook often loads a shim.html that embeds the actual quiz in a nested
// same-origin iframe (which Chrome does not inject content scripts into by default),
// this function enables frame-transparent selector queries.
function querySelectorInFrames(selector) {
  let el = document.querySelector(selector);
  if (el) return el;
  const iframes = document.querySelectorAll('iframe');
  for (const iframe of iframes) {
    try {
      const doc = iframe.contentDocument || iframe.contentWindow.document;
      if (doc) {
        el = doc.querySelector(selector);
        if (el) return el;
      }
    } catch (_) {}
  }
  return null;
}

function querySelectorAllInFrames(selector) {
  let results = Array.from(document.querySelectorAll(selector));
  const iframes = document.querySelectorAll('iframe');
  for (const iframe of iframes) {
    try {
      const doc = iframe.contentDocument || iframe.contentWindow.document;
      if (doc) {
        results = results.concat(Array.from(doc.querySelectorAll(selector)));
      }
    } catch (_) {}
  }
  return results;
}

// True when the quiz DOM is actually rendered (questions visible).
function frameHasInteractiveQuiz() {
  return !!querySelectorInFrames('.quiz-container, multiple-choice-question, .answer-options .answer-btn, .question-text, quiz-question');
}

// True when the top frame currently hosts the quiz iframe (a quiz is open).
function topHostsQuizFrame() {
  return !!document.querySelector('app-viewer iframe, artifact-viewer iframe, iframe[src*="usercontent.goog"]');
}

// Set to true to enable verbose frame diagnostics in the DevTools console.
var QB_DEBUG = false;
if (QB_DEBUG) {
  console.log('[QuizBridge] content.js loaded in frame:', {
    url: CURRENT_URL,
    isTopFrame: IS_TOP_FRAME,
    isQuizIframe: isQuizIframe(),
    frameHasInteractiveQuiz: frameHasInteractiveQuiz()
  });
}

if (!window.hasQuizBridgeListener) {
  window.hasQuizBridgeListener = true;
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // --- Interactive quiz content: owned by the usercontent.goog iframe ---
    if (request.action === 'scrapeInteractiveQuiz') {
      // Only respond from the quiz iframe (URL-based, works before DOM renders)
      if (!isQuizIframe()) return false;
      if (QB_DEBUG) console.log('[QuizBridge] scrapeInteractiveQuiz received in quiz iframe, waiting for DOM...');
      scrapeInteractiveQuizFrame()
        .then(quiz => sendResponse(quiz
          ? { success: true, quiz: quiz }
          : { success: false, message: 'Quiz opened but no questions could be read. Check quiz DOM selectors.' }))
        .catch(err => {
          console.error('[QuizBridge] Interactive quiz scrape error:', err);
          sendResponse({ success: false, message: err.message });
        });
      return true;
    }

    // --- Single-quiz scrape (non-studio path) ---
    if (request.action === 'scrapeQuiz') {
      if (isQuizIframe()) {
        // A quiz iframe — scrape it structurally.
        scrapeInteractiveQuizFrame()
          .then(quiz => sendResponse(quiz
            ? { success: true, quiz: quiz }
            : { success: false, message: 'Quiz opened but no questions could be read.' }))
          .catch(err => sendResponse({ success: false, message: err.message }));
        return true;
      }
      if (IS_TOP_FRAME && !topHostsQuizFrame()) {
        // Top frame, no quiz open — fall back to the note/chat text scraper.
        scrapeQuizFromPageText()
          .then(quiz => sendResponse(quiz
            ? { success: true, quiz: quiz }
            : { success: false, message: 'No quiz detected in the active note or chat. Open a quiz, or use Manual Paste.' }))
          .catch(err => {
            console.error('Scraper Error:', err);
            sendResponse({ success: false, message: 'Scraper Error: ' + err.message });
          });
        return true;
      }
      return false; // defer to the frame that owns the quiz
    }

    if (request.action === 'getActiveQuizTitle') {
      if (!IS_TOP_FRAME) return false;
      sendResponse({ success: true, title: findActiveQuizTitle() });
      return true;
    }

    // --- Studio panel actions: top frame only ---
    if (request.action === 'detectStudio') {
      if (!IS_TOP_FRAME) return false;
      try {
        sendResponse({ success: true, items: getStudioItems() });
      } catch (err) {
        console.error('Studio detection error:', err);
        sendResponse({ success: false, message: err.message });
      }
      return true;
    }

    if (request.action === 'openStudioItem') {
      if (!IS_TOP_FRAME) return false;
      openStudioItem(request.id)
        .then(res => sendResponse(res))
        .catch(err => {
          console.error('openStudioItem error:', err);
          sendResponse({ success: false, message: err.message });
        });
      return true;
    }

    return false;
  });
}

// Main scraper controller
async function scrapeQuizFromPageText() {
  // 1. Try to find quiz content in open Note Editors or Note Panels
  const noteQuizText = extractTextFromNotes();
  if (noteQuizText) {
    const parsed = parseRawQuizText(noteQuizText);
    if (parsed && parsed.questions.length > 0) {
      parsed.source = 'Note';
      return parsed;
    }
  }

  // 2. Try to find quiz content in Chat Logs / Responses
  const chatQuizText = extractTextFromChats();
  if (chatQuizText) {
    const parsed = parseRawQuizText(chatQuizText);
    if (parsed && parsed.questions.length > 0) {
      parsed.source = 'Chat';
      return parsed;
    }
  }

  // 3. Try to scrape the current interactive Quiz Slide (if visible)
  const slideQuiz = await scrapeActiveQuizSlide();
  if (slideQuiz && slideQuiz.questions.length > 0) {
    slideQuiz.source = 'Interactive Slide';
    return slideQuiz;
  }

  // 4. Broad page-level fallback (scan text blocks for quiz patterns)
  const generalQuizText = scanPageForQuizPatterns();
  if (generalQuizText) {
    const parsed = parseRawQuizText(generalQuizText);
    if (parsed && parsed.questions.length > 0) {
      parsed.source = 'Page Heuristic';
      return parsed;
    }
  }

  return null;
}

// Scrape Note Panels / ContentEditables
function extractTextFromNotes() {
  // Gemini Notebook uses contenteditable for notes
  const editors = document.querySelectorAll('[contenteditable="true"], .note-content, .editor-content, .note-editor');
  for (const editor of editors) {
    const html = editor.innerHTML;
    if (!html) continue;
    const text = stripHtmlToPlainText(html);
    if (hasQuizStructure(text)) {
      return text;
    }
  }
  return null;
}

// Scrape Chat Message logs
function extractTextFromChats() {
  // Look for chat response cards
  const chatBubbles = document.querySelectorAll('[role="log"], .chat-message, .response-card, .message-content, p, div');
  for (const bubble of chatBubbles) {
    // Only check larger text blocks to avoid UI noise
    const text = bubble.innerText || bubble.textContent;
    if (text && text.length > 200 && hasQuizStructure(text)) {
      return text;
    }
  }
  return null;
}

// Helper to find the tracker element and parse current and total values
function findTracker() {
  const elements = Array.from(document.querySelectorAll('h1, h2, h3, h4, div, span'));
  for (const el of elements) {
    const text = (el.innerText || '').trim();
    if (!text || text.length > 50) continue; // Trackers are usually short
    
    // Check in order of specificity
    let match = text.match(/Question\s+(\d+)\s+of\s+(\d+)/i);
    if (match) {
      return { element: el, current: parseInt(match[1], 10), total: parseInt(match[2], 10) };
    }
    match = text.match(/\b(\d+)\s+of\s+(\d+)\b/i);
    if (match) {
      return { element: el, current: parseInt(match[1], 10), total: parseInt(match[2], 10) };
    }
    match = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
    if (match) {
      return { element: el, current: parseInt(match[1], 10), total: parseInt(match[2], 10) };
    }
    match = text.match(/Question\s+(\d+)/i);
    if (match) {
      return { element: el, current: parseInt(match[1], 10), total: null };
    }
  }
  return null;
}

// Helper to find navigation buttons (Previous/Next)
function findNavButton(direction) {
  const isPrev = direction === 'prev';
  const labelPattern = isPrev ? /prev/i : /next/i;
  
  const candidates = Array.from(document.querySelectorAll('button, [role="button"], a, div, span'));
  
  for (const el of candidates) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    
    const text = (el.innerText || '').trim();
    if (text) {
      if (isPrev && /^(previous|prev|back|<|←)$/i.test(text)) {
        return el;
      }
      if (!isPrev && /^(next|continue|>|→)$/i.test(text)) {
        return el;
      }
      if (isPrev && /\b(previous|prev)\b/i.test(text) && text.length < 20) {
        return el;
      }
      if (!isPrev && /\b(next)\b/i.test(text) && text.length < 20) {
        return el;
      }
    }
    
    const ariaLabel = el.getAttribute('aria-label') || '';
    if (ariaLabel && labelPattern.test(ariaLabel)) {
      return el;
    }
    
    const title = el.getAttribute('title') || '';
    if (title && labelPattern.test(title)) {
      return el;
    }

    const id = el.id || '';
    const className = typeof el.className === 'string' ? el.className : '';
    if ((id && labelPattern.test(id)) || (className && labelPattern.test(className))) {
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' || className.includes('btn') || className.includes('button')) {
        return el;
      }
    }
  }
  return null;
}

// Helper to wait for DOM updates when slide transitions
async function waitForSlideChange(oldTrackerText, oldQuestionText, maxWaitMs = 1500) {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    await delay(50);
    const currentTracker = findTracker();
    const currentTrackerText = currentTracker ? (currentTracker.element.innerText || '') : '';
    const currentQuestionText = getActiveQuestionText(currentTracker ? currentTracker.element : null) || '';
    if (currentTrackerText !== oldTrackerText || currentQuestionText !== oldQuestionText) {
      await delay(150); // additional settling delay
      return true;
    }
  }
  return false;
}

// Helper to get active question text
function getActiveQuestionText(questionHeader) {
  let container = document.body;
  if (questionHeader) {
    container = questionHeader.closest('div[class*="container"], div[class*="card"], div[class*="panel"]') || document.body;
  }
  const qTextElement = container === document.body
    ? querySelectorInFrames('h2, h3, div[class*="question-text"], div[class*="title"]')
    : container.querySelector('h2, h3, div[class*="question-text"], div[class*="title"]');
  if (qTextElement) {
    return qTextElement.innerText.trim();
  }
  if (questionHeader) {
    let sibling = questionHeader.nextElementSibling;
    while (sibling) {
      const text = (sibling.innerText || '').trim();
      if (text && !sibling.matches('.opts-wrapper, .opts-container, [role="radio"], button, div[class*="option"], div[class*="opts"]')) return text;
      sibling = sibling.nextElementSibling;
    }
  }
  return '';
}

// Helper to scrape a single slide's data
function scrapeSingleSlide(trackerEl) {
  const parentContainer = (trackerEl && trackerEl.closest('div[class*="container"], div[class*="card"], div[class*="panel"]')) || document.body;

  const questionText = getActiveQuestionText(trackerEl);
  if (!questionText) return null;

  const optionElements = parentContainer === document.body
    ? querySelectorAllInFrames('[role="radio"], [role="button"], button, div[class*="option"]')
    : parentContainer.querySelectorAll('[role="radio"], [role="button"], button, div[class*="option"]');
  const options = [];
  let answerIndex = 0;

  optionElements.forEach((optEl) => {
    const optText = (optEl.innerText || '').trim();
    if (optText && optText.length > 0 && !/^(Submit|Next|Hint|Previous|Explain|Save|Pin|Close|Cancel|Skip|Check|Show|View)/i.test(optText)) {
      if (trackerEl && optText === trackerEl.innerText.trim()) return;
      
      const cleanOpt = cleanOptionText(optText);
      if (cleanOpt) {
        options.push(cleanOpt);
        if (optEl.classList.contains('correct') || 
            optEl.classList.contains('is-correct') || 
            optEl.classList.contains('selected-correct') || 
            optEl.getAttribute('aria-checked') === 'true' || 
            optEl.innerHTML.includes('correct') ||
            optEl.getAttribute('data-correct') === 'true') {
          answerIndex = options.length - 1;
        }
      }
    }
  });

  let explanation = '';
  const feedbackBoxes = parentContainer === document.body
    ? querySelectorAllInFrames('[class*="feedback"], [class*="explanation"], div')
    : parentContainer.querySelectorAll('[class*="feedback"], [class*="explanation"], div');
  for (const box of feedbackBoxes) {
    const text = box.innerText || '';
    if (text && (text.includes('Correct!') || text.includes('Incorrect') || text.includes('Explanation') || text.includes('İzah'))) {
      explanation = text.replace(/^(Correct\!|Incorrect|Explanation|İzah):\s*/i, '').trim();
      break;
    }
  }

  return {
    question: questionText,
    options: options.length > 0 ? options : ["Option A", "Option B", "Option C", "Option D"],
    answerIndex: answerIndex,
    explanation: explanation || "Click 'Explain' or submit to view explanation."
  };
}

// Scrape active interactive quiz slide (if visible)
async function scrapeActiveQuizSlide() {
  const tracker = findTracker();

  // Single-slide fallback: if no tracker exists, scrape just the active slide.
  if (!tracker) {
    const slideData = scrapeSingleSlide(null);
    if (slideData && slideData.question) {
      return {
        title: document.title || "Interactive Slide Quiz",
        questions: [slideData]
      };
    }
    return null;
  }

  // Rewind to slide 1 using "Previous" button if the starting index is greater than 1.
  if (tracker.current > 1) {
    let prevButton = findNavButton('prev');
    if (prevButton) {
      let lastCurrent = tracker.current;
      while (lastCurrent > 1) {
        const oldTrackerText = tracker.element.innerText || '';
        const oldQuestionText = getActiveQuestionText(tracker.element) || '';
        
        clickElement(prevButton);
        
        const changed = await waitForSlideChange(oldTrackerText, oldQuestionText);
        if (!changed) {
          break;
        }
        
        const updatedTracker = findTracker();
        if (!updatedTracker || updatedTracker.current >= lastCurrent) {
          break;
        }
        lastCurrent = updatedTracker.current;
        prevButton = findNavButton('prev');
      }
    }
  }

  // Click the "Next" button iteratively to traverse forward.
  const questionsMap = new Map();
  let reachedEnd = false;
  let loopCount = 0;
  const maxLoops = 100;

  while (!reachedEnd && loopCount < maxLoops) {
    loopCount++;
    
    const currentTracker = findTracker();
    const trackerEl = currentTracker ? currentTracker.element : null;
    const slideData = scrapeSingleSlide(trackerEl);
    if (slideData && slideData.question) {
      questionsMap.set(slideData.question.trim().toLowerCase(), slideData);
    }
    
    // Check if we reached the end based on tracker total
    if (currentTracker && currentTracker.total && currentTracker.current >= currentTracker.total) {
      reachedEnd = true;
      break;
    }
    
    let nextButton = findNavButton('next');
    if (!nextButton || nextButton.disabled || nextButton.getAttribute('aria-disabled') === 'true') {
      reachedEnd = true;
      break;
    }
    
    const oldTrackerText = trackerEl ? (trackerEl.innerText || '') : '';
    const oldQuestionText = slideData ? (slideData.question || '') : '';
    
    clickElement(nextButton);
    
    const changed = await waitForSlideChange(oldTrackerText, oldQuestionText);
    if (!changed) {
      reachedEnd = true;
      break;
    }
    
    const postClickTracker = findTracker();
    if (currentTracker && postClickTracker && postClickTracker.current <= currentTracker.current) {
      reachedEnd = true;
      break;
    }
  }

  if (questionsMap.size === 0) return null;
  return {
    title: document.title || "Interactive Slide Quiz",
    questions: Array.from(questionsMap.values())
  };
}

// Scan entire page body text blocks using a sliding text heuristic
function scanPageForQuizPatterns() {
  const allElements = document.querySelectorAll('div, section, article');
  let bestBlock = null;
  let maxScore = 0;

  allElements.forEach(el => {
    // Only check containers with substantial text
    if (el.children && el.children.length > 0 && el.children.length < 50) {
      const html = el.innerHTML || '';
      const text = stripHtmlToPlainText(html);
      if (text.length > 150 && text.length < 10000) {
        let score = 0;
        if (/Question\s+\d+/i.test(text)) score += 10;
        if (/Sual\s+\d+/i.test(text)) score += 10;
        if (/A\)\s+/i.test(text)) score += 5;
        if (/B\)\s+/i.test(text)) score += 5;
        if (/Answer\s*:/i.test(text)) score += 8;
        if (/Correct\s*Answer/i.test(text)) score += 8;
        if (/Explanation\s*:/i.test(text)) score += 8;

        if (score > maxScore) {
          maxScore = score;
          bestBlock = text;
        }
      }
    }
  });

  return maxScore > 20 ? bestBlock : null;
}



// Heuristics checks if block contains quiz-like patterns
function hasQuizStructure(text) {
  if (!text || text.length < 100) return false;
  
  // Check if it has at least one question marker and choice marker
  const hasQuestion = /Question|Sual|\d+\?/i.test(text) || text.includes('?');
  const hasChoices = /[A-F][\)\.\:\-\s]\s*\w+/i.test(text);
  
  return hasQuestion && hasChoices;
}



window.scrapedStudioItems = [];

// Detect Studio artifacts in the Gemini Notebook Studio panel.
//
// Verified against a real Gemini Notebook DOM (studio_panel.html): each Studio
// artifact is rendered as one of two custom elements:
//   <artifact-library-item>  — generated artifacts (Quiz, Flashcards, Audio, ...)
//   <artifact-library-note>   — user notes
// and each contains a stable inner structure:
//   button.artifact-stretched-button  -> the element to click to open it
//   mat-icon.artifact-icon (text)     -> the artifact TYPE ("quiz", "sticky_note_2", ...)
//   .artifact-title                   -> the display title
//   .artifact-details                 -> e.g. "4 sources · 91d ago"
//
// This keys off those stable hooks instead of fuzzy text scanning (the old
// approach invented phantom items like "Search results" and mis-classified
// notes as quizzes because a card's innerHTML happened to contain "quiz").
// We surface ONLY quizzes — the artifact whose icon text is exactly "quiz".
function getStudioItems() {
  window.scrapedStudioItems = [];
  const detected = [];

  let cards = Array.from(document.querySelectorAll('artifact-library-item, artifact-library-note'));
  // Fallback if Google renames the custom elements but keeps the content class.
  if (cards.length === 0) {
    cards = Array.from(document.querySelectorAll('.artifact-primary-content'))
      .map(el => el.closest('artifact-library-item, artifact-library-note') || el.parentElement || el);
  }

  cards.forEach(card => {
    const iconEl = card.querySelector('mat-icon.artifact-icon');
    const type = iconEl ? (iconEl.textContent || '').trim() : '';

    const titleEl = card.querySelector('.artifact-title');
    const title = titleEl ? (titleEl.textContent || '').trim() : '';
    if (!title) return;

    // Only surface quizzes. Gemini Notebook uses the "quiz" material-symbol icon for
    // quiz artifacts; notes use "sticky_note_2", audio "graphic_eq", etc.
    if (type !== 'quiz') return;

    if (detected.some(item => item.title === title)) return;

    const detailsEl = card.querySelector('.artifact-details');
    const meta = detailsEl ? (detailsEl.textContent || '').replace(/\s+/g, ' ').trim() : '';

    const clickTarget =
      card.querySelector('button.artifact-stretched-button') ||
      card.querySelector('.artifact-item-button') ||
      card;

    window.scrapedStudioItems.push(clickTarget);
    detected.push({
      id: window.scrapedStudioItems.length - 1,
      title: title,
      meta: meta,
      isQuiz: true
    });
  });

  return detected;
}

function clickElement(el) {
  if (!el) return;
  el.click();
  try {
    const events = ['mousedown', 'mouseup', 'click'];
    events.forEach(name => {
      const ev = new MouseEvent(name, {
        bubbles: true,
        cancelable: true,
        view: window
      });
      el.dispatchEvent(ev);
    });
  } catch (err) {
    console.error("Custom click event failed:", err);
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Top-frame action: click a detected Studio quiz to open it, then wait for the
// quiz iframe to appear. The actual scraping happens separately, inside the
// iframe (see scrapeInteractiveQuizFrame), because the quiz is cross-origin and
// unreadable from here.
async function openStudioItem(id) {
  const el = window.scrapedStudioItems[id];
  if (!el) return { success: false, message: 'Studio item not found. Please rescan.' };

  clickElement(el);

  // Wait for the artifact/quiz viewer iframe to be present.
  for (let i = 0; i < 60; i++) { // up to ~6s
    await delay(100);
    if (topHostsQuizFrame()) {
      await delay(500); // give the iframe time to start & inject the content script
      return { success: true };
    }
  }
  return { success: false, message: 'The quiz viewer did not open in time.' };
}

// ---------- Interactive Quiz scraper (runs INSIDE the usercontent.goog iframe) ----------
// Verified against a real Gemini Notebook quiz DOM (quiz_iframe.html). Structure:
//   .quiz-container > quiz-question > multiple-choice-question
//     .question-counter span            -> "1 / 30"
//     h1.question-text                  -> the question
//     .answer-options button.answer-btn -> options (each: .answer-prefix + .answer-text)
//     button.answer-btn.correct         -> the correct option
//     .answer-btn .rationale            -> per-option explanation
//     .next-btn                         -> advance to the next question
//
// Gemini Notebook hides the correct answer and rationale until a choice is made, so
// we click one option per slide to reveal them, read the answer, then advance.
// Side effect: this fully answers the quiz (the user can "Retake" afterwards).

function quizGetCounter() {
  const c = querySelectorInFrames('.question-counter');
  if (!c) return null;
  const m = (c.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
  return m ? { current: parseInt(m[1], 10), total: parseInt(m[2], 10) } : null;
}

function quizGetQuestionText() {
  const q = querySelectorInFrames('multiple-choice-question .question-text, .question-text');
  return q ? (q.textContent || '').trim() : '';
}

function quizExtractCurrent() {
  const mcq = querySelectorInFrames('multiple-choice-question') || document;
  const qEl = mcq.querySelector('.question-text');
  const question = qEl ? (qEl.textContent || '').trim() : '';
  if (!question) return null;

  const btns = Array.from(mcq.querySelectorAll('.answer-options .answer-btn'));
  const options = [];
  let answerIndex = -1;
  let explanation = '';
  let optionStyle = 'uppercase';

  btns.forEach((btn, i) => {
    const t = btn.querySelector('.answer-text');
    options.push(t ? (t.textContent || '').trim() : (btn.textContent || '').trim());

    const pfx = btn.querySelector('.answer-prefix');
    if (pfx) {
      const p = (pfx.textContent || '').trim().replace(/[.):\-]/g, '');
      if (/^\d+$/.test(p)) optionStyle = 'numeric';
      else if (p && p === p.toLowerCase()) optionStyle = 'lowercase';
      else if (p) optionStyle = 'uppercase';
    }

    if (btn.classList.contains('correct')) {
      answerIndex = i;
      const r = btn.querySelector('.rationale');
      if (r) explanation = (r.textContent || '').trim();
    }
  });

  if (answerIndex < 0) answerIndex = 0;
  if (options.length === 0) options.push('Option A', 'Option B', 'Option C', 'Option D');

  return {
    question,
    options,
    answerIndex,
    explanation: explanation || 'No explanation provided.',
    optionStyle
  };
}

// Click one option to reveal the correct answer + rationale (no-op if already revealed).
async function quizRevealAnswer() {
  if (querySelectorInFrames('.answer-options .answer-btn.correct')) return;
  const btns = Array.from(querySelectorAllInFrames('.answer-options .answer-btn'));
  const clickable = btns.find(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
  if (!clickable) return;
  clickElement(clickable);
  for (let i = 0; i < 40; i++) {
    await delay(50);
    if (querySelectorInFrames('.answer-options .answer-btn.correct')) return;
  }
}

function quizFindNext() {
  return querySelectorInFrames('.next-btn') ||
    Array.from(querySelectorAllInFrames('button')).find(b => {
      const t = (b.textContent || '').trim().toLowerCase();
      const a = (b.getAttribute('aria-label') || '').toLowerCase();
      return /^next\b/.test(t) || /next question/.test(a);
    }) || null;
}

async function quizGoNext(prevCounter, prevQuestion) {
  const next = quizFindNext();
  if (!next || next.disabled) return false;
  clickElement(next);
  for (let i = 0; i < 40; i++) {
    await delay(50);
    const c = quizGetCounter();
    if (prevCounter && c && c.current > prevCounter.current) return true;
    const qt = quizGetQuestionText();
    if (qt && qt !== prevQuestion) return true;
  }
  return false;
}

// Helper to extract the entire quiz directly from the Angular app-root's data-app-data
// attribute. This contains all questions, options, correct answers, and explanations,
// enabling instant and 100% accurate exports without needing to simulate clicks.
function scrapeQuizFromAppData() {
  const appRoot = querySelectorInFrames('app-root');
  if (!appRoot) return null;
  const rawData = appRoot.getAttribute('data-app-data');
  if (!rawData) return null;
  
  try {
    const data = JSON.parse(rawData);
    if (data && Array.isArray(data.quiz)) {
      if (QB_DEBUG) console.log('[QuizBridge] Found embedded app-data quiz. Parsing...');
      const questions = data.quiz.map(q => {
        const answerOptions = Array.isArray(q.answerOptions) ? q.answerOptions : [];
        const options = answerOptions.map(opt => opt.text);
        const correctIndex = answerOptions.findIndex(opt => opt.isCorrect);
        // Extract correct explanation/rationale
        const correctOpt = answerOptions.find(opt => opt.isCorrect);
        const explanation = correctOpt ? correctOpt.rationale : '';
        return {
          question: q.question,
          options: options,
          answerIndex: correctIndex >= 0 ? correctIndex : 0,
          explanation: explanation || 'No explanation provided.',
          optionStyle: 'uppercase'
        };
      }).filter(q => q.question && q.options.length >= 2);
      if (questions.length > 0) {
        return {
          title: document.title || 'Active Quiz',
          questions: questions,
          source: 'AppData'
        };
      }
    }
  } catch (e) {
    console.error('[QuizBridge] scrapeQuizFromAppData parsing failed:', e);
  }
  return null;
}

async function scrapeInteractiveQuizFrame() {
  // Wait for the quiz to render inside this iframe.
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (frameHasInteractiveQuiz()) { ready = true; break; }
    await delay(100);
  }
  if (!ready) return null;

  // Step 1: Try instant AppData extraction first (extremely reliable and clean)
  const appDataQuiz = scrapeQuizFromAppData();
  if (appDataQuiz) {
    if (QB_DEBUG) console.log('[QuizBridge] Successfully exported quiz instantly from Angular AppData!');
    return appDataQuiz;
  }

  // Step 2: Fall back to traversal walk if AppData is not present
  if (QB_DEBUG) console.log('[QuizBridge] AppData not found or failed to parse. Falling back to traversal click walk...');
  if (!quizGetQuestionText()) {
    for (let i = 0; i < 20; i++) {
      await delay(100);
      if (quizGetQuestionText()) break;
    }
  }

  const questionsMap = new Map();
  const startCounter = quizGetCounter();
  const total = startCounter ? startCounter.total : null;
  const maxLoops = (total || 80) + 5;

  let guard = 0;
  while (guard++ < maxLoops) {
    for (let i = 0; i < 20 && !quizGetQuestionText(); i++) await delay(50);

    await quizRevealAnswer();
    const q = quizExtractCurrent();
    if (q && q.question && !questionsMap.has(q.question)) {
      questionsMap.set(q.question, q);
    }

    const counter = quizGetCounter();
    if (counter && counter.total && counter.current >= counter.total) break;

    const moved = await quizGoNext(counter, q ? q.question : '');
    if (!moved) break;
  }

  const questions = Array.from(questionsMap.values());
  if (questions.length === 0) return null;

  return {
    title: document.title || 'Active Quiz',
    questions: questions,
    source: 'ClickWalk'
  };
}

// Find actual quiz title from the parent/top frame DOM elements
function findActiveQuizTitle() {
  // 1. Look for selected card title in sidebar/library
  const activeCard = document.querySelector(
    'artifact-library-note[class*="selected"] .artifact-title, ' +
    'artifact-library-item[class*="selected"] .artifact-title, ' +
    '.artifact-library-note.selected .artifact-title, ' +
    '.artifact-library-item.selected .artifact-title, ' +
    'div[class*="selected"] .artifact-title, ' +
    'button[class*="selected"] .artifact-title'
  );
  if (activeCard) {
    const title = (activeCard.textContent || '').trim();
    if (title && !/Question\s+\d+/i.test(title) && !/\d+\s*\/\s*\d+/.test(title) && title.length < 100) {
      return title;
    }
  }
  
  // 2. Look for open viewer headers or active viewer section titles
  const viewerTitleEl = document.querySelector(
    'artifact-viewer-header .artifact-title, ' +
    'app-viewer-header .title, ' +
    '.viewer-title, ' +
    '.artifact-viewer .artifact-title'
  );
  if (viewerTitleEl) {
    const title = (viewerTitleEl.textContent || '').trim();
    if (title && !/Question\s+\d+/i.test(title) && !/\d+\s*\/\s*\d+/.test(title) && title.length < 100) {
      return title;
    }
  }
  
  // 3. Fallback: document.title if not dynamic slide numbers
  if (document.title && !/Question\s+\d+/i.test(document.title) && !/\d+\s*\/\s*\d+/.test(document.title) && document.title.length < 100) {
    return document.title.trim();
  }
  
  return null;
}
