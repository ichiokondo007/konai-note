// Every text the app shows, in Japanese and English.

const ja = {
  openFolder: 'フォルダを開く',
  openFolderMenu: 'フォルダを開く…',
  welcome: 'Markdown のあるフォルダを開いてください。',
  toggleSide: '左の一覧を開く・閉じる',
  fileList: 'ファイルの一覧',
  folderUnreadable: '読めませんでした',
  openWithOs: '既定のアプリで開く',
  openWithOsFailed: '既定のアプリで開けませんでした',
  konai: 'konai-draw の図です（フェーズ 2 で開けるようになります）',
  binary: '表示できません',
  notUtf8: 'UTF-8 ではないので開けません',
  tooLarge: '大きすぎるので開けません（{size} MB）',
  missing: 'ファイルが見つかりません',
  failed: '開けませんでした',
  noteNotClosed: 'いまのノートを保存して閉じられませんでした',
  folderFailed: 'フォルダを開けませんでした',
  menuFile: 'ファイル',
  menuQuit: '終了',
  menuEdit: '編集',
  menuUndo: '元に戻す',
  menuRedo: 'やり直す',
  menuCut: '切り取り',
  menuCopy: 'コピー',
  menuPaste: '貼り付け',
  menuSelectAll: 'すべて選択',
  menuView: '表示',
} as const;

export type Key = keyof typeof ja;
export type Lang = 'ja' | 'en';

const en: Record<Key, string> = {
  openFolder: 'Open folder',
  openFolderMenu: 'Open Folder…',
  welcome: 'Open a folder that has Markdown in it.',
  toggleSide: 'Show or hide the file list',
  fileList: 'Files',
  folderUnreadable: 'Could not be read',
  openWithOs: 'Open with the default app',
  openWithOsFailed: 'The default app could not open it',
  konai: 'A konai-draw diagram (it can be opened from phase 2 on)',
  binary: 'This file cannot be shown',
  notUtf8: 'This file is not UTF-8, so it cannot be opened',
  tooLarge: 'This file is too large to open ({size} MB)',
  missing: 'The file was not found',
  failed: 'The file could not be opened',
  noteNotClosed: 'The open note could not be saved and closed',
  folderFailed: 'The folder could not be opened',
  menuFile: 'File',
  menuQuit: 'Quit',
  menuEdit: 'Edit',
  menuUndo: 'Undo',
  menuRedo: 'Redo',
  menuCut: 'Cut',
  menuCopy: 'Copy',
  menuPaste: 'Paste',
  menuSelectAll: 'Select All',
  menuView: 'View',
};

const tables: Record<Lang, Record<Key, string>> = { ja, en };

/** The text for key, with each `{name}` of vars filled in. */
export function t(lang: Lang, key: Key, vars: Record<string, string> = {}): string {
  return tables[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole);
}

/** The language for a locale of the OS or the browser (`ja-JP`, `en-US`…). */
export function langOf(locale: string): Lang {
  return locale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}
