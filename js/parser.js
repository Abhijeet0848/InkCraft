/**
 * Verbatim Content Parser for Handwritten Color Notes.
 *
 * Guarantee: Never adds, removes, rewrites, or alters a single character
 * of the user's pasted content. Every parsed line's segments (or table cells)
 * concatenate back to the exact original line string.
 */

const CALLOUT_PREFIXES = [
  'note',
  'important',
  'remember',
  'tip',
  'warning',
  'caution',
  'example',
  'examples',
  'e.g.',
  'definition',
  'def',
  'formula',
  'theorem',
  'rule',
  'golden rule',
  'summary',
  'conclusion',
  'key point',
  'key takeaway',
  'fact',
  'answer',
  'ans',
  'question',
  'q',
  'hint',
  'trick',
  'mnemonic',
  'trap',
  'nta trap',
];

const CALLOUT_REGEX = new RegExp(
  `^(\\s*(?:⚠️\\s*)?(?:${CALLOUT_PREFIXES.map((p) => p.replace('.', '\\.')).join('|')})(?:\\s*\\([^)]+\\))?\\s*[:\\-])(.*)$`,
  'i'
);

const EMOJI_BANNER_REGEX = /^\s*(?:📘|📕|📗|📙|🚨|📊|🎯|🔥)\s+.+$/;
const WARN_HEADING_REGEX = /^\s*⚠️\s+.+$/;
const MARKDOWN_HEADING_REGEX = /^(\s*#{1,6}\s+)(.+)$/;
const NUMBERED_SECTION_REGEX = /^\s*\d+\.\s+[A-Z][^\n]{2,76}$/;
const NUMBERED_REGEX = /^(\s*(?:\d+[.)]|[a-zA-Z][.)]|[ivxIVX]+[.)])\s+)(.+)$/;
const BULLET_REGEX = /^(\s*(?:[-*•▪▸►◦‣→➤]|\[[ xX]\])\s+)(.+)$/;
const QUOTE_REGEX = /^(\s*>\s*)(.+)$/;
const KEY_VALUE_REGEX = /^([^:\n]{2,36}:)(\s+.*|)$/;

function isHeadingCandidate(line, prevLine, nextLine) {
  const trimmed = line.trim();
  if (!trimmed) return false;

  if (EMOJI_BANNER_REGEX.test(trimmed) && trimmed.length <= 120) return true;
  if (MARKDOWN_HEADING_REGEX.test(line)) return true;

  if (trimmed.length > 78) return false;
  if (BULLET_REGEX.test(line) || QUOTE_REGEX.test(line)) {
    return false;
  }

  // Numbered major topic heading like "1. Functional Dependencies & Candidate Keys"
  if (NUMBERED_SECTION_REGEX.test(trimmed) && !/[.;]$/.test(trimmed)) {
    return true;
  }

  if (NUMBERED_REGEX.test(line)) return false;

  // All caps short title (with at least 2 letters)
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 2 && trimmed === trimmed.toUpperCase() && !/[.!?]$/.test(trimmed)) {
    return true;
  }

  const prevIsBlank = prevLine === null || prevLine.trim() === '';
  const nextIsText = nextLine !== null && nextLine.trim() !== '';
  const looksLikeTitle =
    trimmed.length <= 62 &&
    !/[.;,]$/.test(trimmed) &&
    !/^(http|www\.)/i.test(trimmed) &&
    (prevIsBlank || (nextIsText && trimmed.endsWith(':')));

  if (looksLikeTitle && prevIsBlank && nextIsText) {
    return true;
  }

  if (/^(chapter|unit|module|section|topic|part|lesson|lecture)\s+\d+/i.test(trimmed)) {
    return true;
  }

  return false;
}

function splitKeyValueOrInline(text, baseRole) {
  const kvMatch = text.match(KEY_VALUE_REGEX);
  if (kvMatch && !/^https?:/i.test(text.trim())) {
    const label = kvMatch[1];
    const rest = kvMatch[2];
    const segs = [{ text: label, role: 'label' }];
    if (rest) segs.push({ text: rest, role: baseRole });
    return segs;
  }

  const inlineRegex = /(\*\*[^*]+\*\*|==[^=]+==|`[^`]+`)/g;
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = inlineRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), role: baseRole });
    }
    const token = match[0];
    let role = 'emphasis';
    if (token.startsWith('==')) role = 'inline-highlight';
    else if (token.startsWith('`')) role = 'code-inline';
    segments.push({ text: token, role });
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), role: baseRole });
  }

  return segments.length > 0 ? segments : [{ text, role: baseRole }];
}

