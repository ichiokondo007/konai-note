// The settings on the page: the buttons for them, on the right of the bottom bar, and what a change of them does.
import type { Key, Lang } from '../core/i18n.ts';
import { DEFAULTS, fontPercent, nextTheme, stepFont, type Settings, type Theme } from '../core/settings.ts';
import type { Language } from './language.ts';
import { showFontSize } from './theme.ts';

export interface SettingsBar {
  readonly element: HTMLElement;
  readonly now: Settings;
  /** Holds at once, and is kept for the next start. */
  change(what: Partial<Settings>): void;
  /** The letters one step larger or smaller; 0: as they were at first. */
  resize(by: 1 | -1 | 0): void;
}

export interface SettingsHost {
  /** The language is another one, and the frame has it already. */
  onLanguage(): void;
  /** The settings hold, but will not be there at the next start. */
  onFailed(cause: unknown): void;
  onSaved(): void;
}

const THEME_NAMES: Record<Theme, Key> = { system: 'themeSystem', light: 'themeLight', dark: 'themeDark' };

function button(className: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = className;
  b.addEventListener('click', run);
  // A press leaves the keyboard in the note.
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
}

export function createSettingsBar(first: Settings, { say, label, set }: Language, on: SettingsHost): SettingsBar {
  let now = first;

  function change(what: Partial<Settings>): void {
    const before = now;
    now = { ...now, ...what };
    show();
    if (now.lang !== before.lang) {
      set(now.lang);
      on.onLanguage();
    }
    window.konaiNote.saveSettings(now).then(on.onSaved, on.onFailed);
  }

  function resize(by: 1 | -1 | 0): void {
    const fontSize = by === 0 ? DEFAULTS.fontSize : stepFont(now.fontSize, by);
    if (fontSize !== now.fontSize) change({ fontSize });
  }

  function choose(lang: Lang): void {
    if (lang !== now.lang) change({ lang });
  }

  const smaller = button('smaller', () => resize(-1));
  smaller.textContent = '−';
  const size = button('text-size', () => resize(0));
  const larger = button('larger', () => resize(1));
  larger.textContent = '+';
  const theme = button('theme', () => change({ theme: nextTheme(now.theme) }));
  const languages = { ja: button('', () => choose('ja')), en: button('', () => choose('en')) };
  const lang = document.createElement('span');
  lang.className = 'lang';
  lang.setAttribute('role', 'group');
  lang.append(languages.ja, '/', languages.en);

  const element = document.createElement('div');
  element.className = 'settings-bar';
  element.setAttribute('role', 'group');
  element.append(smaller, size, larger, theme, lang);

  function show(): void {
    showFontSize(now.fontSize);
    size.textContent = fontPercent(now.fontSize);
    smaller.disabled = stepFont(now.fontSize, -1) === now.fontSize;
    larger.disabled = stepFont(now.fontSize, 1) === now.fontSize;
    const name = say(THEME_NAMES[now.theme]);
    theme.textContent = name;
    // It has three states, one more than a pressed button can tell: its name says which.
    theme.setAttribute('aria-label', say('themeNow', { name }));
    for (const [its, b] of Object.entries(languages)) b.setAttribute('aria-pressed', String(its === now.lang));
  }

  label(() => {
    element.setAttribute('aria-label', say('settings'));
    for (const [b, key] of [[smaller, 'textSmaller'], [size, 'textNormal'], [larger, 'textLarger'], [theme, 'nextTheme']] as const) b.title = say(key);
    for (const [b, key] of [[smaller, 'textSmaller'], [larger, 'textLarger']] as const) b.setAttribute('aria-label', say(key));
    lang.setAttribute('aria-label', say('language'));
    languages.ja.textContent = say('japanese');
    languages.en.textContent = say('english');
    show();
  });

  return { element, get now() { return now; }, change, resize };
}
