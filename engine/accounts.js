export function connectAccounts(snapshot, restore) {
  const panel = document.createElement('section');
  panel.innerHTML = `
    <h2>Account saves</h2>
    <form id="account-form">
      <label>Email
        <input name="email" type="email" required autocomplete="username">
      </label>
      <label>Password
        <input name="password" type="password" required minlength="10" autocomplete="current-password">
      </label>
      <button name="action" value="login">Log in</button>
      <button name="action" value="signup">Sign up</button>
    </form>
    <div id="signed-in" hidden>
      <p id="identity"></p>
      <button id="logout">Log out</button>
      <form id="cloud-form">
        <label>Save title
          <input name="title" maxlength="80" required>
        </label>
        <button>Save current scene</button>
      </form>
      <div id="cloud-list"></div>
    </div>
    <p id="account-status" role="status"></p>
  `;
  document.querySelector('aside').prepend(panel);
  function find(id) {
    return panel.querySelector('#' + id);
  }
  async function api(url, method = 'GET', body) {
    const response = await fetch('/api/' + url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Tidelab': '1'
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Request failed (' + response.status + ').');
    }
    return response.status === 204 ? null : response.json();
  }
  async function run(task) {
    const buttons = [...panel.querySelectorAll('button')];
    buttons.forEach(button => button.disabled = true);
    try {
      await task();
    } catch (error) {
      find('account-status').textContent = error.message;
    } finally {
      buttons.forEach(button => button.disabled = false);
    }
  }
  function addButton(row, label, action) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => run(action);
    row.append(button);
  }

  async function refresh() {
    const { email } = await api('auth/me');
    find('account-form').hidden = Boolean(email);
    find('signed-in').hidden = !email;
    find('identity').textContent = email || '';
    find('cloud-list').replaceChildren();
    if (!email) return;
    for (const save of await api('saves')) {
      const row = document.createElement('p');
      const label = document.createElement('span');
      label.textContent = save.title + ' ';
      row.append(label);
      addButton(row, 'Open', async () => {
        if (!confirm('Replace the current scene with this save?')) return;
        const saved = await api('saves/' + save._id);
        restore(saved.level);
        find('account-status').textContent = 'Opened ' + save.title;
      });

      addButton(row, 'Rename', async () => {
        const title = prompt('Save title', save.title);
        if (!title) return;
        await api('saves/' + save._id, 'PATCH', { title });
        await refresh();
      });

      addButton(row, 'Delete', async () => {
        if (!confirm('Delete ' + save.title + '?')) return;
        await api('saves/' + save._id, 'DELETE');
        await refresh();
      });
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
      find('account-status').textContent = 'Logged in.';
    });
  };
  find('cloud-form').onsubmit = event => {
    event.preventDefault();
    const title = event.currentTarget.elements.title.value;
    run(async () => {
      await api('saves', 'POST', { title, level: snapshot() });
      await refresh();
      find('account-status').textContent = 'Scene saved to your account.';
    });
  };
  find('logout').onclick = () => run(async () => {
    await api('auth/logout', 'POST');
    await refresh();
    find('account-status').textContent = 'Logged out.';
  });
  run(refresh);
}
