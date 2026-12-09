const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const message = element('message');
const section = element('consent');
const allow = element<HTMLButtonElement>('allow');
const deny = element<HTMLButtonElement>('deny');

const errors: Record<string, string> = {
  sign_in_expired: 'This sign-in request has expired. Please start again from your app.',
  sign_in_cancelled: 'Sign-in was cancelled. You can start again when you’re ready.',
  sign_in_failed: 'We couldn’t complete sign-in. Please try again.',
  email_unverified: 'Please verify your email with Google before signing in.',
  account_closed: 'This account is closed.',
  unknown_client: 'This app is not registered. Please reconnect from your app.',
  invalid_request: 'This connection request is invalid. Please start again from your app.',
};
const scopes: Record<string, string> = {
  'recipes:read': 'Read your profile, templates and installs',
  'recipes:install': 'Install templates and check for updates',
  'recipes:create': 'Create templates and update your own',
  'recipes:rate': 'Rate templates on your behalf',
};

interface Pending {
  client: { name: string | null; redirect_host: string; on_this_device: boolean };
  user: { name: string; email: string };
  scopes: string[];
  csrf: string;
}

async function start() {
  const error = new URLSearchParams(location.search).get('error');
  if (error) {
    message.textContent = errors[error] ?? errors.invalid_request ?? '';
    return;
  }
  const response = await fetch('/api/auth/consent', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) throw new Error('No pending consent');
  const pending = (await response.json()) as Pending;
  // All client/profile strings remain text, never HTML.
  message.textContent = `${pending.client.name ?? 'An app'} wants access to Muse Recipes. You’ll return to ${pending.client.redirect_host}${pending.client.on_this_device ? ' on this device' : ''}.`;
  element('identity').textContent = `Signing in as ${pending.user.name} (${pending.user.email}).`;
  for (const scope of pending.scopes) {
    const item = document.createElement('li');
    item.textContent = scopes[scope] ?? scope;
    element('scopes').append(item);
  }
  section.hidden = false;
  const decide = async (decision: 'allow' | 'deny') => {
    allow.disabled = deny.disabled = true;
    try {
      const answer = await fetch('/api/auth/consent', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, csrf: pending.csrf }),
      });
      if (!answer.ok) throw new Error('Consent failed');
      const result = (await answer.json()) as { redirect_to: string };
      const target = new URL(result.redirect_to);
      if (
        target.protocol !== 'https:' &&
        !(
          target.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
        )
      )
        throw new Error('Invalid redirect');
      location.assign(target.href);
    } catch {
      section.hidden = true;
      message.textContent =
        'We couldn’t complete the connection. Please start again from your app.';
    }
  };
  allow.addEventListener('click', () => {
    void decide('allow');
  });
  deny.addEventListener('click', () => {
    void decide('deny');
  });
}

void start().catch(() => {
  section.hidden = true;
  message.textContent = 'No connection request is waiting. Please start again from your app.';
});
