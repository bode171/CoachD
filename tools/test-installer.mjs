// CI-Test im gebauten Windows-Programm (über die Fehleranalyse-Schnittstelle von WebView2, Port 9333).
// Aufruf: node tools/test-installer.mjs backup|check
const mode = process.argv[2];
process.on('uncaughtException', (err) => {
  console.log(`::error::${mode}: ${String(err?.stack ?? err).replace(/\n/g, ' / ')}`);
  process.exit(1);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
let seen = '';
for (let i = 0; i < 60 && !page; i++) {
  await sleep(1000);
  page = await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).then((l) => { seen = JSON.stringify(l); return l.find((p) => p.type === 'page' && p.url.includes('tauri.localhost')); }).catch((err) => { seen = String(err?.cause ?? err); return null; });
}
if (!page) throw new Error(`CoachD-Fenster nicht gefunden: ${seen.slice(0, 400)}`);
await sleep(3000);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
const evaluate = (expression) => new Promise((resolve, reject) => {
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id !== 1) return;
    if (m.result?.exceptionDetails) reject(new Error(JSON.stringify(m.result.exceptionDetails)));
    else resolve(m.result.result.value);
  };
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
});
const code = {
  // Drill anlegen, automatisch sichern, Datei zurücklesen und entschlüsseln
  backup: `(async () => {
    const store = await import('/js/store.js');
    const { newDrill } = await import('/js/drill/model.js');
    const drill = newDrill(); drill.name = 'CI-Drill';
    await store.systemWrite(() => store.drills.put(drill));
    await (await import('/js/auto-backup.js')).autoBackup();
    const invoke = window.__TAURI__.core.invoke;
    const [name] = await invoke('auto_backup_list');
    const { decodeFile } = await import('/js/exchange.js');
    const payload = await decodeFile(new Uint8Array(await invoke('auto_backup_read', { name })));
    if (payload.drills[0].name !== 'CI-Drill') throw new Error('falscher Inhalt');
    return name + ' in ' + await invoke('auto_backup_folder');
  })()`,
  check: `(async () => {
    const store = await import('/js/store.js');
    const names = (await store.drills.all()).map((d) => d.name);
    if (names.join() !== 'CI-Drill') throw new Error('Drills: ' + names.join());
    return names.join();
  })()`,
}[mode];
console.log(`::notice::${mode}: ${await evaluate(code)}`);
ws.close();
