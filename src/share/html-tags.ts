/** One <meta>, <link> or <title> found in a document. */
export interface FoundTag {
  name: 'meta' | 'link' | 'title';
  /** Attribute names lower-cased; values entity-decoded. The first of a repeated attribute wins. */
  attributes: Map<string, string>;
  /** Text content, for <title>. */
  text: string;
  /** Whether the tag sat in the document head (explicit or implied), before <body> or </head>. */
  inHead: boolean;
  /** Character index of the tag's '<' in the source. */
  offset: number;
}

/** Elements whose content is raw text: skipped, except <title>, whose text is kept. */
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'title', 'textarea']);
const COLLECTED_ELEMENTS = new Set(['meta', 'link', 'title']);
/** Elements that may appear in the head; any other start tag implies <body>. */
const HEAD_ELEMENTS = new Set(['html', 'head', 'meta', 'link', 'title', 'script', 'style', 'base', 'noscript', 'template']);
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const ENTITY_PATTERN = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const TAG_NAME_PATTERN = /[a-z][a-z0-9-]*/iy;
const ATTRIBUTE_NAME_PATTERN = /[^\s"'>/=]+/y;
const UNQUOTED_VALUE_PATTERN = /[^\s>]+/y;
const WHITESPACE_PATTERN = /\s*/y;
const HEX_RADIX = 16;
const DECIMAL_RADIX = 10;
const MAX_CODE_POINT = 0x10ffff;

/** Decodes the common named entities and every numeric one; unknown names are left as written. */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY_PATTERN, (entity: string, body: string) => {
    const lowered = body.toLowerCase();
    let codePoint = Number.NaN;
    if (lowered.startsWith('#x')) {
      codePoint = Number.parseInt(lowered.slice(2), HEX_RADIX);
    } else if (lowered.startsWith('#')) {
      codePoint = Number.parseInt(lowered.slice(1), DECIMAL_RADIX);
    }
    const isValidCodePoint = Number.isInteger(codePoint) && codePoint > 0 && codePoint <= MAX_CODE_POINT;
    return isValidCodePoint ? String.fromCodePoint(codePoint) : NAMED_ENTITIES[lowered] ?? entity;
  });
}

/** Returns the text a sticky pattern matches at position, or an empty string. */
function matchAt(pattern: RegExp, source: string, position: number): string {
  pattern.lastIndex = position;
  return pattern.exec(source)?.[0] ?? '';
}

/** Reads the attributes of a start tag, from just after its name to its closing '>'. */
function readAttributes(source: string, start: number): { attributes: Map<string, string>; end: number } {
  const attributes = new Map<string, string>();
  let position = start;
  let finished = false;
  while (!finished && position < source.length) {
    position += matchAt(WHITESPACE_PATTERN, source, position).length;
    const character = source[position];
    if (character === undefined || character === '>') {
      finished = true;
    } else if (character === '/') {
      position += 1;
    } else {
      const name = matchAt(ATTRIBUTE_NAME_PATTERN, source, position) || character;
      position += name.length;
      position += matchAt(WHITESPACE_PATTERN, source, position).length;
      let value = '';
      if (source[position] === '=') {
        position += 1;
        position += matchAt(WHITESPACE_PATTERN, source, position).length;
        const quote = source[position];
        if (quote === '"' || quote === "'") {
          const closing = source.indexOf(quote, position + 1);
          const valueEnd = closing === -1 ? source.length : closing;
          value = source.slice(position + 1, valueEnd);
          position = valueEnd + 1;
        } else {
          value = matchAt(UNQUOTED_VALUE_PATTERN, source, position);
          position += value.length;
        }
      }
      const key = name.toLowerCase();
      if (!attributes.has(key)) {
        attributes.set(key, decodeEntities(value));
      }
    }
  }
  return { attributes, end: Math.min(position + 1, source.length) };
}

/** Returns the index just past the matching end tag of a raw-text element, and the text inside. */
function skipRawText(source: string, lowered: string, element: string, start: number): { text: string; end: number } {
  const closing = lowered.indexOf(`</${element}`, start);
  const textEnd = closing === -1 ? source.length : closing;
  const tagEnd = closing === -1 ? source.length : lowered.indexOf('>', closing);
  return { text: source.slice(start, textEnd), end: tagEnd === -1 ? source.length : tagEnd + 1 };
}

/** Advances past a comment, doctype or processing instruction starting at position. */
function skipMarkupDeclaration(source: string, position: number): number {
  const isComment = source.startsWith('<!--', position);
  const closing = isComment ? source.indexOf('-->', position + '<!--'.length) : source.indexOf('>', position);
  const closingLength = isComment ? '-->'.length : '>'.length;
  return closing === -1 ? source.length : closing + closingLength;
}

/**
 * Scans HTML for <meta>, <link> and <title>, noting whether each sat in the head. A tolerant
 * tokenizer, not a DOM parser: comments and raw-text elements (script, style) are skipped.
 */
export function findTags(source: string): FoundTag[] {
  const lowered = source.toLowerCase();
  const found: FoundTag[] = [];
  let inHead = true;
  let position = 0;
  while (position < source.length) {
    const tagStart = source.indexOf('<', position);
    if (tagStart === -1) {
      break;
    }
    const next = source[tagStart + 1] ?? '';
    if (next === '!' || next === '?') {
      position = skipMarkupDeclaration(source, tagStart);
      continue;
    }
    const isEndTag = next === '/';
    const nameStart = tagStart + (isEndTag ? 2 : 1);
    const tagName = matchAt(TAG_NAME_PATTERN, source, nameStart).toLowerCase();
    if (tagName === '') {
      position = tagStart + 1;
      continue;
    }
    const { attributes, end } = readAttributes(source, nameStart + tagName.length);
    position = end;
    if (isEndTag) {
      inHead = inHead && tagName !== 'head';
      continue;
    }
    inHead = inHead && HEAD_ELEMENTS.has(tagName);
    let text = '';
    if (RAW_TEXT_ELEMENTS.has(tagName)) {
      const raw = skipRawText(source, lowered, tagName, end);
      text = raw.text;
      position = raw.end;
    }
    if (COLLECTED_ELEMENTS.has(tagName)) {
      found.push({ name: tagName as FoundTag['name'], attributes, text: decodeEntities(text).trim(), inHead, offset: tagStart });
    }
  }
  return found;
}
