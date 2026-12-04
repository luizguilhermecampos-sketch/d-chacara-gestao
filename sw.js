/* 2.7.0: network only. Never cache Supabase, credentials or business records. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const r = event.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  if(r.mode !== 'navigate'){event.respondWith(fetch(r,{cache:'no-store'}));return;}
  event.respondWith(fetch(r, {cache: 'no-store'}).catch(() => new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sem conexão</title><body style="font:18px system-ui;padding:32px;color:#063826"><h1>Sem conexão</h1><p>Conecte-se à internet para abrir o sistema com segurança.</p><button onclick="location.reload()">Tentar novamente</button></body></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
