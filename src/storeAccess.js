import { referenceAdminTicket } from './referenceAdmin';

let cachedTicket;
let expiresAt = 0;
let pending;

async function editorTicket() {
  if (cachedTicket && Date.now() < expiresAt) return cachedTicket;
  if (!pending) {
    pending = referenceAdminTicket('store-builder').then(ticket => {
      cachedTicket = ticket;
      expiresAt = Date.now() + 45_000;
      return ticket;
    }).finally(() => { pending = undefined; });
  }
  return pending;
}

export async function staffFetch(path, options = {}) {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) throw new Error('Ungültiges Ziel für die Anmeldung.');
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + await editorTicket());
  return fetch(url, { ...options, headers, redirect: 'error' });
}
