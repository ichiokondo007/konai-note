// What the app remembers from one start to the next.
import type { View } from './api.ts';
import type { Lang } from './i18n.ts';
import { SIDE_WIDTH, sideWidth } from './sideWidth.ts';
import { checkPlace, type WindowPlace } from './windowPlace.ts';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export interface Settings {
  lang: Lang;
  /** system: as the OS has it. */
  theme: Theme;
  /** Of the note's text and the source, in px. */
  fontSize: number;
  /** The file list is open. */
  sidebar: boolean;
  /** Of the file list, in px. A narrow window may show it narrower. */
  sideWidth: number;
  /** The one the person chose last. A large note may be shown in another one: see view.ts. */
  view: View;
  /** The folder that was open last, as an absolute path of the OS. */
  lastRoot: string | null;
  /** The konai-draw that the person chose, as an absolute path of the OS; null: it is looked for (drawPlaces.ts). */
  konaiDraw: string | null;
  /** null: the app has not been closed yet. */
  window: WindowPlace | null;
}

/** 100% */
const FONT_SIZE = 15;
const SMALLEST = 12;
const LARGEST = 24;

/** lang is only a stand-in: the main process puts that of the OS in its place. */
export const DEFAULTS: Settings = { lang: 'en', theme: 'system', fontSize: FONT_SIZE, sidebar: true, sideWidth: SIDE_WIDTH, view: 'preview', lastRoot: null, konaiDraw: null, window: null };

/** On Linux, or on Windows (a drive, or a folder of the network). */
const ABSOLUTE = /^(\/|[A-Za-z]:[\\/]|\\\\)/;

const within = (size: number): number => Math.min(LARGEST, Math.max(SMALLEST, Math.round(size)));

/** Makes settings of whatever comes: what is not known or not right is as in defaults. */
export function checkSettings(value: unknown, defaults: Settings): Settings {
  const given: { [K in keyof Settings]?: unknown } = typeof value === 'object' && value !== null ? value : {};
  const oneOf = <T>(known: readonly T[], v: unknown, other: T): T => known.find((one) => one === v) ?? other;
  const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const path = (v: unknown, other: string | null): string | null => (v === null || (typeof v === 'string' && ABSOLUTE.test(v)) ? v : other);
  const { fontSize, sidebar } = given;
  return {
    lang: oneOf(['ja', 'en'], given.lang, defaults.lang),
    theme: oneOf(THEMES, given.theme, defaults.theme),
    fontSize: isNumber(fontSize) ? within(fontSize) : defaults.fontSize,
    sidebar: typeof sidebar === 'boolean' ? sidebar : defaults.sidebar,
    sideWidth: isNumber(given.sideWidth) ? sideWidth(given.sideWidth) : defaults.sideWidth,
    view: oneOf(['preview', 'source', 'split'], given.view, defaults.view),
    lastRoot: path(given.lastRoot, defaults.lastRoot),
    konaiDraw: path(given.konaiDraw, defaults.konaiDraw),
    window: checkPlace(given.window) ?? defaults.window,
  };
}

/** The theme after this one, for the button that goes round. */
export function nextTheme(theme: Theme): Theme {
  return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
}

/** One step larger (1) or smaller (-1); the same at the end. */
export function stepFont(size: number, by: 1 | -1): number {
  return within(size + by);
}

export function fontPercent(size: number): string {
  return `${Math.round((size / FONT_SIZE) * 100)}%`;
}
