// The bar over a note: a question or a failure, and what the person can do about it.

export function barView(text: string, buttons: { label: string; run(): void }[]): HTMLElement {
  const view = document.createElement('div');
  view.className = 'bar';
  view.setAttribute('role', 'alert');
  const span = document.createElement('span');
  span.textContent = text;
  view.append(span, ...buttons.map(({ label, run }) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', run);
    return button;
  }));
  return view;
}
