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

  const accountForm = panel.querySelector('#account-form');
  const signedInPanel = panel.querySelector('#signed-in');
  const identity = panel.querySelector('#identity');
  const saveForm = panel.querySelector('#cloud-form');
  const saveList = panel.querySelector('#cloud-list');
  const status = panel.querySelector('#account-status');
  const logoutButton = panel.querySelector('#logout');

  async function request(endpoint, method = 'GET', body) {
    const response = await fetch('/api/' + endpoint, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Tidelab': '1'
      },
      body: body ? JSON.stringify(body) : undefined
    });

    if (response.status === 401 && endpoint.startsWith('saves')) {
      showAccount(null);
      throw new Error('Your session has expired. Please log in again.');
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Request failed (' + response.status + ').');
    }

    if (response.status === 204) return null;
    return response.json();
  }

  async function runAction(action) {
    const buttons = [...panel.querySelectorAll('button')];
    buttons.forEach(button => {
      button.disabled = true;
    });

    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      buttons.forEach(button => {
        button.disabled = false;
      });
    }
  }

  function showAccount(email) {
    accountForm.hidden = Boolean(email);
    signedInPanel.hidden = !email;
    identity.textContent = email || '';
    saveList.replaceChildren();
  }

  function addSaveButton(row, label, action) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => runAction(action);
    row.append(button);
  }

  async function refreshAccount() {
    const { email } = await request('auth/me');
    showAccount(email);
    if (!email) return;

    const saves = await request('saves');

    for (const save of saves) {
      const row = document.createElement('p');
      const title = document.createElement('span');
      title.textContent = save.title + ' ';
      row.append(title);

      addSaveButton(row, 'Open', async () => {
        if (!confirm('Replace the current scene with this save?')) return;

        const savedScene = await request('saves/' + save._id);
        restore(savedScene.level);
        status.textContent = 'Opened ' + save.title;
      });

      addSaveButton(row, 'Rename', async () => {
        const newTitle = prompt('Save title', save.title);
        if (!newTitle) return;

        await request('saves/' + save._id, 'PATCH', { title: newTitle });
        await refreshAccount();
      });

      addSaveButton(row, 'Delete', async () => {
        if (!confirm('Delete ' + save.title + '?')) return;

        await request('saves/' + save._id, 'DELETE');
        await refreshAccount();
      });

      saveList.append(row);
    }
  }

  accountForm.onsubmit = event => {
    event.preventDefault();
    const action = event.submitter.value;
    const email = accountForm.elements.email.value;
    const password = accountForm.elements.password.value;

    runAction(async () => {
      await request('auth/' + action, 'POST', { email, password });
      accountForm.reset();
      await refreshAccount();
      status.textContent = 'logged in.';
    });
  };

  saveForm.onsubmit = event => {
    event.preventDefault();
    const title = saveForm.elements.title.value;

    runAction(async () => {
      await request('saves', 'POST', { title, level: snapshot() });
      await refreshAccount();
      status.textContent = 'saved to your account.';
    });
  };

  logoutButton.onclick = () => runAction(async () => {
    await request('auth/logout', 'POST');
    await refreshAccount();
    status.textContent = 'logged out.';
  });

  runAction(refreshAccount);
}
