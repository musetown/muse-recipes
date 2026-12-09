import { copyPrompt } from './copy';
import { selectCards, type SearchCard } from './browse';

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', () => void copyPrompt(button));
}
const form = document.querySelector<HTMLFormElement>('#browse-form');
const grid = document.querySelector<HTMLElement>('#recipe-grid');
if (form && grid) {
  const elements = [...grid.querySelectorAll<HTMLElement>('[data-card]')];
  const cards = elements.map((element) => JSON.parse(element.dataset.card!) as SearchCard);
  const update = (save: boolean) => {
    const fields = new FormData(form);
    const fieldText = (name: string, fallback = '') => {
      const value = fields.get(name);
      return typeof value === 'string' ? value : fallback;
    };
    const filters = {
      query: fieldText('q'),
      category: fieldText('category'),
      tag: fieldText('tag'),
      sort: fieldText('sort', 'popular'),
    };
    const selected = selectCards(cards, filters);
    for (const element of elements) element.hidden = true;
    for (const card of selected) {
      const element = elements[cards.indexOf(card)]!;
      element.hidden = false;
      grid.append(element);
    }
    const count = document.getElementById('result-count');
    if (count)
      count.textContent = `${selected.length} ${selected.length === 1 ? 'recipe' : 'recipes'}`;
    const empty = document.getElementById('empty-results');
    if (empty) empty.hidden = selected.length > 0;
    if (save) {
      const params = new URLSearchParams();
      for (const [key, value] of fields)
        if (typeof value === 'string' && value && !(key === 'sort' && value === 'popular'))
          params.set(key, value);
      history.replaceState(null, '', `/browse${params.size ? `?${params}` : ''}`);
    }
  };
  const restore = () => {
    form.reset();
    const params = new URLSearchParams(location.search);
    for (const key of ['q', 'category', 'tag', 'sort']) {
      const field = form.elements.namedItem(key);
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement)
        field.value = params.get(key) ?? (key === 'sort' ? 'popular' : '');
    }
    update(false);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    update(true);
  });
  form.addEventListener('input', () => update(true));
  form.addEventListener('change', () => update(true));
  document.getElementById('clear-filters')?.addEventListener('click', () => {
    form.reset();
    update(true);
  });
  window.addEventListener('popstate', restore);
  restore();
}
