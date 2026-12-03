// Independent of wizard state: create the player only after explicit interaction.
const trigger = document.getElementById('activation-tutorial-open');
const dialog = document.getElementById('activation-tutorial-dialog');
const player = document.getElementById('activation-tutorial-player');

trigger.addEventListener('click', () => {
  if (dialog.open) return;
  dialog.showModal();
  const iframe = document.createElement('iframe');
  iframe.title = 'Video tutorial aktivasi kartu Rakyat Review';
  iframe.src = 'https://www.youtube-nocookie.com/embed/aDjxb5747NE';
  iframe.allow = 'encrypted-media; picture-in-picture; fullscreen';
  iframe.allowFullscreen = true;
  // YouTube requires an HTTP referrer to identify the embedding site.
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  player.replaceChildren(iframe);
});

document.getElementById('activation-tutorial-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  const bounds = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
});
// Also covers the native Escape key; removal stops playback and pending loads.
dialog.addEventListener('close', () => {
  player.replaceChildren();
  trigger.focus({preventScroll: true});
});
