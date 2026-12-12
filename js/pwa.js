/* ============================================================
   D CHÁCARA EMPÓRIO — AgroGestão v2.8.0 — js/pwa.js
   ------------------------------------------------------------
   CORREÇÃO v2.8.0 (bug relatado em 05/12/2026: "com o passar
   do tempo o sistema parece desatualizado e só volta depois
   de limpar o cache").

   Causa real, encontrada no código da v2.7.0:
   1) O aviso de nova versão era INVISÍVEL. checkVersion()
      só fazia update.hidden=false — mas o botão "Atualizar
      sistema" já nascia com hidden=false, ou seja, estava
      sempre visível. Nada dizia ao usuário que havia uma
      versão nova. O service worker já era network-only
      (sem cache offline), então não era um cache de app
      prendendo a versão velha: era falta de aviso.
   2) A atualização não esperava o service worker novo
      ativar: refreshApp() chamava reg.update() e recarregava
      na hora, e a recarga podia ser atendida pelo SW antigo.
   3) O sw.js não tinha canal de mensagem (SKIP_WAITING)
      nem limpeza de caches antigos; o navegador só verifica
      o sw.js periodicamente (até 24h).

   Correção nesta versão:
   - Banner visível "Nova versão X disponível" + botão
     "Atualizar agora" quando version.json traz versão
     diferente da instalada (verificado a cada 60 s).
   - "Atualizar agora" espera o SW novo ativar (mensagem
     SKIP_WAITING + controllerchange), limpa o Cache Storage
     e só então recarrega com ?refresh=<tempo>. Depois da
     recarga, mostra "Sistema atualizado para a vX".
   - Se já estiver na versão mais recente, o botão avisa
     isso em vez de recarregar à toa.
   - NUNCA apaga dados do usuário: localStorage, sessão e
     Supabase não são tocados. Só o Cache Storage é limpo
     (o app nunca guardou dados de negócio lá).
   - NÃO promete funcionamento offline: o SW continua
     network-only; sem internet, abre a página "Sem conexão".
   ============================================================ */
