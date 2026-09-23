/**
 * Captura temprana de `beforeinstallprompt` (DA-45). Chromium puede dispararlo antes de que Angular arranque: si
 * nadie lo escucha, el navegador muestra su mini-infobar y el evento se pierde para siempre (no se vuelve a emitir
 * hasta la siguiente visita). `src/main.ts` registra este escucha como primera instrucción del bundle —nada inline,
 * que la CSP `script-src 'self'` lo prohíbe— y `InstalacionPwaService.iniciar()` recoge lo que haya quedado aquí.
 *
 * Módulo sin Angular y sin estado observable: un solo evento (el último, que es el único que el navegador honra).
 */

/** `beforeinstallprompt` de Chromium (no está en lib.dom). */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed'; readonly platform?: string }>;
}

/** Lo que este módulo necesita de la ventana: registrar y soltar el escucha. */
type VentanaCaptura = Pick<Window, 'addEventListener' | 'removeEventListener'>;

let guardado: BeforeInstallPromptEvent | null = null;
let soltar: (() => void) | null = null;

/**
 * Registra el escucha y guarda el evento con `preventDefault()`. Idempotente: llamarlo dos veces no duplica el
 * escucha. Sin ventana (prerenderizado, pruebas de Node) no hace nada.
 */
export function capturarInstalacionTemprana(ventana: VentanaCaptura | null | undefined): void {
  if (!ventana || soltar) return;
  const escucha = (e: Event) => {
    e.preventDefault();
    guardado = e as BeforeInstallPromptEvent;
  };
  ventana.addEventListener('beforeinstallprompt', escucha);
  soltar = () => ventana.removeEventListener('beforeinstallprompt', escucha);
}

/**
 * Entrega el evento capturado antes del bootstrap (o `null`) y suelta el escucha temprano: a partir de aquí el
 * dueño del evento es `InstalacionPwaService`, que ya tiene el suyo registrado.
 */
export function tomarInstalacionTemprana(): BeforeInstallPromptEvent | null {
  const evento = guardado;
  guardado = null;
  soltar?.();
  soltar = null;
  return evento;
}
