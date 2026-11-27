(async()=>{
  const $=s=>document.querySelector(s);
  const msg=$('#loginMsg');
  const sb=window.dchacaraSupabase;
  const form=$('#loginForm');
  const loginInput=$('#login');
  const passwordInput=$('#password');
  const rememberInput=$('#remember');

  if(!sb){
    msg.textContent='Não foi possível carregar a conexão com o Supabase.';
    return;
  }

  passwordInput.value='';
  const saved=localStorage.getItem('dchacara_login_supabase_v1');
  if(saved){ loginInput.value=saved; rememberInput.checked=true; }

  try{
    if('credentials' in navigator && window.PasswordCredential){
      const cred=await navigator.credentials.get({password:true, mediation:'optional'});
      if(cred){
        if(!loginInput.value) loginInput.value=(cred.id||'').replace(/@dchacara\.local$/i,'');
        if(!passwordInput.value) passwordInput.value=cred.password||'';
        rememberInput.checked=true;
      }
    }
  }catch(_){ }

  const {data:{session}}=await sb.auth.getSession();
  if(session){
    sessionStorage.setItem('dchacara_logged_in','true');
    sessionStorage.setItem('dchacara_user_role','Administrador');
  }

  $('#showPass').onclick=()=>{
    passwordInput.type=passwordInput.type==='password'?'text':'password';
    $('#showPass').setAttribute('aria-label', passwordInput.type==='password' ? 'Mostrar senha' : 'Ocultar senha');
  };

  form.onsubmit=async e=>{
    e.preventDefault();
    msg.textContent='Entrando...';
    const login=loginInput.value.trim();
    const password=passwordInput.value;
    if(!login||!password){msg.textContent='Preencha seu login e sua senha.';return;}

    const normalized=login.toLowerCase();
    const email=normalized.includes('@')?normalized:`${normalized}@dchacara.local`;
    const {data,error}=await sb.auth.signInWithPassword({email,password});
    if(error||!data.session){
      msg.textContent='Login ou senha inválidos.';
      passwordInput.value='';
      return;
    }

    const {data:profile}=await sb.from('profiles').select('name,role,active').eq('id',data.user.id).maybeSingle();
    if(profile && profile.active===false){
      await sb.auth.signOut();
      msg.textContent='Este usuário está desativado.';
      return;
    }

    sessionStorage.setItem('dchacara_logged_in','true');
    sessionStorage.setItem('dchacara_user_role',profile?.role||'Administrador');
    sessionStorage.setItem('dchacara_user_name',profile?.name||'Luiz Silva');

    if(rememberInput.checked){
      localStorage.setItem('dchacara_login_supabase_v1',login);
      try{
        if('credentials' in navigator && window.PasswordCredential){
          const cred=new PasswordCredential(form);
          await navigator.credentials.store(cred);
        }
      }catch(_){ }
    }else{
      localStorage.removeItem('dchacara_login_supabase_v1');
      try{
        if('credentials' in navigator && navigator.credentials.preventSilentAccess){
          await navigator.credentials.preventSilentAccess();
        }
      }catch(_){ }
    }

    location.href='dashboard.html';
  };

  $('#forgotBtn').onclick=()=>{msg.textContent='Para redefinir a senha, fale com o administrador do sistema.'};
  $('#teamBtn').onclick=()=>{msg.textContent='Entre em contato com a administração da D Chácara Empório.'};
  $('#panelBtn').onclick=()=>{loginInput.focus();msg.textContent='Informe seu login e senha para acessar o painel.'};
  $('#codeBtn').onclick=()=>{msg.textContent='Acesso por código ainda não está habilitado.'};
})();