(() => {
  const VERSION = '2.8.1';
  const UPDATED_FLAG = 'dc_updated_to_v2';
  let promptEvent = null;
  let serviceReg = null;
  let updateAvailable = '';      // versão remota, quando há uma mais nova
  let updateDismissedFor = '';   // versão dispensada nesta sessão (botão "Depois")
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  /* ---------- Banner de nova versão (o aviso que faltava) ---------- */
  const banner = document.createElement('div');
  banner.className = 'dc-update-banner';
  banner.hidden = true;
  banner.setAttribute('role', 'alert');
  const bannerText = document.createElement('span');
  const bannerGo = document.createElement('button');
  bannerGo.type = 'button';
  bannerGo.className = 'dc-update-go';
  bannerGo.textContent = 'Atualizar agora';
  const bannerLater = document.createElement('button');
  bannerLater.type = 'button';
  bannerLater.className = 'dc-update-later';
  bannerLater.textContent = 'Depois';
  banner.append(bannerText, bannerGo, bannerLater);
  document.body.append(banner);

  function showBanner(remote) {
    updateAvailable = remote;
    bannerText.innerHTML = '';
    bannerText.textContent = `Nova versão ${remote} disponível — você está na ${VERSION}. Atualize para receber as novidades.`;
    banner.hidden = false;
    updateBtn.textContent = `Atualizar para v${remote}`;
    updateBtn.classList.add('has-update');
    if (shortcut) shortcut.textContent = `Atualizar para v${remote}`;
  }
  function hideBanner() { banner.hidden = true; }
  bannerLater.onclick = () => { updateDismissedFor = updateAvailable; hideBanner(); };
  bannerGo.onclick = () => refreshApp();

  function showUpdatedNotice() {
    let done = '';
    try { done = sessionStorage.getItem(UPDATED_FLAG) || ''; } catch (_) {}
    if (!done || done !== VERSION) return;
    try { sessionStorage.removeItem(UPDATED_FLAG); } catch (_) {}
    const toast = document.createElement('div');
    toast.className = 'dc-updated-toast';
    toast.textContent = `Sistema atualizado para a v${VERSION}.`;
    document.body.append(toast);
    setTimeout(() => toast.remove(), 6000);
  }

  /* ---------- Painel instalar/atualizar (como na 2.7.0) ---------- */
  const panel = document.createElement('aside');
  panel.className = 'dc-pwa-panel';
  panel.setAttribute('aria-label', 'Instalação e atualização do aplicativo');
  const install = document.createElement('button');
  install.type = 'button'; install.textContent = 'Instalar aplicativo';
  const updateBtn = document.createElement('button');
  updateBtn.type = 'button'; updateBtn.textContent = 'Atualizar sistema';
  const close = document.createElement('button');
  close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Ocultar opções do aplicativo');
  panel.append(install, updateBtn, close);
  document.body.append(panel);
  let dismissed = false;
  function render() { install.hidden = standalone() || dismissed; panel.hidden = install.hidden && updateBtn.hidden; }
  close.onclick = () => { dismissed = true; render(); }; // fechar o painel NÃO esconde o banner de nova versão
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptEvent = e; render(); });
  window.addEventListener('appinstalled', () => { promptEvent = null; dismissed = true; render(); });
  install.onclick = async () => {
    if (promptEvent) {
      const e = promptEvent; promptEvent = null;
      try { await e.prompt(); const choice = await e.userChoice; if (choice.outcome === 'accepted') dismissed = true; } catch (_) {}
      render(); return;
    }
    alert(/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.' : 'Abra o menu do Chrome ou Edge e procure Instalar aplicativo, Instalar página como aplicativo ou Adicionar à tela inicial.');
  };

  /* ---------- Atualização ---------- */
  async function fetchRemoteVersion() {
    const r = await fetch(new URL('version.json?check=' + Date.now(), document.baseURI), { cache: 'no-store' });
    if (!r.ok) throw Error('Não foi possível consultar a versão.');
    const v = await r.json();
    return (typeof v.version === 'string' && v.version) || '';
  }
  function waitForController(timeoutMs) {
    if (!navigator.serviceWorker.controller) return Promise.resolve(true);
    return new Promise(resolve => {
      let done = false;
      const finish = ok => { if (!done) { done = true; resolve(ok); } };
      const onChange = () => { navigator.serviceWorker.removeEventListener('controllerchange', onChange); finish(true); };
      navigator.serviceWorker.addEventListener('controllerchange', onChange);
      setTimeout(() => { navigator.serviceWorker.removeEventListener('controllerchange', onChange); finish(false); }, timeoutMs || 5000);
    });
  }
  async function refreshApp() {
    if (!confirm('Finalize lançamentos em andamento antes de atualizar. Campos ainda não salvos serão descartados. Continuar?')) return;
    updateBtn.disabled = true; bannerGo.disabled = true;
    try {
      if (document.body.dataset.page && !window.dcBeforeUpdate) throw Error('Aguarde o carregamento do sistema.');
      if (window.dcBeforeUpdate && !(await window.dcBeforeUpdate())) throw Error('Existem dados pendentes ou conflito de sincronização.');
      if (localStorage.getItem('dchacara_pending_sync_v2') === '1') throw Error('Existem dados pendentes. Sincronize antes.');
      const remote = await fetchRemoteVersion();
      if (!remote) throw Error('Não foi possível consultar a versão.');
      // Recarrega também na mesma versão para recuperar falhas locais.
      // 1) pede ao navegador para buscar um service worker novo, se houver
      if (serviceReg) { try { await serviceReg.update(); } catch (_) {} }
      // 2) se o SW novo já baixou e está esperando, ativa ele agora
      if (serviceReg && serviceReg.waiting) {
        const activated = waitForController(5000);
        serviceReg.waiting.postMessage('SKIP_WAITING');
        await activated;
      }
      // 3) limpa o Cache Storage (o app não guarda dados de negócio lá)
      if ('caches' in window) {
        try { const keys = await caches.keys(); await Promise.all(keys.filter(k => /d.?ch[aá]cara|agrogest[aã]o/i.test(k)).map(k => caches.delete(k))); } catch (_) {}
      }
      // 4) marca a versão esperada e recarrega sem usar cache de navegação
      try { sessionStorage.setItem(UPDATED_FLAG, remote); } catch (_) {}
      const u = new URL(location.href);
      u.searchParams.set('refresh', Date.now());
      location.replace(u.href);
    } catch (e) {
      alert('Atualização não concluída: ' + e.message);
    } finally {
      updateBtn.disabled = false; bannerGo.disabled = false;
    }
  }
  updateBtn.onclick = refreshApp;
  const shortcut = document.createElement('button');
  shortcut.className = 'btn outline'; shortcut.textContent = 'Atualizar sistema'; shortcut.onclick = refreshApp;
  const attach = () => {
    if (!banner.isConnected) document.body.append(banner);
    if (!panel.isConnected) document.body.append(panel);
    const top = document.querySelector('.topbar');
    if (top && !shortcut.isConnected) top.prepend(shortcut);
  };
  attach();
  new MutationObserver(attach).observe(document.body, { childList: true });

  /* ---------- Verificação de versão (a cada 60 s) ---------- */
  async function checkVersion() {
    if (!navigator.onLine || document.hidden) return;
    try {
      const remote = await fetchRemoteVersion();
      if (remote && remote !== VERSION && updateDismissedFor !== remote) showBanner(remote);
    } catch (_) { /* sem rede: tenta de novo no próximo ciclo */ }
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
      serviceReg = reg;
      // Pede ao navegador para verificar o SW novo com mais frequência.
      setInterval(() => reg.update().catch(() => {}), 10 * 60 * 1000);
      window.addEventListener('online', () => reg.update().catch(() => {}));
    }).catch(console.warn);
  }
  document.addEventListener('visibilitychange', checkVersion);
  window.addEventListener('online', checkVersion);
  window.addEventListener('focus', checkVersion);
  setInterval(checkVersion, 60000);
  checkVersion();
  showUpdatedNotice();
  render();
})();
