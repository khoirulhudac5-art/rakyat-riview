// Presentation only. Authentication/session/ownership are always server-side.
export function usernameInputs(root=document){
 for(const id of ['reg-password','reg-password-confirm']){const el=root.querySelector('#'+id);if(el){el.name=id==='reg-password'?'password':'confirm';el.minLength=8;el.maxLength=256;el.autocomplete='new-password';}}
 const loginPassword=root.querySelector('#login-password');if(loginPassword){loginPassword.name='password';loginPassword.autocomplete='current-password';}
 for(const id of ['reg-email','login-email','signin-email']){
  const input=root.querySelector('#'+id);if(!input)continue;
  input.type='text';input.name='username';input.autocomplete='username';input.minLength=4;input.maxLength=32;input.pattern='[A-Za-z0-9_.-]{4,32}';input.placeholder='Masukkan username Anda';input.autocapitalize='none';input.spellcheck=false;
  const label=root.querySelector('label[for="'+id+'"]');if(label)label.textContent='Username';
 }
 for(const id of ['btn-reg-google','btn-login-google','google-signin','google-signup','google-login'])root.querySelector('#'+id)?.remove();
 root.querySelectorAll('.auth-divider').forEach(el=>el.remove());
 for(const id of ['btn-forgot-pw','btn-to-forgot']){
  const old=root.querySelector('#'+id);if(!old)continue;const link=document.createElement('a');link.id=id;link.className=old.className;link.href='https://wa.me/6281249242714?text='+encodeURIComponent('Halo Admin Rakyat Review, saya ingin meminta bantuan reset password akun saya.');link.textContent='Lupa Password? Hubungi Admin';link.target='_blank';link.rel='noopener noreferrer';old.replaceWith(link);
 }
 const choices=[['tab-btn-new','Aktivasi Kartu Baru','Daftar dan aktifkan kartu pertama Anda.','user-round-plus'],['tab-btn-existing','Sudah Punya Akun','Masuk untuk menambahkan kartu ke satu dashboard yang sama.','user-round-check']];
 for(const[id,title,description,icon]of choices){const button=root.querySelector('#'+id);if(!button)continue;button.querySelector('.choice-label').textContent=title;button.querySelector('svg.choice-icon')?.setAttribute('data-lucide',icon);const text=document.createElement('span');text.className='choice-description';text.textContent=description;text.style.cssText='display:block;font-size:12px;line-height:1.5;margin-top:6px;font-weight:400';button.append(text);}
 for(const [panel,buttonId]of [['panel-new-buyer','btn-reg-submit'],['panel-existing-buyer','btn-login-submit']]){
  const container=root.querySelector('#'+panel),button=root.querySelector('#'+buttonId);if(!container||!button||container.querySelector('form'))continue;
  const run=button.onclick,form=document.createElement('form');form.autocomplete='on';form.id='username-'+panel;while(container.firstChild)form.append(container.firstChild);container.append(form);
  button.type='submit';button.onclick=null;form.onsubmit=e=>{e.preventDefault();return run?.(e);};
 }
}