function applyManualRanges(segments, manualRanges) {
  if (!manualRanges || manualRanges.length === 0) return segments;

  const fullText = segments.map((s) => s.text).join('');
  const len = fullText.length;
  if (len === 0) return segments;

  const charRoles = new Array(len);
  const charHighlights = new Array(len).fill(null);

  let pos = 0;
  for (const seg of segments) {
    for (let k = 0; k < seg.text.length; k++) {
      charHighlights[pos] = seg.highlight || null;
      charRoles[pos++] = seg.role;
    }
  }

  for (const range of manualRanges) {
    const start = Math.max(0, Math.min(len, range.start));
    const end = Math.max(start, Math.min(len, range.end));
    for (let k = start; k < end; k++) {
      charHighlights[k] = range.highlight;
    }
  }

  const out = [];
  let runStart = 0;
  for (let i = 1; i <= len; i++) {
    if (
      i === len ||
      charRoles[i] !== charRoles[runStart] ||
      charHighlights[i] !== charHighlights[runStart]
    ) {
      out.push({
        text: fullText.slice(runStart, i),
        role: charRoles[runStart],
        highlight: charHighlights[runStart],
      });
      runStart = i;
    }
  }
  return out;
}

/**
 * Detects contiguous blocks of tab-separated rows (>= 2 rows with >= 2 columns)
 * so pasted tables render as aligned handwritten tables instead of overflowing tabs.
 */
function detectTableBlocks(rawLines) {
  const tableInfo = new Map(); // lineIndex -> { tableId, isHeader, colCount }
  let i = 0;
  while (i < rawLines.length) {
    const cols = rawLines[i].includes('\t') ? rawLines[i].split('\t').length : 0;
    if (cols >= 2 && cols <= 8) {
      let j = i + 1;
      while (j < rawLines.length) {
        const c2 = rawLines[j].includes('\t') ? rawLines[j].split('\t').length : 0;
        if (c2 >= 2 && c2 <= 8) j++;
        else break;
      }
      if (j - i >= 2) {
        const tableId = i;
        let maxCols = 0;
        for (let k = i; k < j; k++) {
          maxCols = Math.max(maxCols, rawLines[k].split('\t').length);
        }
        for (let k = i; k < j; k++) {
          tableInfo.set(k, {
            tableId,
            isHeader: k === i,
            colCount: maxCols,
          });
        }
        i = j;
        continue;
      }
    }
    i++;
  }
  return tableInfo;
}

/**
 * Parses pasted content into styled handwritten note lines while preserving 100% verbatim text.
 */
