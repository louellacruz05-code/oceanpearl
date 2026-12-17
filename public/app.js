import { mountTraining, mountAdminTraining } from './training.js';
const panel = document.querySelector('#panel');
const main = document.querySelector('#main');
let captchaScript;
let homeSwitch;
document.querySelector('#cover-switch').addEventListener('click', () => homeSwitch?.());

function setScene(mode) {
  main.dataset.mode = mode;
  const register = mode === 'register';
  document.querySelector('#cover-heading').replaceChildren(register ? 'WELCOME ' : 'HELLO, ', document.createElement('br'), register ? 'BACK!' : 'FRIEND!');
  document.querySelector('#cover-description').textContent = register
    ? 'Already part of OceanPearl? Sign in and pick up where you left off.'
    : 'A new beginning awaits. Create your account and join OceanPearl.';
  const toggle = document.querySelector('#cover-switch');
  toggle.replaceChildren(register ? 'Sign in ' : 'Create account ', element('span', '→', { 'aria-hidden': 'true' }));
  toggle.hidden = !['signin', 'register'].includes(mode);
}

function element(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function paragraph(text, cls = 'sub') {
  return element('p', text, { class: cls });
}

function title(text, subtitle) {
  panel.append(element(main.classList.contains('admin-layout') ? 'h1' : 'h2', text));
  if (subtitle) panel.append(paragraph(subtitle));
}

function button(text, cls = 'button', type = 'button') {
  return element('button', text, { class: cls, type });
}

function link(text, href, cls = 'button secondary') {
  return element('a', text, { href, class: cls });
}

function errorBox() {
  return element('p', '', { class: 'error', role: 'alert' });
}

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
  const response = await fetch('/api' + path, options);
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('OceanPearl is temporarily unavailable. Please try again.');
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong. Please try again.');
    error.profile = data.profile;
    throw error;
  }
  return data;
}

function field(label, name, options = {}) {
  const type = name === 'email' ? 'email' : name === 'birthDate' ? 'date' : name === 'code' ? 'code' : name === 'q' ? 'search' : 'person';
  const wrap = element('label', label, { class: 'field', 'data-type': type });
  const input = element('input', '', { name, ...options });
  wrap.append(input);
  return { wrap, input };
}

function profileFields(values = {}) {
  const first = field('First name', 'firstName', { autocomplete: 'given-name', maxlength: '100', required: '' });
  const last = field('Last name', 'lastName', { autocomplete: 'family-name', maxlength: '100', required: '' });
  const middle = field('Middle name', 'middleName', { autocomplete: 'additional-name', maxlength: '100', required: '' });
  const dob = field('Birthdate', 'birthDate', {
    type: 'date', autocomplete: 'bday', min: '1900-01-01', max: new Date().toISOString().slice(0, 10), required: ''
  });
  first.input.value = values.firstName || '';
  last.input.value = values.lastName || '';
  middle.input.value = values.middleName || '';
  dob.input.value = values.birthDate || '';
  const line = element('div', '', { class: 'split' });
  line.append(first.wrap, middle.wrap);
  const noMiddle = element('input', '', { type: 'checkbox', name: 'noMiddle' });
  noMiddle.checked = values.noMiddle === true;
  middle.input.disabled = noMiddle.checked;
  middle.input.required = !noMiddle.checked;
  const check = element('label', '', { class: 'check' });
  check.append(noMiddle, 'I don’t have a middle name');
  noMiddle.addEventListener('change', () => {
    middle.input.disabled = noMiddle.checked;
    middle.input.required = !noMiddle.checked;
  });
  const details = element('div', '', { class: 'split' });
  details.append(last.wrap, dob.wrap);
  return [line, check, details];
}

function formValues(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  data.noMiddle = data.noMiddle === 'on';
  return data;
}

function wireForm(form, submit, error, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      await action();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
}

function loadCaptcha() {
  if (!captchaScript) {
    captchaScript = new Promise((resolve, reject) => {
      const script = element('script', '', { src: 'https://www.google.com/recaptcha/api.js?render=explicit' });
      script.addEventListener('load', () => window.grecaptcha.ready(resolve));
      script.addEventListener('error', () => { script.remove(); captchaScript = undefined; reject(new Error('The robot check couldn’t load. Reload the page to try again.')); });
      document.head.append(script);
    });
  }
  return captchaScript;
}

