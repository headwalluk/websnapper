import type { FoundTag } from './html-tags.js';

export interface MetaEntry {
  /** Lower-cased property or name, such as "og:title". */
  key: string;
  value: string;
  /** Which attribute named it. */
  attribute: 'property' | 'name';
  inHead: boolean;
  /** Character offset of the tag in the document. */
  offset: number;
}

export interface PageMetadata {
  /** og:*, twitter:*, fb:* and article:* tags, plus the meta description, in document order. */
  entries: MetaEntry[];
  /** The first <title> in the head, else the first anywhere. */
  title: string | null;
  canonical: string | null;
}

/** Field name for the <title> element in a platform's lookup order. */
export const TITLE_FIELD = '<title>';
/** Field name for <meta name="description">. */
export const DESCRIPTION_FIELD = 'description';
const SOCIAL_PREFIXES = ['og:', 'twitter:', 'fb:', 'article:'];

/** Whether a meta key is one share preview reports on. */
function isReported(key: string): boolean {
  return key === DESCRIPTION_FIELD || SOCIAL_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** Gathers the social meta tags, the title and the canonical link from a document's tags. */
export function collectMetadata(tags: readonly FoundTag[]): PageMetadata {
  const entries: MetaEntry[] = [];
  let title: string | null = null;
  let titleInHead = false;
  let canonical: string | null = null;
  for (const tag of tags) {
    if (tag.name === 'meta') {
      const property = tag.attributes.get('property');
      const name = tag.attributes.get('name');
      const key = (property ?? name ?? '').trim().toLowerCase();
      const content = tag.attributes.get('content');
      if (content !== undefined && isReported(key)) {
        entries.push({ key, value: content.trim(), attribute: property === undefined ? 'name' : 'property', inHead: tag.inHead, offset: tag.offset });
      }
    } else if (tag.name === 'title') {
      if (title === null || (tag.inHead && !titleInHead)) {
        title = tag.text;
        titleInHead = tag.inHead;
      }
    } else {
      const rel = (tag.attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
      if (canonical === null && rel.includes('canonical')) {
        canonical = tag.attributes.get('href')?.trim() ?? null;
      }
    }
  }
  return { entries, title, canonical };
}

/** Every value given for a key, in document order. */
export function valuesOf(metadata: PageMetadata, key: string): string[] {
  return metadata.entries.filter((entry) => entry.key === key).map((entry) => entry.value);
}

/** The first non-empty value for a key, as crawlers read it. */
export function firstValue(metadata: PageMetadata, key: string): string | null {
  return valuesOf(metadata, key).find((value) => value !== '') ?? null;
}

/** Looks up fields in order and returns the first one present, with the field it came from. */
export function resolveField(metadata: PageMetadata, fields: readonly string[]): { value: string; from: string } | null {
  let resolved: { value: string; from: string } | null = null;
  for (const field of fields) {
    const value = field === TITLE_FIELD ? metadata.title : firstValue(metadata, field);
    if (value !== null && value !== '') {
      resolved = { value, from: field };
      break;
    }
  }
  return resolved;
}
