/**
 * Electron-Hülle für eine Web-App.
 *
 * Warum Electron und nicht eine native Nachbildung: Die Apps sind Web-Apps mit
 * eigenem Server. Eine Hülle, die die bestehende URL lädt, ist in Minuten
 * gebaut, bleibt automatisch aktuell (kein zweiter Code-Stand) und verhält sich
 * auf dem Desktop wie ein eigenes Programm — eigenes Fenster, eigenes Symbol in
 * Taskleiste und Startmenü.
 *
 * Sicherheit: `nodeIntegration` aus, `contextIsolation` an. Die Seite bekommt
 * keinen Zugriff auf das Dateisystem des Rechners.
 */
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');

/** Ziel-URL je App — wird beim Bauen ersetzt. */
const ZIEL = 'https://education.nas-timgreen.com';

function fenster() {
  const w = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: '#0e1211',
    title: 'Education',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  w.loadURL(ZIEL);

  /*
   * Externe Links im Systembrowser öffnen, nicht in der App.
   * Ohne das öffnet sich z. B. ein Hilfelink in einem Fenster ohne Adressleiste,
   * aus dem man nicht mehr zurückkommt.
   */
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http') && !url.startsWith(ZIEL.split('/').slice(0, 3).join('/'))) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  /* Titel aus der Seite übernehmen, damit die Taskleiste den Bereich zeigt. */
  w.on('page-title-updated', (e) => e.preventDefault());

  return w;
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  fenster();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) fenster();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
