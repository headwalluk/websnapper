import type { ImageKind } from '../image-probe.js';

/**
 * What a platform module provides. Every figure names its source; "secondary" means no official
 * source was found, "observed" that it was measured from a real share.
 */

/** How a platform treats an image format. */
export type FormatSupport = 'supported' | 'first-frame' | 'unsupported' | 'undocumented';

export interface Size {
  width: number;
  height: number;
}

export interface Source {
  /** A URL, or for an observed figure where and when it was seen. */
  url: string;
  kind: 'official' | 'secondary' | 'observed';
}

/** The width:height shapes a card shows uncropped; an image outside them is cropped to the nearer end. */
export interface RatioRange {
  min: number;
  max: number;
}

export interface CardRule {
  /** Below this, no image is shown. */
  minimum: Size;
  /** At or above this (and above the minimum), the large layout; between the two, a small one. Null: always large. */
  large: Size | null;
  /** Shapes the large image may have; min equals max where the platform uses one fixed shape. */
  ratio: RatioRange;
  /** Width:height the small image is cropped to, when a small layout exists. */
  smallRatio: number | null;
  /** A tag the large layout needs; without it, the small layout with its own minimum. */
  requiresTag: { key: string; value: string; otherwise: { minimum: Size; ratio: number } } | null;
}

export interface PlatformSpec {
  label: string;
  /** When the figures were last checked, and against what. */
  verified: { on: string; by: 'real shares' | 'documentation' };
  /** Tag lookup order for each field; "<title>" and "description" are the HTML fallbacks. */
  titleFrom: readonly string[];
  descriptionFrom: readonly string[];
  imageFrom: readonly string[];
  /** Characters beyond which the platform's markup guidance says text is cut; null when no source gives one. */
  titleMaxChars: number | null;
  descriptionMaxChars: number | null;
  card: CardRule;
  /** Largest image, in pixels, where a source gives one. */
  maximum: Size | null;
  maxBytes: number;
  /** Bytes of HTML the crawler reads; tags beyond this are not seen. */
  htmlReadBytes: number | null;
  recommended: Size;
  /** Documented support; JPEG and PNG are assumed supported where a platform documents nothing. */
  formats: Partial<Record<ImageKind, FormatSupport>>;
  notes: readonly string[];
  sources: Record<string, Source>;
}

export const KIB = 1024;
export const MIB = KIB * KIB;
/** The 1.91:1 card most platforms crop to. */
export const LANDSCAPE: RatioRange = { min: 1.91, max: 1.91 };
/** Tag lookup orders shared by platforms that read OpenGraph with the HTML fallbacks. */
export const OG_TITLE = ['og:title', '<title>'];
export const OG_DESCRIPTION = ['og:description', 'description'];
export const OG_IMAGE = ['og:image'];
