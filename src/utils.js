// Shared utility and parsing functions for QuizBridge.

// Convert HTML-formatted quiz text to clean plain text lines
function stripHtmlToPlainText(html) {
  let text = html.replace(/\t/g, '\n');
  
  let optionCounter = 0;
  const olParts = text.split(/(<ol[^>]*>)/gi);
  let result = '';
  for (let i = 0; i < olParts.length; i++) {
    const part = olParts[i];
    if (/<ol[^>]*>/i.test(part)) {
      optionCounter = 0;
      result += '\n';
    } else {
      result += part.replace(/<li[^>]*>/gi, () => {
        const letter = String.fromCharCode(65 + (optionCounter % 26)); // A, B, C...
        optionCounter++;
        return '\n' + letter + ') ';
      });
    }
  }
  text = result;
  
  text = text.replace(/<\/li>/gi, '');
  text = text.replace(/<\/ol>/gi, '\n');
  text = text.replace(/<\/ul>/gi, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/p>/gi, '\n');
  text = text.replace(/<\/div>/gi, '\n');
  text = text.replace(/<\/h[1-6]>/gi, '\n');
  
  text = text.replace(/<[^>]+>/g, '');
  
  text = text.replace(/&amp;/g, '&');
  text = text.replace(/&lt;/g, '<');
  text = text.replace(/&gt;/g, '>');
  text = text.replace(/&quot;/g, '"');
  text = text.replace(/&#39;/g, "'");
  text = text.replace(/&nbsp;/g, ' ');
  
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(/\n\s*\n/g, '\n');
  
  return text.trim();
}

// Heuristic quiz parser (runs on text content scraped from DOM or manual paste)
function parseRawQuizText(text) {
  // Pre-process: Strip HTML tags if present, convert common HTML structures to plain text
  let processedText = text;
  
  // Check if input contains HTML tags
  if (/<[a-z][\s\S]*>/i.test(processedText)) {
    processedText = stripHtmlToPlainText(processedText);
  }

  const lines = processedText.split('\n')
    .map(line => line.replace(/"/g, '').trim())
    .filter(line => line.length > 0);
  
  let title = "Scraped Quiz";
  const questions = [];
  let currentQ = null;

  // Heuristic title detection
  if (lines.length > 0 && !isQuestionLine(lines[0]) && !isOptionLine(lines[0]) && !isAnswerLine(lines[0])) {
    title = lines[0].replace(/^#+\s*/, '');
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // While we are still collecting options for the current question, an option
    // line is matched BEFORE the new-question check. This prevents an option
    // that happens to end in "?" (e.g. "A) Is it Paris?") from being misread as
    // the start of a new question. Once an answer line is seen (rawAnswer set),
    // this guard releases and numbered lines like "2." start a new question.
    // Answer/explanation lines are excluded here because bulleted markdown forms
    // like "* **Correct Answer:** Option b" also match the bullet option pattern
    // and would otherwise be swallowed as an extra option.
    const treatAsOption = currentQ && currentQ.rawAnswer === null && isOptionLine(line) &&
      !isAnswerLine(line) && !isExplanationLine(line) &&
      (currentQ.options.length > 0 || isValidFirstOptionLabel(getOptionLabel(line)));

    if (treatAsOption) {
      if (currentQ.options.length === 0) {
        const prefixMatch = line.match(/^[\*\-•]?\s*(?:\*\*)?[\(\[]?([a-zA-Z0-9])[\)\]]?/);
        if (prefixMatch) {
          const char = prefixMatch[1];
          if (/^\d+$/.test(char)) {
            currentQ.optionStyle = "numeric";
          } else if (char === char.toLowerCase()) {
            currentQ.optionStyle = "lowercase";
          } else {
            currentQ.optionStyle = "uppercase";
          }
        }
      }
      currentQ.options.push(cleanOptionText(line));
    }
    else if (isQuestionLine(line)) {
      // Multi-line question support: a line that only qualifies as a question
      // because it ends with "?" (not a "Question"/"Sual"/numbered start) and
      // arrives while the current question has no options/answer yet is treated
      // as a CONTINUATION of the current question rather than a new one.
      const cleanedLine = line.replace(/^\*\*|\*\*$/g, '').replace(/^\*|\*$/g, '').trim();
      const isHardStart = /^(Question|Sual)\b/i.test(cleanedLine) || /^\d+[\.\:]/.test(cleanedLine);
      if (currentQ && !isHardStart && currentQ.options.length === 0 && currentQ.rawAnswer === null) {
        currentQ.question = (currentQ.question + ' ' + cleanQuestionText(line)).trim();
      } else {
        if (currentQ) {
          questions.push(finalizeQuestion(currentQ));
        }
        currentQ = {
          question: cleanQuestionText(line),
          options: [],
          rawAnswer: null,
          explanation: ""
        };
      }
    }
    else if (currentQ && isAnswerLine(line)) {
      currentQ.rawAnswer = extractAnswerLetter(line);
    } 
    else if (currentQ && (isExplanationLine(line) || currentQ.rawAnswer !== null)) {
      // Normalize md (bullets/bold) first so "* **Explanation:** ..." cleans fully.
      const cleanLine = stripMdForDetection(line).replace(/^(Explanation|İzah|Key|Justification):\s*/i, '');
      if (currentQ.explanation) {
        currentQ.explanation += " " + cleanLine;
      } else {
        currentQ.explanation = cleanLine;
      }
    }
  }

  if (currentQ) {
    questions.push(finalizeQuestion(currentQ));
  }

  return { title, questions };
}

function parseOptionLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // 1. Markdown bold prefix with dot, e.g. **A.** option or **A**. option or **A** option
  let match = trimmed.match(/^[\*\-•]?\s*\*\*([A-Z]|\d+)(?:\.\*\*|\*\*)\.?\s*(.*)$/i);
  if (match) return match[2].trim();

  // 2. Parentheses or brackets around letter/number: (A), (1), [A], [1]
  match = trimmed.match(/^[\*\-•]?\s*[\(\[]([A-Z]|\d+)[\)\]]\s*(.*)$/i);
  if (match) return match[2].trim();

  // 3. Letter/number followed by dot, parenthesis, colon, or dash: A. A) A: A- 1. 1) 1: 1-
  match = trimmed.match(/^[\*\-•]?\s*([A-Z]|\d+)[\)\.\:\-]\s*(.*)$/i);
  if (match) return match[2].trim();

  // 4. Letter/number followed by space (numbers alone prefixing text): e.g. "1 option" or "A option"
  match = trimmed.match(/^[\*\-•]?\s*([A-Z]|\d+)\s+(.*)$/i);
  if (match) {
    const label = match[1].toUpperCase();
    if (/[A-Z0-9]/.test(label)) {
      return match[2].trim();
    }
  }

  // 5. Leading bullet: * or - followed by text
  match = trimmed.match(/^[\*\-•]\s+(.*)$/);
  if (match) {
    return match[1].trim();
  }

  return null;
}

// Normalize a line for TYPE DETECTION: drop a leading list bullet and ALL
// markdown bold markers so classifiers match regardless of styling. The old
// edge-anchored strip (/^\*\*|\*\*$/) missed mid-line bold like
// "**Correct Answer:** Option B", making the answer silently default to A.
function stripMdForDetection(line) {
  return line
    .replace(/^\s*[\*\-•]\s+/, '')  // leading list bullet ("* ", "- ", "• ")
    .replace(/\*\*/g, '')            // all bold markers, wherever they sit
    .replace(/^\*|\*$/g, '')        // stray single asterisks at the edges
    .trim();
}

// Returns the option LABEL for a line ("A", "b", "3"), or null when the line is
// an unlabeled bullet or not an option at all. Mirrors parseOptionLine's patterns.
function getOptionLabel(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let m = trimmed.match(/^[\*\-•]?\s*\*\*([A-Z]|\d+)(?:\.\*\*|\*\*)\.?\s*(.*)$/i);
  if (m) return m[1];
  m = trimmed.match(/^[\*\-•]?\s*[\(\[]([A-Z]|\d+)[\)\]]\s*(.*)$/i);
  if (m) return m[1];
  m = trimmed.match(/^[\*\-•]?\s*([A-Z]|\d+)[\)\.\:\-]\s*(.*)$/i);
  if (m) return m[1];
  m = trimmed.match(/^[\*\-•]?\s*([A-Z]|\d+)\s+(.*)$/i);
  if (m) return m[1];
  return null; // plain bullet ("* text") or non-option
}

// A question's FIRST option must be labeled A/a/1 (or be an unlabeled bullet).
// Without this, prose is misread as an option: a wrapped question line such as
// "I: the input instruction?" matches the letter+separator pattern and would be
// prepended to the option list, shifting every answerIndex by one.
function isValidFirstOptionLabel(label) {
  if (label === null) return true; // unlabeled bullet list
  return /^[Aa1]$/.test(label);
}

function isQuestionLine(line) {
  const clean = stripMdForDetection(line);
  return /^(Question|Sual)\b/i.test(clean) || /^\d+[\.\:]/.test(clean) || clean.endsWith('?');
}

// Heuristics checks if block contains option prefix
function isOptionLine(line) {
  return parseOptionLine(line) !== null;
}

function isAnswerLine(line) {
  const clean = stripMdForDetection(line);
  return /^(Answer|Cavab|Key|Correct\s*Answer|Correct|Düzgün\s*Cavab|Düzgün)\s*[:=-]/i.test(clean);
}

function isExplanationLine(line) {
  const clean = stripMdForDetection(line);
  return /^(Explanation|İzah|Justification|Reasoning):\s*/i.test(clean);
}

function cleanQuestionText(line) {
  const clean = stripMdForDetection(line);
  return clean.replace(/^(Question|Sual|\d+)\s*[\d\.\:\-\)\s]+\s*/i, '').trim();
}

