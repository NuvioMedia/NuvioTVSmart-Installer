(() => {
  const el = id => document.getElementById('vidaa-' + id);
  const dialog = el('dialog'), select = el('ip'), start = el('start'), status = el('status');
  const lang = document.documentElement.lang.startsWith('it');
  const tr = (en, it) => lang ? it : en;
  let timer, running = false;
  const label = () => start.textContent = running ? tr('Stop test','Ferma test') : tr('Start test','Avvia test');
  el('help').textContent = tr(
    'Browser test only. On a trusted Wi-Fi network, select this device’s address and open the link in the TV browser. Keep this window open. Only test files are shared for 10 minutes.',
    'Solo test del browser. Su una rete Wi-Fi fidata scegli l’indirizzo di questo dispositivo e apri il link nel browser della TV. Tieni aperta questa finestra. Per 10 minuti vengono condivisi solo i file di prova.'
  );
  el('close').textContent = tr('Close','Chiudi');
  async function stop() {
    clearTimeout(timer);
    running = false;
    select.disabled = false;
    status.textContent = '';
    label();
    await window.installer.vidaaLab('');
  }
  el('open').onclick = async () => {
    dialog.showModal();
    start.disabled = true;
    label();
    select.replaceChildren();
    try {
      const {localIps} = await window.installer.getConfig();
      for (const ip of localIps) {
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) select.add(new Option(ip,ip));
      }
      start.disabled = !select.length;
      if (!select.length) status.textContent = tr('Connect to your home Wi-Fi.','Connettiti al Wi-Fi di casa.');
    } catch (e) { status.textContent = e.message; }
  };
  start.onclick = async () => {
    start.disabled = true;
    try {
      if (running) return await stop();
      select.disabled = true;
      const port = await window.installer.vidaaLab(select.value);
      if (!dialog.open) return await stop();
      running = true;
      label();
      status.textContent = 'http://' + select.value + ':' + port + '/';
      timer = setTimeout(stop, 600000);
    } catch (e) { select.disabled = false; status.textContent = e.message; }
    finally { start.disabled = false; }
  };
  el('close').onclick = () => dialog.close();
  dialog.onclose = () => { if (running) stop(); };
})();
