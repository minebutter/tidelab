export function connectAccounts(snapshot, restore) {
  const panel = document.createElement('section');
  panel.innerHTML = '<h2>Account saves</h2><form id="account-form"><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Password<input name="password" type="password" required minlength="10" autocomplete="current-password"></label><button name="action" value="login">Log in</button><button name="action" value="signup">Sign up</button></form><div id="signed-in" hidden><p id="identity"></p><button id="logout">Log out</button><form id="cloud-form"><label>Save title<input name="title" maxlength="80" required></label><button>Save current scene</button></form><div id="cloud-list"></div></div><p id="account-status" role="status"></p>';
  document.querySelector('aside').prepend(panel);
  const find = id => panel.querySelector('#' + id);
  async function api(url, method = 'GET', body) {
    const response = await fetch('/api/' + url, { method, headers: { 'Content-Type': 'application/json', 'X-Tidelab': '1' }, body: body ? JSON.stringify(body) : undefined });
    if (response.status === 401 && url.startsWith('saves')) {
      showAccount(null);
      throw new Error('Your session has expired. Please log in again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Request failed (' + response.status + ').');
    }
    return response.status === 204 ? null : response.json();
  }
  async function run(task) {
    const buttons = [...panel.querySelectorAll('button')];
    buttons.forEach(button => button.disabled = true);
    try { await task(); } catch (error) { find('account-status').textContent = error.message; }
    finally { buttons.forEach(button => button.disabled = false); }
  }
  function showAccount(email) {
    find('account-form').hidden = Boolean(email);
    find('signed-in').hidden = !email;
    find('identity').textContent = email || '';
    find('cloud-list').replaceChildren();
  }

  async function refresh() {
    const { email } = await api('auth/me');
    showAccount(email);
    if (!email) return;
    for (const save of await api('saves')) {
      const row = document.createElement('p');
      const label = document.createElement('span');
      label.textContent = save.title + ' ';
      row.append(label);
      for (const action of ['Open', 'Rename', 'Delete']) {
        const button = document.createElement('button');
        button.textContent = action;
        button.onclick = () => run(async () => {
          if (action === 'Open') {
            if (!confirm('Replace the current scene with this save?')) return;
            restore((await api('saves/' + save._id)).level);
            find('account-status').textContent = 'Opened ' + save.title;
          } else if (action === 'Rename') {
            const title = prompt('Save title', save.title);
            if (!title) return;
            await api('saves/' + save._id, 'PATCH', { title });
            await refresh();
          } else {
            if (!confirm('Delete ' + save.title + '?')) return;
            await api('saves/' + save._id, 'DELETE');
            await refresh();
          }
        });
        row.append(button);
      }
      find('cloud-list').append(row);
    }
  }
  find('account-form').onsubmit = event => {
    event.preventDefault();
    const form = event.currentTarget;
    const action = event.submitter.value;
    run(async () => {
      await api('auth/' + action, 'POST', { email: form.elements.email.value, password: form.elements.password.value });
      form.reset();
      await refresh();
      find('account-status').textContent = 'logged in.';
    });
  };
  find('cloud-form').onsubmit = event => {
    event.preventDefault();
    const title = event.currentTarget.elements.title.value;
    run(async () => {
      await api('saves', 'POST', { title, level: snapshot() });
      await refresh();
      find('account-status').textContent = 'saved to your account.';
    });
  };
  find('logout').onclick = () => run(async () => {
    await api('auth/logout', 'POST');
    await refresh();
    find('account-status').textContent = 'logged out.';
  });
  run(refresh);
}
