import type { Platform } from '../../src/application/types';

/** Native DOM shapes; only the fixture, never the extension, simulates successful Star responses. */
export function giteeFixture(starred = true) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <link rel="canonical" href="https://gitee.com/smoke/example">
    <meta name="description" content="Gitee platform description">
    <title>smoke/example · Gitee</title></head><body><main>
    <h1>smoke/example</h1>
    <span class="star-container${starred ? ' stared' : ''}">
      <a class="ui button star" data-remote="true" href="/smoke/example/star">${starred ? 'Unstar' : 'Star'}</a>
      <a class="ui button action-social-count" href="/smoke/example/stargazers">42</a>
    </span>
    <button id="remove-control">Hide native control</button>
    <button id="restore-control">Restore native control</button>
    </main><script>
    const container = document.querySelector('.star-container');
    const action = container.querySelector('a.star');
    action.addEventListener('click', (event) => {
      event.preventDefault();
      container.classList.add('loading');
      action.setAttribute('aria-disabled', 'true');
      setTimeout(() => {
        container.classList.toggle('stared');
        action.textContent = container.classList.contains('stared') ? 'Unstar' : 'Star';
        action.removeAttribute('aria-disabled');
        container.classList.remove('loading');
      }, 20);
    });
    document.getElementById('remove-control').onclick = () => container.hidden = true;
    document.getElementById('restore-control').onclick = () => container.hidden = false;
    </script></body></html>`;
}

function listRow(platform: Platform, name: string) {
  if (platform === 'github')
    return `<div class="col-12" id="row-${name}">
      <h3><a href="/smoke/${name}">smoke/${name}</a></h3>
      <div class="js-starring-container"><form action="/smoke/${name}/unstar">
        <button type="button" aria-label="Unstar this repository">Unstar smoke/${name}</button>
      </form></div>
      <p>Updated <relative-time datetime="2025-01-01T00:00:00Z">a year ago</relative-time></p>
    </div>`;
  return `<div class="star-watch-container list-warpper" id="row-${name}">
    <div class="pro-name"><a class="repository" href="/smoke/${name}">smoke/${name}</a></div>
    <div class="star-button star"><a class="ui basic button" data-remote="true" href="/smoke/${name}/star">Unstar smoke/${name}</a></div>
    <p>Updated <time datetime="2025-01-01T00:00:00Z">a year ago</time></p>
  </div>`;
}

export function starListFixture(platform: Platform, names = ['example']) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    ${platform === 'github' ? '<meta name="user-login" content="smoke-user">' : ''}
    <title>Star list · ${platform}</title></head><body><main>
    <div id="rows" class="${platform === 'gitee' ? 'git-user-projects-ulist' : ''}">${names.map((name) => listRow(platform, name)).join('')}</div>
    <button id="load-more">Load more</button>
    <button id="redraw">Redraw list</button>
    <button id="navigate">Next list page</button>
    </main><script>
    const platform = ${JSON.stringify(platform)};
    const rows = document.getElementById('rows');
    const first = ${JSON.stringify(listRow(platform, 'example'))};
    const second = ${JSON.stringify(listRow(platform, 'second'))};
    document.getElementById('load-more').onclick = () => {
      if (!document.getElementById('row-second')) rows.insertAdjacentHTML('beforeend', second);
    };
    document.getElementById('redraw').onclick = () => rows.innerHTML = first + second;
    document.getElementById('navigate').onclick = () => {
      history.pushState({}, '', platform === 'github' ? '/smoke-user?tab=stars&page=2' : '/smoke-user/starred?page=2');
      rows.innerHTML = first + second;
    };
    rows.addEventListener('click', (event) => {
      const control = event.target.closest(platform === 'github' ? 'form button' : '.star-button a');
      if (!control) return;
      event.preventDefault();
      if (platform === 'github') {
        const form = control.closest('form');
        const wasStarred = form.getAttribute('action').endsWith('/unstar');
        form.setAttribute('action', form.getAttribute('action').replace(wasStarred ? '/unstar' : '/star', wasStarred ? '/star' : '/unstar'));
        control.setAttribute('aria-label', wasStarred ? 'Star this repository' : 'Unstar this repository');
        control.textContent = (wasStarred ? 'Star' : 'Unstar') + ' ' + control.closest('.col-12').querySelector('h3').textContent;
      } else {
        const wrapper = control.closest('.star-button');
        wrapper.classList.toggle('star');
        control.textContent = (wrapper.classList.contains('star') ? 'Unstar' : 'Star') + ' ' + wrapper.closest('.list-warpper').querySelector('.repository').textContent;
      }
    });
    </script></body></html>`;
}
