// The language of the page, and changing it while the page is there.
import { t, type Key, type Lang } from '../core/i18n.ts';

export interface Language {
  /** The text in the language there is now. */
  say(key: Key, vars?: Record<string, string>): string;
  /** Puts texts on the page: called now, and again whenever the language changes. For what is there as long as the page. */
  label(put: () => void): void;
  set(lang: Lang): void;
}

export function createLanguage(first: Lang): Language {
  let lang = first;
  const labels: (() => void)[] = [() => { document.documentElement.lang = lang; }];
  labels[0]!();
  return {
    say: (key, vars) => t(lang, key, vars),
    label: (put) => {
      labels.push(put);
      put();
    },
    set: (next) => {
      lang = next;
      for (const put of labels) put();
    },
  };
}
