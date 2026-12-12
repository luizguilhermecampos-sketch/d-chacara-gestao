/* 2.8.0: network only. Never cache Supabase, credentials or business records.
   Atualização (correção v2.8.0): quando o app publica uma versão nova, o
   js/pwa.js pede SKIP_WAITING e espera o SW novo assumir antes de recarregar.
   Na ativação, caches antigos do Cache Storage são apagados — o app nunca
   guardou dados de negócio no Cache Storage (dados ficam no localStorage e
   no Supabase), então nada do usuário é perdido. Sem internet, continua sem
   funcionamento offline: abre a página "Sem conexão". */
const SW_VERSION = '2.8.1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  if ('caches' in self) {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => /d.?ch[aá]cara|agrogest[aã]o/i.test(k)).map(k => caches.delete(k)));
  }
  await self.clients.claim();
})()));
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const r = event.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  if (r.mode !== 'navigate') { event.respondWith(fetch(r, { cache: 'no-store' })); return; }
  event.respondWith(fetch(r, { cache: 'no-store' }).catch(() => new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sem conexão</title><body style="font:18px system-ui;padding:32px;color:#063826"><h1>Sem conexão</h1><p>Conecte-se à internet para abrir o sistema com segurança.</p><button onclick="location.reload()">Tentar novamente</button></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