export function parseVerbatimNotes(rawInput, options = {}) {
  const {
    smartColorize = true,
    lineOverrides = {},
    manualHighlights = {},
  } = options;

  const normalized = (rawInput || '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const tableMap = smartColorize ? detectTableBlocks(rawLines) : new Map();

  const parsedLines = rawLines.map((line, index) => {
    const prevLine = index > 0 ? rawLines[index - 1] : null;
    const nextLine = index < rawLines.length - 1 ? rawLines[index + 1] : null;
    const override = lineOverrides[index] || 'auto';

    if (line === '') {
      return {
        index,
        raw: '',
        kind: 'blank',
        override,
        highlightBg: null,
        boxStyle: false,
        segments: [{ text: '', role: 'body', highlight: null }],
      };
    }

    // Check table row first when in auto mode
    const tbl = override === 'auto' ? tableMap.get(index) : null;
    if (tbl) {
      const rawCells = line.split('\t');
      const cells = rawCells.map((cellText, colIdx) => {
        const role = tbl.isHeader
          ? 'heading'
          : colIdx === 0
          ? 'label'
          : 'body';
        return [{ text: cellText, role, highlight: null }];
      });

      return {
        index,
        raw: line,
        kind: 'table-row',
        tableId: tbl.tableId,
        isTableHeader: tbl.isHeader,
        tableColCount: tbl.colCount,
        override,
        highlightBg: null,
        boxStyle: false,
        cells,
        segments: [{ text: line, role: tbl.isHeader ? 'heading' : 'body', highlight: null }],
      };
    }

    let kind = 'body';
    let highlightBg = null;
    let boxStyle = false;
    let inkOverride = null;
    let segments = [{ text: line, role: 'body' }];

    if (override !== 'auto') {
      if (override === 'heading') {
        kind = 'heading';
        segments = [{ text: line, role: 'heading' }];
      } else if (override === 'subheading') {
        kind = 'subheading';
        segments = [{ text: line, role: 'subheading' }];
      } else if (override === 'callout-box') {
        kind = 'callout';
        boxStyle = true;
        segments = splitKeyValueOrInline(line, 'callout-body');
      } else if (override.startsWith('highlight-')) {
        kind = 'highlight';
        highlightBg = override.replace('highlight-', '');
        segments = splitKeyValueOrInline(line, 'body');
      } else if (override.startsWith('ink-')) {
        kind = 'custom-ink';
        inkOverride = override.replace('ink-', '');
        segments = [{ text: line, role: `ink-${inkOverride}` }];
      } else if (override === 'body') {
        kind = 'body';
        segments = [{ text: line, role: 'body' }];
      }
    } else if (smartColorize) {
      const mdMatch = line.match(MARKDOWN_HEADING_REGEX);
      if (mdMatch) {
        const hashes = mdMatch[1];
        kind = hashes.trim().length === 1 ? 'heading' : 'subheading';
        segments = [
          { text: hashes, role: 'muted-symbol' },
          { text: mdMatch[2], role: kind },
        ];
      } else if (EMOJI_BANNER_REGEX.test(line)) {
        kind = 'heading';
        segments = [{ text: line, role: 'heading' }];
      } else if (CALLOUT_REGEX.test(line)) {
        const m = line.match(CALLOUT_REGEX);
        kind = 'callout';
        const isTrap = /trap|warning|caution/i.test(m[1]);
        const hlColor = isTrap ? 'pink' : 'yellow';
        segments = [
          { text: m[1], role: 'callout-label', highlight: hlColor },
          ...splitKeyValueOrInline(m[2], 'callout-body'),
        ];
      } else if (WARN_HEADING_REGEX.test(line)) {
        kind = 'subheading';
        segments = [{ text: line, role: 'heading', highlight: 'pink' }];
      } else if (BULLET_REGEX.test(line)) {
        const m = line.match(BULLET_REGEX);
        kind = 'bullet';
        segments = [
          { text: m[1], role: 'bullet-marker' },
          ...splitKeyValueOrInline(m[2], 'body'),
        ];
      } else if (NUMBERED_SECTION_REGEX.test(line.trim())) {
        kind = 'subheading';
        segments = [{ text: line, role: 'subheading' }];
      } else if (NUMBERED_REGEX.test(line)) {
        const m = line.match(NUMBERED_REGEX);
        kind = 'numbered';
        segments = [
          { text: m[1], role: 'number-marker' },
          ...splitKeyValueOrInline(m[2], 'body'),
        ];
      } else if (QUOTE_REGEX.test(line)) {
        const m = line.match(QUOTE_REGEX);
        kind = 'quote';
        boxStyle = true;
        segments = [
          { text: m[1], role: 'muted-symbol' },
          ...splitKeyValueOrInline(m[2], 'accent'),
        ];
      } else if (isHeadingCandidate(line, prevLine, nextLine)) {
        kind = line.trim().endsWith(':') ? 'subheading' : 'heading';
        segments = [{ text: line, role: kind }];
      } else {
        segments = splitKeyValueOrInline(line, 'body');
        if (segments.some((s) => s.role === 'label')) {
          kind = 'keyvalue';
        }
      }
    }

    const withManual = applyManualRanges(segments, manualHighlights[index]);

    return {
      index,
      raw: line,
      kind,
      override,
      highlightBg,
      boxStyle,
      inkOverride,
      segments: withManual,
    };
  });

  const reconstructed = parsedLines
    .map((l) => {
      if (l.kind === 'table-row') {
        return l.cells.map((c) => c.map((s) => s.text).join('')).join('\t');
      }
      return l.segments.map((s) => s.text).join('');
    })
    .join('\n');

  const wordCount = normalized.trim()
    ? normalized.trim().split(/\s+/).length
    : 0;

  return {
    lines: parsedLines,
    verbatimVerified: reconstructed === normalized,
    charCount: normalized.length,
    wordCount,
    lineCount: rawLines.length,
  };
}
