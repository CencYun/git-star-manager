/** External DOM Adapter fixture, never bundled or used as runtime Star data. */
export function githubFixture({
  starred = false,
  identity = true,
}: { starred?: boolean; identity?: boolean } = {}) {
  return `<!doctype html><html lang="en"><head>
    <meta charset="utf-8">
    ${identity ? '<meta name="octolytics-dimension-repository_nwo" content="smoke/example">' : ''}
    <meta name="octolytics-dimension-repository_id" content="90001">
    <meta name="user-login" content="smoke-user">
    <meta name="description" content="Description supplied by the platform">
    <title>smoke/example · GitHub</title>
    <style>
      [data-testid="repo-header-actions"] { display: flex; align-items: center; gap: 8px; list-style: none; }
      #native-star-action > div { display: flex; }
    </style>
  </head><body>
    <main><h1>smoke/example</h1>
      <ul data-testid="repo-header-actions"><li id="native-star-action"><div>
        <button id="native-star" type="button" data-testid="star-button" aria-label="${starred ? 'Unstar' : 'Star'} smoke/example">${starred ? 'Starred' : 'Star'}</button>
        <button id="native-star-list" type="button" aria-label="Add to list">&#9662;</button>
      </div></li></ul>
      <p id="native-status">${starred ? 'Starred' : 'Not starred'}</p>
    </main>
    <script>
      document.getElementById('native-star').addEventListener('click', (event) => {
        const button = event.currentTarget;
        const wasStarred = button.getAttribute('aria-label') === 'Unstar smoke/example';
        button.disabled = true;
        button.setAttribute('aria-label', (wasStarred ? 'Star' : 'Unstar') + ' smoke/example');
        button.textContent = wasStarred ? 'Star' : 'Starred';
        queueMicrotask(() => {
          button.disabled = false;
          document.getElementById('native-status').textContent = wasStarred ? 'Not starred' : 'Starred';
        });
      });
    </script>
  </body></html>`;
}
