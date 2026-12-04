(() => {
  const VERSION = '2.7.0';
  let promptEvent = null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const panel = document.createElement('aside');
  panel.className = 'dc-pwa-panel';
  panel.setAttribute('aria-label','Instalação e atualização do aplicativo');
  const install = document.createElement('button');
  install.type = 'button'; install.textContent = 'Instalar aplicativo';
  const update = document.createElement('button');
  update.type = 'button'; update.textContent = 'Atualizar sistema'; update.hidden = false;
  const close = document.createElement('button');
  close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label','Ocultar opções do aplicativo');
  panel.append(install, update, close);
  document.body.append(panel);
  let dismissed = false;
  function render() { install.hidden = standalone() || dismissed; panel.hidden = install.hidden && update.hidden; }
  close.onclick = () => { dismissed = true; update.hidden = true; render(); };
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptEvent = e; render(); });
  window.addEventListener('appinstalled', () => { promptEvent = null; dismissed = true; render(); });
  install.onclick = async () => {
    if (promptEvent) {
      const e = promptEvent; promptEvent = null;
      try { await e.prompt(); const choice = await e.userChoice; if(choice.outcome === 'accepted') dismissed = true; } catch (_) {}
      render(); return;
    }
    alert(/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1) ? 'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.' : 'Abra o menu do Chrome ou Edge e procure Instalar aplicativo, Instalar página como aplicativo ou Adicionar à tela inicial.');
  };
  async function refreshApp(){if(!confirm('Finalize lançamentos em andamento antes de atualizar. Campos ainda não salvos serão descartados. Continuar?'))return;update.disabled=true;try{if(window.dcBeforeUpdate&&!(await window.dcBeforeUpdate()))throw Error('Existem dados pendentes ou conflito de sincronização.');if(localStorage.getItem('dchacara_pending_sync_v2')==='1')throw Error('Existem dados pendentes. Sincronize antes.');const r=await fetch(new URL('version.json?check='+Date.now(),document.baseURI),{cache:'no-store'});if(!r.ok)throw Error('Não foi possível consultar a versão.');if('serviceWorker' in navigator){const reg=await navigator.serviceWorker.getRegistration();if(reg)await reg.update();}const u=new URL(location.href);u.searchParams.set('refresh',Date.now());location.replace(u.href);}catch(e){alert('Atualização não concluída: '+e.message);}finally{update.disabled=false;}}
  update.onclick=refreshApp;const shortcut=document.createElement('button');shortcut.className='btn outline';shortcut.textContent='Atualizar sistema';shortcut.onclick=refreshApp;const attach=()=>{const top=document.querySelector('.topbar');if(top&&!shortcut.isConnected)top.prepend(shortcut);};attach();new MutationObserver(attach).observe(document.body,{childList:true});
  async function checkVersion() {
    if (!navigator.onLine || document.hidden) return;
    try { const r = await fetch(new URL('version.json', document.baseURI), {cache:'no-store'}); if(!r.ok) return; const v = await r.json(); if(typeof v.version==='string' && v.version!==VERSION){update.hidden=false;render();} } catch (_) {}
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'}).then(reg => { window.addEventListener('online', () => reg.update().catch(()=>{})); }).catch(console.warn);
  }
  document.addEventListener('visibilitychange', checkVersion);
  window.addEventListener('online', checkVersion);
  setInterval(checkVersion, 60000); checkVersion(); render();
})();
