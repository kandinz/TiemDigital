export type SvgValidationResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: string };

const BLOCKED_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'portal',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'handler',
  'listener',
  'import',
]);

const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'poster', 'data']);
const ANIMATION_VALUE_ATTRIBUTES = new Set(['from', 'to', 'values', 'by']);
const IMAGE_TAG_NAMES = new Set(['image', 'feimage']);
const SAFE_RASTER_DATA_URI_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i;
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
};

function getLocalName(name: string): string {
  const colonIdx = name.lastIndexOf(':');
  return (colonIdx >= 0 ? name.slice(colonIdx + 1) : name).toLowerCase();
}

function getPrefix(name: string): string {
  const colonIdx = name.indexOf(':');
  return colonIdx > 0 ? name.slice(0, colonIdx) : '';
}

function decodeXmlEntitiesOnce(value: string): string {
  return value.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, (match, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return match;
    }
    const lower = String(named).toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
  });
}

function decodeXmlEntities(value: string): string {
  let current = value;
  for (let i = 0; i < 2; i += 1) {
    const next = decodeXmlEntitiesOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

function compactControls(value: string): string {
  return value.replace(/[\u0000-\u0020]+/g, '');
}

function decodeCssEscapes(value: string): string {
  return value
    .replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return '';
    })
    .replace(/\\([^\n\r\f0-9a-fA-F])/g, '$1');
}

function isSafeUrlTarget(target: string, allowRasterDataUri: boolean): boolean {
  const trimmed = target.trim();
  const compacted = compactControls(trimmed);
  if (!compacted || compacted.startsWith('#')) {
    return true;
  }
  if (allowRasterDataUri && SAFE_RASTER_DATA_URI_PATTERN.test(compacted)) {
    return true;
  }
  return false;
}

function validateCssText(rawCss: string): string | null {
  const decoded = decodeXmlEntities(rawCss);
  const withoutComments = decoded.replace(/\/\*[\s\S]*?\*\//g, '');
  const normalized = decodeCssEscapes(withoutComments);

  if (/@import\b/i.test(normalized)) {
    return 'SVG CSS @import rules are not allowed';
  }
  if (/(?:javascript|vbscript)\s*:/i.test(normalized)) {
    return 'SVG CSS script protocols are not allowed';
  }
  if (/expression\s*\(/i.test(normalized)) {
    return 'SVG CSS expression() is not allowed';
  }
  if (/(?:behavior|-moz-binding)\s*:/i.test(normalized)) {
    return 'SVG CSS legacy behavior rules are not allowed';
  }
  if (/\burl\s*\([^)]*$/i.test(normalized)) {
    return 'SVG contains malformed CSS url() reference';
  }

  const urlRegex = /\burl\s*\(([^)]*)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(normalized)) !== null) {
    let target = match[1].trim();
    if (
      (target.startsWith('"') && target.endsWith('"') && target.length >= 2) ||
      (target.startsWith("'") && target.endsWith("'") && target.length >= 2)
    ) {
      target = target.slice(1, -1).trim();
    }
    if (!isSafeUrlTarget(target, true)) {
      return 'SVG CSS url() must only reference local fragments or safe raster data URIs';
    }
  }

  return null;
}

