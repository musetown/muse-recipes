import './rating';
import './product';
import { copyPrompt } from './copy';
import { selectCards, type SearchCard } from './browse';

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', () => void copyPrompt(button));
}
const search = document.querySelector<HTMLInputElement>('#recipe-search');
const grid = document.querySelector<HTMLElement>('#recipe-grid');
if (search && grid) {
  const elements = [...grid.querySelectorAll<HTMLElement>('[data-card]')];
  const cards = elements.map((element) => JSON.parse(element.dataset.card!) as SearchCard);
  const chips = [...document.querySelectorAll<HTMLButtonElement>('[data-category]')];
  let category = '';
  const update = (save: boolean) => {
    const selected = selectCards(cards, {
      query: search.value,
      category,
      tag: '',
      sort: 'popular',
    });
    for (const element of elements) element.hidden = true;
    for (const card of selected) elements[cards.indexOf(card)]!.hidden = false;
    for (const chip of chips)
      chip.setAttribute('aria-pressed', String(chip.dataset.category === category));
    const count = document.getElementById('result-count');
    if (count)
      count.textContent = `${selected.length} ${selected.length === 1 ? 'template' : 'templates'}`;
    const empty = document.getElementById('empty-results');
    if (empty) empty.hidden = selected.length > 0;
    if (save) {
      const params = new URLSearchParams();
      if (search.value) params.set('q', search.value);
      if (category) params.set('category', category);
      history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    }
  };
  const restore = () => {
    const params = new URLSearchParams(location.search);
    search.value = params.get('q') ?? '';
    category = chips.some((chip) => chip.dataset.category === params.get('category'))
      ? params.get('category')!
      : '';
    update(false);
  };
  search.addEventListener('input', () => update(true));
  for (const chip of chips)
    chip.addEventListener('click', () => {
      category = chip.dataset.category ?? '';
      update(true);
    });
  document.getElementById('clear-search')?.addEventListener('click', () => {
    search.value = '';
    category = '';
    update(true);
    search.focus();
  });
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    if (
      event.key === '/' &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !(
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      )
    ) {
      event.preventDefault();
      search.focus();
    }
  });
  window.addEventListener('popstate', restore);
  restore();
}
