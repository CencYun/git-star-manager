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
  </head><body>
    <main><h1>smoke/example</h1>
      <form id="native-star" action="/smoke/example/${starred ? 'unstar' : 'star'}" method="post">
        <button type="submit" aria-label="${starred ? 'Unstar' : 'Star'} this repository">${starred ? 'Unstar' : 'Star'}</button>
      </form>
      <p id="native-status">${starred ? 'Starred' : 'Not starred'}</p>
    </main>
    <script>
      document.getElementById('native-star').addEventListener('submit', (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const wasStarred = form.action.endsWith('/unstar');
        form.action = '/smoke/example/' + (wasStarred ? 'star' : 'unstar');
        const button = form.querySelector('button');
        button.setAttribute('aria-label', (wasStarred ? 'Star' : 'Unstar') + ' this repository');
        button.textContent = wasStarred ? 'Star' : 'Unstar';
        document.getElementById('native-status').textContent = wasStarred ? 'Not starred' : 'Starred';
      });
    </script>
  </body></html>`;
}