function cleanOptionText(line) {
  let cleaned = parseOptionLine(line);
  let opt = cleaned !== null ? cleaned : line.trim();
  
  // Clean recursively if there is another prefix (e.g. **A.** (A) option)
  let prevOpt = '';
  while (opt !== prevOpt) {
    prevOpt = opt;
    const nextClean = parseOptionLine(opt);
    if (nextClean !== null) {
      opt = nextClean;
    }
  }
  
  return opt.replace(/\s*correct\s*$/i, '').trim();
}

function extractAnswerLetter(line) {
  const clean = stripMdForDetection(line);
  const match = clean.match(/(?:Answer|Cavab|Key|Correct\s*Answer|Correct|Düzgün\s*Cavab|Düzgün)\s*[:=-]\s*(?:Option\s+)?([A-Z]|\d+)/i);
  return match ? match[1].toUpperCase() : null;
}

// Escapes raw '#' characters inside LaTeX/KaTeX math blocks by stripping the delimiters completely,
// since characters like '#N7:15' are PLC variables/addresses rather than actual mathematical expressions.
function fixMathLatex(text) {
  if (!text) return "";
  
  // 1. Strip delimiters if they contain '#'
  // \( ... \)
  let fixed = text.replace(/\\\(([\s\S]*?)\\\)/g, (match, content) => {
    if (content.includes('#')) return content.trim();
    return match;
  });
  
  // \[ ... \]
  fixed = fixed.replace(/\\\[([\s\S]*?)\\\]/g, (match, content) => {
    if (content.includes('#')) return content.trim();
    return match;
  });

  // $$ ... $$
  fixed = fixed.replace(/\$\$([\s\S]*?)\$\$/g, (match, content) => {
    if (content.includes('#')) return content.trim();
    return match;
  });

  // $ ... $
  fixed = fixed.replace(/\$([^\$\n]+?)\$/g, (match, content) => {
    if (content.includes('#')) return content.trim();
    return match;
  });

  return fixed;
}