let loginReady;
function prepareGoogle(config) {
  return loginReady ??= import('/google.js').then(sdk => {
    const auth = sdk.initializeAuth(sdk.initializeApp(config), {
      persistence: sdk.inMemoryPersistence, popupRedirectResolver: sdk.browserPopupRedirectResolver
    });
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return async () => {
      const result = await sdk.signInWithPopup(auth, provider);
      try {
        const profile = sdk.getAdditionalUserInfo(result)?.profile;
        await api('/google/firebase', { idToken: await result.user.getIdToken(),
          firstName: profile?.given_name, lastName: profile?.family_name });
      } finally { await sdk.signOut(auth); }
    };
  });
}

function googleButton(config) {
  const action = config.firebase ? button('Continue with Google', 'button secondary') : link('Continue with Google', '/api/google/start');
  if (config.firebase) {
    const error = errorBox();
    action.disabled = true;
    prepareGoogle(config.firebase).then(login => {
      action.disabled = false;
      action.addEventListener('click', async () => {
        error.remove();
        action.disabled = true;
        try {
          await login();
          location.assign('/account');
        } catch (e) {
          action.disabled = false;
          if (e.code === 'auth/popup-closed-by-user') return;
          error.textContent = e.code === 'auth/popup-blocked' ? 'Allow pop-ups for OceanPearl and try again.'
            : e.code ? 'Google sign-in failed (' + e.code + '). Please try again.' : e.message;
          action.after(error);
        }
      });
    }).catch(() => {
      error.textContent = 'Google sign-in could not load. Refresh the page to retry.';
      action.after(error);
    });
  }
  const mark = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  mark.setAttribute('viewBox', '0 0 24 24');
  mark.setAttribute('class', 'google-g');
  mark.setAttribute('aria-hidden', 'true');
  for (const [fill, d] of [
    ['#4285F4', 'M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.36z'],
    ['#34A853', 'M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.97-3.38.97-2.6 0-4.81-1.76-5.6-4.13H3.05v2.59A10 10 0 0 0 12 22z'],
    ['#FBBC05', 'M6.4 13.92a6 6 0 0 1 0-3.84V7.49H3.05a10 10 0 0 0 0 9.02l3.35-2.59z'],
    ['#EA4335', 'M12 5.95c1.47 0 2.79.5 3.82 1.49l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.95 5.49l3.35 2.59C7.19 7.71 9.4 5.95 12 5.95z']
  ]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', fill);
    path.setAttribute('d', d);
    mark.append(path);
  }
  action.prepend(mark);
  return action;
}

