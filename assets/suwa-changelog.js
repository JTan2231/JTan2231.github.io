const directory = '/suwa/changelog/';
const batchSize = 3;

async function readPage(path) {
  const response = await fetch(directory + path);
  if (!response.ok) throw new Error('Could not load the Suwa changelog');
  return new DOMParser().parseFromString(await response.text(), 'text/html');
}

async function readWeek(path) {
  const page = await readPage(path);
  const days = document.createDocumentFragment();
  for (const heading of page.querySelectorAll('main > h2')) {
    const changes = heading.nextElementSibling;
    if (!changes?.matches('ul')) continue;
    const date = document.createElement('h2');
    date.textContent = heading.textContent;
    const list = document.createElement('ul');
    for (const change of changes.querySelectorAll('li')) {
      const item = document.createElement('li');
      item.textContent = change.textContent;
      list.append(item);
    }
    days.append(date, list);
  }
  if (!days.childElementCount) throw new Error('Missing daily changes');
  return days;
}

export async function loadChangelog(container) {
  if (container.dataset.loaded || container.getAttribute('aria-busy') === 'true') return;
  container.setAttribute('aria-busy', 'true');
  const status = document.createElement('p');
  status.textContent = 'Loading changes…';
  container.replaceChildren(status);
  try {
    const index = await readPage('');
    const weeks = [...index.querySelectorAll('main ul a[href]')]
      .map(link => link.getAttribute('href'))
      .filter(path => /^\d{4}-W\d{2}\.html$/.test(path));
    if (!weeks.length) throw new Error('Missing weekly changelog links');

    // Show this week immediately, then lay out the archive once, in index order.
    status.before(await readWeek(weeks[0]));
    const archive = document.createDocumentFragment();
    for (let i = 1; i < weeks.length; i += batchSize) {
      const batch = await Promise.all(weeks.slice(i, i + batchSize).map(readWeek));
      archive.append(...batch);
    }
    status.replaceWith(archive);
    container.dataset.loaded = 'true';
  } catch {
    status.textContent = 'Some changes are unavailable. Reopen the changelog to try again.';
  } finally {
    container.removeAttribute('aria-busy');
  }
}
