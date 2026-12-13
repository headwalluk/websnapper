import { FACEBOOK_SPEC } from './facebook.js';
import type { PlatformSpec } from './platform-spec.js';
import { WHATSAPP_SPEC } from './whatsapp.js';
import { X_SPEC } from './x.js';

/** The platforms share preview reports on, in the order it lists them. Adding or removing one starts here. */
const REGISTRY = { facebook: FACEBOOK_SPEC, whatsapp: WHATSAPP_SPEC, x: X_SPEC } as const satisfies Record<string, PlatformSpec>;

export type PlatformId = keyof typeof REGISTRY;
export const PLATFORM_SPECS: Record<PlatformId, PlatformSpec> = REGISTRY;
export const PLATFORM_IDS = Object.keys(REGISTRY) as PlatformId[];