function showHome(config, mode = 'signin', emailValue = '') {
  panel.replaceChildren();
  setScene(mode);
  const register = mode === 'register';
  homeSwitch = () => {
    showHome(config, register ? 'signin' : 'register', panel.querySelector('[name=email]')?.value || '');
    panel.querySelector('h2').focus({ preventScroll: true });
  };
  title(register ? 'Create account' : 'Login',
    register ? 'Your OceanPearl journey starts here.' : 'Welcome back to OceanPearl.');
  panel.querySelector('h2').setAttribute('tabindex', '-1');

  const statuses = {
    google: 'Google sign-in didn’t finish. Please try again.',
    gmail: 'Choose a Gmail account to sign in with Google.',
    setup: 'Google sign-in is being configured.'
  };
  const status = new URLSearchParams(location.search).get('status');
  if (Object.hasOwn(statuses, status)) panel.append(paragraph(statuses[status], 'notice'));
  if (!config.email || !config.google) {
    const note = !config.email && !config.google ? 'Account services are being configured. You can preview the forms below.'
      : (!config.email ? 'Email registration and sign-in are being configured.' : 'Google sign-in is being configured.');
    panel.append(paragraph(note, 'notice'));
  }
  if (config.google) {
    panel.append(googleButton(config), paragraph(register ? 'or register with email' : 'or sign in with email', 'divider'));
  } else {
    const unavailable = button('Continue with Google', 'button secondary');
    unavailable.disabled = true;
    panel.append(unavailable, paragraph(register ? 'or register with email' : 'or sign in with email', 'divider'));
  }

  const form = element('form', '', { class: 'form' });
  const email = field('Email address', 'email', { type: 'email', autocomplete: 'email', placeholder: 'name@example.com', maxlength: '254', required: '' });
  email.input.value = emailValue;
  if (register) form.append(...profileFields());
  else form.append(email.wrap);
  const captcha = element('div', '', { class: 'captcha' });
  const submit = button(register ? 'Send verification code' : 'Send sign-in code', 'button', 'submit');
  const error = errorBox();
  submit.disabled = true;
  if (config.email) form.append(captcha);
  if (register) form.append(email.wrap, paragraph('Authorized OceanPearl administrators can view your account details.', 'notice'));
  form.append(error, submit);
  panel.append(form);
  const switchLine = element('p', '', { class: 'switch-line' });
  const switchAction = button(register ? 'Sign in' : 'Sign up', 'text-button');
  switchAction.addEventListener('click', homeSwitch);
  switchLine.append(register ? 'Already a member? ' : 'Don’t have an account? ', switchAction);
  panel.append(switchLine);

  if (!config.email) return;
  let widgetId;
  loadCaptcha().then(() => {
    if (!captcha.isConnected) return;
    widgetId = window.grecaptcha.render(captcha, { sitekey: config.siteKey, theme: 'dark' });
    submit.disabled = false;
  }).catch(err => { error.textContent = err.message; });
  wireForm(form, submit, error, async () => {
    const body = { ...formValues(form), mode, captcha: window.grecaptcha.getResponse(widgetId) };
    try {
      await api('/email/start', body);
      showCode(config, mode, body.email);
    } catch (err) {
      window.grecaptcha.reset(widgetId);
      throw err;
    }
  });
}

function showCode(config, mode, email) {
  setScene('verify');
  panel.replaceChildren();
  title('Check your email', 'Enter the six-digit code sent to ' + email + '. The code expires after 10 minutes.');
  const form = element('form', '', { class: 'form' });
  const code = field('Verification code', 'code', {
    inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: '6', required: ''
  });
  const submit = button('Verify email', 'button', 'submit');
  const error = errorBox();
  const change = button('Change email or request a new code', 'text-button');
  change.addEventListener('click', () => showHome(config, mode, email));
  form.append(code.wrap, error, submit, change);
  panel.append(form);
  code.input.focus();
  wireForm(form, submit, error, async () => {
    await api('/email/verify', { code: code.input.value.trim() });
    location.href = '/account?verified=1';
  });
}

function signOut() {
  const control = button('Sign out', 'button secondary');
  control.addEventListener('click', async () => {
    control.disabled = true;
    try {
      await api('/logout', {});
      location.href = '/';
    } catch {
      control.textContent = 'Sign out again';
      control.disabled = false;
    }
  });
  return control;
}

function showAccount(user) {
  setScene('account');
  panel.replaceChildren();
  if (!user.birthDate) {
    title('Complete your profile', 'Confirm your name and enter your birthdate to finish registration.');
    panel.append(paragraph('Authorized OceanPearl administrators can view your account details.', 'notice'));
    const form = element('form', '', { class: 'form' });
    const submit = button('Save profile', 'button', 'submit');
    const error = errorBox();
    form.append(...profileFields(user), error, submit, signOut());
    panel.append(form);
    wireForm(form, submit, error, async () => {
      await api('/profile', formValues(form));
      location.href = '/account?verified=1';
    });
    return;
  }
  main.classList.add('learning-layout');
  mountTraining(panel, user, api, signOut);
}

const nameOnCertificate = profile => [profile.firstName, profile.noMiddle ? '' : profile.middleName, profile.lastName]
  .map(part => part?.trim()).filter(Boolean).join(' ');
const editDate = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
});
const certificateDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeZone: 'Asia/Manila'
});

