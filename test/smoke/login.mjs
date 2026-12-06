// Smoke test of a running app (the CI runs it against the Docker image): a real password login,
// as a browser without JavaScript sends it (the form's own fields plus e-mail and password). It
// goes through argon2id verification, the session cookie and an authenticated page.
// Usage: node test/smoke/login.mjs <base URL>. Uses the demo's public fictitious credentials.
// Plain JavaScript without dependencies: it runs on the CI runner without `npm ci`.

const base = process.argv[2];
if (!base) {
  console.error('Uso: node test/smoke/login.mjs <URL base>');
  process.exit(2);
}

const DOCTOR = {
  email: 'medica@example.com',
  password: 'demo-medica-2026',
  name: 'Dra. Marina Exemplo',
};

function fail(message) {
  console.error(`smoke login: ${message}`);
  process.exit(1);
}

const ENTITIES = {
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};
const decode = (text) => text.replace(/&(quot|#x27|#39|lt|gt|amp);/g, (entity) => ENTITIES[entity]);
const attribute = (tag, name) => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]) : undefined;
};

/** The password form of /entrar and its own fields (Next.js puts the action's id in hidden inputs). */
async function loginForm() {
  const response = await fetch(`${base}/entrar`);
  if (response.status !== 200) fail(`GET /entrar answered ${response.status}`);
  const html = await response.text();
  const form = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)]
    .map((match) => match[0])
    .find((candidate) => /\sname="password"/.test(candidate));
  if (!form) fail('no password form on /entrar');
  const fields = new FormData();
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = attribute(tag, 'name');
    if (name && attribute(tag, 'type') === 'hidden')
      fields.append(name, attribute(tag, 'value') ?? '');
  }
  return fields;
}

async function submit(password) {
  const fields = await loginForm();
  fields.append('email', DOCTOR.email);
  fields.append('password', password);
  return fetch(`${base}/entrar`, {
    method: 'POST',
    body: fields,
    headers: { origin: new URL(base).origin },
    redirect: 'manual',
  });
}

const sessionCookieOf = (response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .find((pair) => /session/i.test(pair.split('=')[0]) && pair.split('=')[1]);

// A wrong password signs nobody in.
const refused = await submit('senha-errada');
if (sessionCookieOf(refused)) fail('a wrong password got a session cookie');

const accepted = await submit(DOCTOR.password);
const location = accepted.headers.get('location') ?? '';
if (accepted.status !== 303 || !location.endsWith('/painel')) {
  fail(`login answered ${accepted.status} to ${location || '(no location)'}`);
}
const session = sessionCookieOf(accepted);
if (!session) fail('no session cookie after the login');

const panel = await fetch(`${base}/painel`, { headers: { cookie: session }, redirect: 'manual' });
const page = await panel.text();
if (panel.status !== 200 || !page.includes(DOCTOR.name)) {
  fail(`GET /painel with the session answered ${panel.status}`);
}
console.log('smoke login: ok (wrong password refused; login, session cookie and panel)');