function finalizeQuestion(q) {
  let answerIndex = 0;
  if (q.rawAnswer) {
    if (/^\d+$/.test(q.rawAnswer)) {
      const idx = parseInt(q.rawAnswer, 10) - 1;
      if (idx >= 0 && idx < q.options.length) {
        answerIndex = idx;
      }
    } else if (q.rawAnswer.length > 0) {
      const idx = q.rawAnswer.toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < q.options.length) {
        answerIndex = idx;
      }
    }
  }

  return {
    question: fixMathLatex(q.question),
    options: (q.options.length > 0 ? q.options : ["Option A", "Option B", "Option C", "Option D"]).map(opt => fixMathLatex(opt)),
    answerIndex: answerIndex,
    explanation: fixMathLatex(q.explanation.trim() || "No explanation provided."),
    optionStyle: q.optionStyle || "uppercase"
  };
}

// Removes Google's product branding (case-insensitive) and cleans LaTeX math
// formatting inside a string.
//
// Google renamed "NotebookLM" to "Gemini Notebook" on 2026-07-16, so scraped
// titles/questions can carry EITHER name depending on how old the notebook is
// and how far the UI rollout has reached. Both are scrubbed.
//
// The product also appends its own suffix to artifact titles — observed live as
// "<title> - Gemini Note" (singular, no "book"), the successor to the old
// "<title> - Note" / "- NotebookLM Quiz" forms — so Note/Notebook/plurals are all
// matched. Bare "Gemini" is deliberately NOT scrubbed: it would corrupt
// legitimate quiz content (e.g. "Which model is Gemini 2.5 Pro?").
function cleanTextString(text) {
  if (!text) return "";

  // 1. Strip math delimiters containing '#' (PLC registers)
  let cleaned = fixMathLatex(text);

  // 2. Remove all occurrences of the product name (old and new branding)
  cleaned = cleaned
    .replace(/Gemini\s+Note(book)?s?\b/gi, '')
    .replace(/NotebookLM/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  
  // 3. Remove any spaces before punctuation marks left over after scrubbing
  cleaned = cleaned.replace(/\s+([.,?!;])/g, '$1');
  
  // Clean up any remaining leading/trailing dashes, underscores or spaces from the scrubbing
  cleaned = cleaned.replace(/^[\s\-_]+|[\s\-_]+$/g, '');
  return cleaned || "Quiz";
}

// Cleans the entire quiz object structurally: strips math errors and scrubs the
// Gemini Notebook / NotebookLM product branding
function sanitizeQuizObject(quiz) {
  if (!quiz) return null;
  
  // Clean title
  const cleanTitle = cleanTextString(quiz.title || "Quiz");
  
  // Clean questions
  const cleanQuestions = (quiz.questions || []).map(q => {
    return {
      question: cleanTextString(q.question),
      options: (q.options || []).map(opt => cleanTextString(opt)),
      answerIndex: typeof q.answerIndex === 'number' ? q.answerIndex : 0,
      explanation: cleanTextString(q.explanation || "No explanation provided."),
      optionStyle: q.optionStyle || "uppercase"
    };
  });
  
  return {
    title: cleanTitle,
    questions: cleanQuestions,
    studentInfoConfig: quiz.studentInfoConfig,
    source: quiz.source
  };
}