async function showSettings() {
  setScene('account');
  main.classList.add('learning-layout');
  panel.replaceChildren();
  const heading = element('div', '', { class: 'admin-head' });
  const navigation = element('nav', '', { class: 'learning-controls', 'aria-label': 'Account navigation' });
  navigation.append(link('Courses', '/courses'), signOut());
  heading.append(element('h1', 'Settings'), navigation);
  const loading = paragraph('Loading your settings…');
  panel.append(heading, loading);
  const { profile, email, signInMethod, certificates } = await api('/settings');
  loading.remove();

  const grid = element('div', '', { class: 'settings-grid' });
  const profileSection = element('section', '', { class: 'course-card', 'aria-labelledby': 'profile-heading' });
  const profileBody = element('div');
  profileSection.append(element('h2', 'Profile', { id: 'profile-heading' }), profileBody);

  function drawProfile(current, feedback = '') {
    const form = element('form', '', { class: 'form' });
    const fields = element('fieldset', '', { class: 'settings-fields' });
    fields.disabled = !current.canEdit;
    fields.append(...profileFields({ ...current, noMiddle: !current.middleName }));
    const preview = element('output', nameOnCertificate(current), { class: 'settings-name', 'aria-live': 'polite' });
    const updatePreview = () => { preview.textContent = nameOnCertificate(formValues(form)) || 'Enter your full name'; };
    fields.addEventListener('input', updatePreview);
    fields.addEventListener('change', updatePreview);
    const name = element('div', '', { class: 'settings-preview' });
    name.append(element('span', 'Name on future certificates'), preview);
    const status = paragraph(feedback, 'success-note');
    status.setAttribute('role', 'status');
    if (feedback) status.tabIndex = -1;
    const cooldown = paragraph(current.canEdit
      ? 'You can save profile changes once every seven days.'
      : 'Next profile edit available ' + editDate.format(new Date(current.nextEditAt)) + '.', 'notice');
    profileBody.replaceChildren(cooldown, form);
    form.append(fields, name, status);
    if (feedback) status.focus();
    if (!current.canEdit) return;

    const submit = button('Save profile changes', 'button', 'submit');
    const error = errorBox();
    form.append(error, submit);
    wireForm(form, submit, error, async () => {
      try {
        const saved = await api('/settings/profile', formValues(form));
        drawProfile(saved.profile, saved.changed ? 'Profile saved.' : 'Your profile is already up to date.');
      } catch (err) {
        if (err.profile) drawProfile(err.profile, err.message);
        else throw err;
      }
    });
  }

  const account = element('section', '', { class: 'course-card', 'aria-labelledby': 'account-heading' });
  const accountDetails = element('dl', '', { class: 'settings-details' });
  accountDetails.append(element('dt', 'Verified email'), element('dd', email),
    element('dt', 'Signed in with'), element('dd', signInMethod));
  account.append(element('h2', 'Account & sign-in', { id: 'account-heading' }), accountDetails);
  grid.append(profileSection, account);
  const certificateSection = element('section', '', { class: 'settings-certificates', 'aria-labelledby': 'certificates-heading' });
  const requests = element('div', '', { class: 'course-grid' });
  certificateSection.append(element('h2', 'My certificates', { id: 'certificates-heading' }), requests);
  panel.append(grid, certificateSection);
  drawProfile(profile);
  drawCertificates(certificates);

  function drawCertificates(records) {
    requests.replaceChildren();
    if (!records.length) {
      requests.append(paragraph('Complete a course to see your certificate here.'));
      return;
    }
    for (const record of records) {
      const card = element('article', '', { class: 'course-card' });
      const status = paragraph('', 'course-meta');
      status.setAttribute('role', 'status');
      card.append(element('h3', record.course_title),
        paragraph('Issued to ' + record.full_name + ' on ' + certificateDate.format(new Date(record.completed_at)), 'course-meta'),
        link('Download PDF certificate', '/api/certificates/' + record.id), status);
      if (record.correction_status === 'pending') status.textContent = 'Correction awaiting review for ' + record.requested_name + '.';
      if (record.correction_status === 'approved') status.textContent = 'Name correction approved. Download the updated PDF above.';
      if (record.correction_status === 'declined') status.textContent = 'The previous correction request was declined.';
      if (record.correction_status !== 'pending') {
        const details = element('details', '', { class: 'correction-form' });
        details.append(element('summary', 'Request a name correction'));
        const form = element('form', '', { class: 'form' });
        const name = field('Correct full name', 'name', { autocomplete: 'name', maxlength: '302', required: '' });
        const submit = button('Send correction request', 'button', 'submit');
        const error = errorBox();
        form.append(name.wrap, error, submit);
        details.append(form);
        card.append(details);
        wireForm(form, submit, error, async () => {
          await api('/settings/certificates/' + record.id + '/correction', { name: name.input.value });
          details.remove();
          status.textContent = 'Correction request sent. It is awaiting admin review.';
          status.tabIndex = -1;
          status.focus();
        });
      }
      requests.append(card);
    }
  }
}