function findTagEnd(source: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function isNameChar(ch: string): boolean {
  return /[a-zA-Z0-9_.:-]/.test(ch);
}

function isNameStartChar(ch: string): boolean {
  return /[a-zA-Z_:]/.test(ch);
}

interface ParsedTag {
  name: string;
  localName: string;
  prefix: string;
  selfClosing: boolean;
  attributes: Array<{ name: string; rawValue: string }>;
}

function parseStartTag(tagBody: string): { ok: true; tag: ParsedTag } | { ok: false; error: string } {
  let i = 0;
  if (i >= tagBody.length || !isNameStartChar(tagBody[i])) {
    return { ok: false, error: 'Invalid SVG element name' };
  }
  const nameStart = i;
  while (i < tagBody.length && isNameChar(tagBody[i])) {
    i += 1;
  }
  const name = tagBody.slice(nameStart, i);
  const attributes: Array<{ name: string; rawValue: string }> = [];
  let selfClosing = false;

  while (i < tagBody.length) {
    while (i < tagBody.length && /\s/.test(tagBody[i])) {
      i += 1;
    }
    if (i >= tagBody.length) break;
    if (tagBody[i] === '/') {
      i += 1;
      while (i < tagBody.length && /\s/.test(tagBody[i])) {
        i += 1;
      }
      if (i !== tagBody.length) {
        return { ok: false, error: 'Malformed self-closing SVG tag' };
      }
      selfClosing = true;
      break;
    }

    if (!isNameStartChar(tagBody[i])) {
      return { ok: false, error: 'Invalid SVG attribute name' };
    }
    const attrStart = i;
    while (i < tagBody.length && isNameChar(tagBody[i])) {
      i += 1;
    }
    const attrName = tagBody.slice(attrStart, i);

    while (i < tagBody.length && /\s/.test(tagBody[i])) {
      i += 1;
    }
    if (i >= tagBody.length || tagBody[i] !== '=') {
      return { ok: false, error: 'SVG attributes must have quoted values' };
    }
    i += 1;
    while (i < tagBody.length && /\s/.test(tagBody[i])) {
      i += 1;
    }
    if (i >= tagBody.length || (tagBody[i] !== '"' && tagBody[i] !== "'")) {
      return { ok: false, error: 'SVG attributes must use quoted values' };
    }
    const quote = tagBody[i];
    i += 1;
    const valStart = i;
    while (i < tagBody.length && tagBody[i] !== quote) {
      i += 1;
    }
    if (i >= tagBody.length) {
      return { ok: false, error: 'Unclosed SVG attribute value' };
    }
    const rawValue = tagBody.slice(valStart, i);
    i += 1;
    attributes.push({ name: attrName, rawValue });
  }

  return {
    ok: true,
    tag: {
      name,
      localName: getLocalName(name),
      prefix: getPrefix(name),
      selfClosing,
      attributes,
    },
  };
}

function validateAttribute(
  tagLocalName: string,
  attrName: string,
  rawValue: string,
): string | null {
  const lowerAttr = attrName.toLowerCase();
  const localAttr = getLocalName(attrName);
  const decoded = decodeXmlEntities(rawValue);
  const compacted = compactControls(decoded).toLowerCase();

  if (lowerAttr === 'xmlns' || lowerAttr.startsWith('xmlns:')) {
    if (compacted.includes('javascript:') || compacted.includes('vbscript:')) {
      return 'SVG namespace declarations must not contain script protocols';
    }
    return null;
  }

  if (/^on[a-z]/i.test(localAttr) || localAttr === 'srcdoc') {
    return 'SVG event handler attributes are not allowed';
  }

  if (localAttr === 'attributename') {
    const targetLocal = getLocalName(decoded.trim());
    if (/^on[a-z]/i.test(targetLocal) || URL_ATTRIBUTES.has(targetLocal) || targetLocal === 'style') {
      return 'SVG animation cannot target unsafe attributes';
    }
    return null;
  }

  if (localAttr === 'style') {
    return validateCssText(rawValue);
  }

  if (URL_ATTRIBUTES.has(localAttr)) {
    const allowRasterDataUri = IMAGE_TAG_NAMES.has(tagLocalName);
    if (!isSafeUrlTarget(decoded, allowRasterDataUri)) {
      return allowRasterDataUri
        ? 'SVG image references must be local fragments or safe raster data URIs'
        : 'SVG external or script URL references are not allowed';
    }
    return null;
  }

  if (ANIMATION_VALUE_ATTRIBUTES.has(localAttr)) {
    const segments = decoded.split(';');
    for (const seg of segments) {
      const segCompact = compactControls(seg).toLowerCase();
      if (
        segCompact.includes('javascript:') ||
        segCompact.includes('vbscript:') ||
        segCompact.includes('data:') ||
        segCompact.includes('http:') ||
        segCompact.includes('https:') ||
        segCompact.includes('//')
      ) {
        return 'SVG animation values must not contain external or script URLs';
      }
      if (/\burl\s*\(/i.test(seg)) {
        const cssErr = validateCssText(seg);
        if (cssErr) return cssErr;
      }
    }
    return null;
  }

  if (compacted.startsWith('javascript:') || compacted.startsWith('vbscript:')) {
    return 'SVG attribute values must not contain script protocols';
  }

  if (/\burl\s*\(/i.test(decoded)) {
    return validateCssText(rawValue);
  }

  return null;
}

/** Kiểm tra an toàn nghiêm ngặt nội dung SVG (chặn script, entity, event handler, CSS độc hại, tài nguyên ngoài) và chuẩn hóa namespace để hiển thị qua thẻ img. */
export function validateAndNormalizeSvg(bytes: Uint8Array): SvgValidationResult {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'SVG file is empty' };
  }

  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { ok: false, error: 'SVG file must be valid UTF-8 text' };
  }

  if (source.includes('\u0000')) {
    return { ok: false, error: 'SVG file must not contain NUL bytes' };
  }

  if (source.startsWith('\uFEFF')) {
    source = source.slice(1);
  }

  if (/<!ENTITY\b/i.test(source)) {
    return { ok: false, error: 'SVG XML entity declarations are not allowed' };
  }

  const removeRanges: Array<{ start: number; end: number }> = [];
  let rootSeen = false;
  let rootClosed = false;
  let rootPrefix = '';
  let rootInsertPos = -1;
  let rootHasNs = false;
  let rootHasXlinkNs = false;
  let usesXlink = false;
  let svgDepth = 0;
  let inStyleDepth = 0;
  let pos = 0;

  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) {
      const trailing = source.slice(pos);
      if (inStyleDepth > 0) {
        const cssErr = validateCssText(trailing);
        if (cssErr) return { ok: false, error: cssErr };
      } else if ((!rootSeen || rootClosed) && trailing.trim().length > 0) {
        return { ok: false, error: 'SVG contains unexpected text outside root element' };
      }
      break;
    }

    if (lt > pos) {
      const chunk = source.slice(pos, lt);
      if (inStyleDepth > 0) {
        const cssErr = validateCssText(chunk);
        if (cssErr) return { ok: false, error: cssErr };
      } else if ((!rootSeen || rootClosed) && chunk.trim().length > 0) {
        return { ok: false, error: 'SVG contains unexpected text outside root element' };
      }
    }

    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end === -1) {
        return { ok: false, error: 'SVG contains unclosed XML comment' };
      }
      pos = end + 3;
      continue;
    }

    if (source.startsWith('<![CDATA[', lt)) {
      if (!rootSeen || rootClosed) {
        return { ok: false, error: 'SVG CDATA section is not allowed outside root element' };
      }
      const end = source.indexOf(']]>', lt + 9);
      if (end === -1) {
        return { ok: false, error: 'SVG contains unclosed CDATA section' };
      }
      if (inStyleDepth > 0) {
        const cssErr = validateCssText(source.slice(lt + 9, end));
        if (cssErr) return { ok: false, error: cssErr };
      }
      pos = end + 3;
      continue;
    }

    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      if (end === -1) {
        return { ok: false, error: 'SVG contains unclosed processing instruction' };
      }
      const piBody = source.slice(lt + 2, end).trim();
      const targetMatch = /^([a-zA-Z_][a-zA-Z0-9_.:-]*)/.exec(piBody);
      const piTarget = targetMatch ? targetMatch[1].toLowerCase() : '';
      if (rootSeen || piTarget !== 'xml') {
        return { ok: false, error: 'SVG processing instruction is not allowed' };
      }
      pos = end + 2;
      continue;
    }

    if (source.startsWith('<!', lt)) {
      const end = findTagEnd(source, lt + 2);
      if (end === -1) {
        return { ok: false, error: 'SVG contains unclosed XML declaration' };
      }
      const decl = source.slice(lt, end + 1);
      if (!rootSeen && /^<!DOCTYPE\s+svg\b/i.test(decl) && !decl.includes('[')) {
        removeRanges.push({ start: lt, end: end + 1 });
        pos = end + 1;
        continue;
      }
      return { ok: false, error: 'SVG XML declaration is not allowed' };
    }

    if (source.startsWith('</', lt)) {
      if (!rootSeen || rootClosed) {
        return { ok: false, error: 'Unexpected closing tag in SVG' };
      }
      const end = source.indexOf('>', lt + 2);
      if (end === -1) {
        return { ok: false, error: 'Unclosed closing tag in SVG' };
      }
      const closeName = source.slice(lt + 2, end).trim();
      if (!closeName || !isNameStartChar(closeName[0]) || /\s/.test(closeName)) {
        return { ok: false, error: 'Invalid closing tag in SVG' };
      }
      const closeLocal = getLocalName(closeName);
      if (BLOCKED_ELEMENTS.has(closeLocal)) {
        return { ok: false, error: `SVG element <${closeLocal}> is not allowed` };
      }
      if (closeLocal === 'style' && inStyleDepth > 0) {
        inStyleDepth -= 1;
      }
      svgDepth -= 1;
      if (svgDepth < 0) {
        return { ok: false, error: 'Mismatched closing tag in SVG' };
      }
      if (svgDepth === 0) {
        rootClosed = true;
      }
      pos = end + 1;
      continue;
    }

    if (rootClosed) {
      return { ok: false, error: 'SVG must contain only one root element' };
    }

    const end = findTagEnd(source, lt + 1);
    if (end === -1) {
      return { ok: false, error: 'Unclosed tag in SVG' };
    }
    const parsedTag = parseStartTag(source.slice(lt + 1, end));
    if (!parsedTag.ok) {
      return parsedTag;
    }
    const { tag } = parsedTag;

    if (!rootSeen) {
      if (tag.localName !== 'svg') {
        return { ok: false, error: 'Root element must be <svg>' };
      }
      rootSeen = true;
      rootPrefix = tag.prefix;
      rootInsertPos = lt + 1 + tag.name.length;
      const expectedNsAttr = rootPrefix ? `xmlns:${rootPrefix.toLowerCase()}` : 'xmlns';
      rootHasNs = tag.attributes.some((a) => a.name.toLowerCase() === expectedNsAttr);
      rootHasXlinkNs = tag.attributes.some((a) => a.name.toLowerCase() === 'xmlns:xlink');
    }

    if (BLOCKED_ELEMENTS.has(tag.localName)) {
      return { ok: false, error: `SVG element <${tag.localName}> is not allowed` };
    }

    for (const attr of tag.attributes) {
      const attrErr = validateAttribute(tag.localName, attr.name, attr.rawValue);
      if (attrErr) {
        return { ok: false, error: attrErr };
      }
      if (attr.name.toLowerCase().startsWith('xlink:')) {
        usesXlink = true;
      }
    }

    if (!tag.selfClosing) {
      svgDepth += 1;
      if (tag.localName === 'style') {
        inStyleDepth += 1;
      }
    } else if (svgDepth === 0) {
      rootClosed = true;
    }

    pos = end + 1;
  }

  if (!rootSeen || !rootClosed || svgDepth !== 0 || inStyleDepth !== 0) {
    return { ok: false, error: 'Invalid or incomplete SVG document' };
  }

  let injection = '';
  if (!rootPrefix && !rootHasNs) {
    injection += ' xmlns="http://www.w3.org/2000/svg"';
  }
  if (usesXlink && !rootHasXlinkNs) {
    injection += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  }

  let normalized = source;
  if (injection && rootInsertPos >= 0) {
    normalized = normalized.slice(0, rootInsertPos) + injection + normalized.slice(rootInsertPos);
  }
  for (let i = removeRanges.length - 1; i >= 0; i -= 1) {
    const range = removeRanges[i];
    normalized = normalized.slice(0, range.start) + normalized.slice(range.end);
  }

  return { ok: true, bytes: new TextEncoder().encode(normalized) };
}
