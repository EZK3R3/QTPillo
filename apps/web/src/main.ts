import { bootstrapApplication } from '@angular/platform-browser';

import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';
import { capturarInstalacionTemprana } from './app/compartido/pwa/captura-instalacion';

// DA-44: lo primero del bundle, antes de arrancar Angular. Chromium puede emitir `beforeinstallprompt` mientras la
// app arranca; sin escucha con `preventDefault()` el navegador muestra su mini-infobar y el evento se pierde.
// `InstalacionPwaService.iniciar()` recoge lo capturado. No puede ir inline en index.html: `script-src 'self'`.
capturarInstalacionTemprana(globalThis.window);

bootstrapApplication(AppComponent, appConfig).catch((err: unknown) => console.error(err));