function showAdmin(config, user) {
  main.classList.add('admin-layout');
  panel.replaceChildren();
  if (!user?.admin) {
    title('Admin dashboard', 'Access is limited to authorized Google accounts.');
    if (user && !user.birthDate) panel.append(link('Complete your profile', '/account'));
    else if (config.google) panel.append(googleButton(config));
    else panel.append(paragraph('Admin sign-in is being configured.', 'notice'));
    return;
  }

  const heading = element('div', '', { class: 'admin-head' });
  const intro = element('div');
  intro.append(element('h1', 'Members'), paragraph('Verified accounts with completed profiles.'));
  const navigation = element('div', '', { class: 'learning-controls' });
  navigation.append(link('Settings', '/settings'), signOut());
  heading.append(intro, navigation);
  const search = element('form', '', { class: 'search' });
  const query = field('Find a member', 'q', { type: 'search', placeholder: 'Search by name or email', maxlength: '100' });
  search.append(query.wrap, button('Search', 'button', 'submit'));
  const results = element('div', '', { 'aria-live': 'polite' });
  panel.append(heading, search, results);

  let requestNumber = 0;
  let filter = '';
  async function load(page) {
    const number = ++requestNumber;
    results.replaceChildren(paragraph('Loading members…'));
    try {
      const response = await api('/admin/members?' + new URLSearchParams({ q: filter, page }));
      if (number !== requestNumber) return;
      results.replaceChildren();
      if (!response.members.length) {
        results.append(paragraph(filter ? 'No members match your search.' : 'No completed registrations yet.', 'notice'));
        return;
      }
      const wrap = element('div', '', { class: 'table-wrap', tabindex: '0', 'aria-label': 'Member records' });
      const table = element('table');
      const head = table.createTHead().insertRow();
      for (const label of ['First name', 'Middle name', 'Last name', 'Birthdate', 'Email', 'Sign-in method']) {
        head.append(element('th', label, { scope: 'col' }));
      }
      const body = table.createTBody();
      for (const row of response.members) {
        const tr = body.insertRow();
        for (const value of [row.first_name, row.middle_name || 'None', row.last_name, row.birth_date,
          row.email, row.google ? 'Google linked' : 'Email']) tr.insertCell().textContent = value;
      }
      wrap.append(table);
      const paging = element('div', '', { class: 'paging' });
      const previous = button('Previous', 'text-button');
      const next = button('Next', 'text-button');
      previous.disabled = page === 1;
      next.disabled = !response.next;
      previous.addEventListener('click', () => load(page - 1));
      next.addEventListener('click', () => load(page + 1));
      paging.append(previous, element('span', 'Page ' + page), next);
      results.append(wrap, paging);
    } catch (error) {
      if (number === requestNumber) results.replaceChildren(paragraph(error.message, 'error'));
    }
  }
  search.addEventListener('submit', event => {
    event.preventDefault();
    filter = query.input.value;
    load(1);
  });
  load(1);
  mountAdminTraining(panel, api);
}

async function initialize() {
  try {
    const [config, { user }] = await Promise.all([api('/config'), api('/me')]);
    if (location.pathname === '/admin') showAdmin(config, user);
    else if (location.pathname === '/settings' && user?.birthDate) await showSettings();
    else if (user) showAccount(user);
    else showHome(config);
  } catch (error) {
    panel.replaceChildren(paragraph(error.message, 'error'), link('Try again', location.pathname));
  } finally {
    panel.setAttribute('aria-busy', 'false');
  }
}

initialize();
