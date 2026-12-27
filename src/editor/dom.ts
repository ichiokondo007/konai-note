// Makes the elements that several parts of the page are built of.

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
}

/** Its text is '' when that comes later, with the language. */
export function button(text: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', () => run());
  return b;
}

/** A button beside a note: a press leaves the keyboard in the note. */
export function buttonBeside(text: string, run: () => void): HTMLButtonElement {
  const b = button(text, run);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
}
