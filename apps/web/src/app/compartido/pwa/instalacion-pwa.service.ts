import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { tomarInstalacionTemprana, type BeforeInstallPromptEvent } from './captura-instalacion';
import { ENTORNO_PWA } from './entorno-pwa';
import {
  CLAVE_DESCARTE_INSTALACION,
  decidirAviso,
  descarteVigente,
  esIosSafari,
  estaInstalada,
  valorDescarte,
  type AvisoInstalacion,
  type PlataformaInstalacion,
} from './instalacion.logica';

export type { BeforeInstallPromptEvent };

export type ResultadoInstalacion = 'aceptada' | 'rechazada' | 'sin_evento';

/**
 * Aviso de instalación propio, diferido y silencioso (DA-44). `iniciar()` corre en un
 * `provideAppInitializer`: guarda `beforeinstallprompt` con `preventDefault()` (el navegador no
 * muestra su mini-infobar), recoge el que `src/main.ts` hubiera capturado antes del bootstrap
 * (`captura-instalacion.ts`), escucha `appinstalled` y marca la primera interacción (segunda
 * navegación o primer `pointerdown`). No envía nada a ningún sitio y solo escribe
 * `localStorage['qtpillo.pwa.instalacion'] = { descartado_en }` al pulsar «Ahora no».
 */
@Injectable({ providedIn: 'root' })
export class InstalacionPwaService {
  private readonly entorno = inject(ENTORNO_PWA);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly evento = signal<BeforeInstallPromptEvent | null>(null);
  private readonly _interactuo = signal(false);
  private readonly _descartado = signal(this.leerDescarte());
  private readonly _instalada = signal(estaInstalada(this.entorno.matchMedia, { standalone: this.entorno.standalone }));
  private iniciado = false;

  readonly interactuo = this._interactuo.asReadonly();
  readonly descartado = this._descartado.asReadonly();
  readonly instalada = this._instalada.asReadonly();

  readonly plataforma = computed<PlataformaInstalacion | 'instalada'>(() => {
    if (this._instalada()) return 'instalada';
    if (esIosSafari(this.entorno.userAgent, this.entorno.maxTouchPoints)) return 'ios';
    return this.evento() ? 'chromium' : 'otra';
  });

  /** Hay un `beforeinstallprompt` guardado y todavía sin usar. */
  readonly puedeInstalar = computed(() => this.evento() !== null && !this._instalada());

  /** Qué aviso pintar ahora mismo (S2–S5). */
  readonly aviso = computed<AvisoInstalacion>(() => {
    const plataforma = this.plataforma();
    return decidirAviso({
      plataforma: plataforma === 'instalada' ? 'otra' : plataforma,
      interactuo: this._interactuo(),
      instalada: this._instalada(),
      descartado: this._descartado(),
      eventoCapturado: this.evento() !== null,
    });
  });

  /** Registra los escuchas del navegador y del router y recoge el evento temprano. Idempotente. */
  iniciar(): void {
    const ventana = this.entorno.ventana;
    if (this.iniciado || !ventana) return;
    this.iniciado = true;

    const alPrompt = (e: Event) => this.capturarEvento(e as BeforeInstallPromptEvent);
    const alInstalar = () => {
      this._instalada.set(true);
      this.evento.set(null);
    };
    const alTocar = () => this.marcarInteraccion();
    ventana.addEventListener('beforeinstallprompt', alPrompt);
    ventana.addEventListener('appinstalled', alInstalar);
    ventana.addEventListener('pointerdown', alTocar, { once: true, passive: true });

    let navegaciones = 0;
    const sub = this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      navegaciones += 1;
      if (navegaciones >= 2) this.marcarInteraccion();
    });

    // Ya con el escucha propio puesto (sin hueco entre uno y otro): lo que llegó antes del bootstrap.
    this.capturarEvento(tomarInstalacionTemprana());

    this.destroyRef.onDestroy(() => {
      ventana.removeEventListener('beforeinstallprompt', alPrompt);
      ventana.removeEventListener('appinstalled', alInstalar);
      ventana.removeEventListener('pointerdown', alTocar);
      sub.unsubscribe();
    });
  }

  /** Guarda el evento para usarlo cuando la persona pulse «Instalar»; `null` (nada capturado) no hace nada. */
  capturarEvento(e: BeforeInstallPromptEvent | null): void {
    if (!e) return;
    e.preventDefault();
    if (!this._instalada()) this.evento.set(e);
  }

  marcarInteraccion(): void {
    this._interactuo.set(true);
  }

  /**
   * Abre el diálogo nativo una sola vez. El evento no se puede reutilizar: aceptado o no, se
   * suelta y el aviso se retira (el navegador decide cuándo volver a ofrecerlo).
   */
  async instalar(): Promise<ResultadoInstalacion> {
    const e = this.evento();
    if (!e) return 'sin_evento';
    this.evento.set(null);
    try {
      await e.prompt();
      const { outcome } = await e.userChoice;
      if (outcome === 'accepted') this._instalada.set(true);
      return outcome === 'accepted' ? 'aceptada' : 'rechazada';
    } catch {
      return 'rechazada';
    }
  }

  /** «Ahora no»: oculta el aviso 14 días. Si el almacenamiento falla, se oculta en esta sesión. */
  descartar(): void {
    this._descartado.set(true);
    try {
      this.entorno.almacen?.setItem(CLAVE_DESCARTE_INSTALACION, valorDescarte(this.entorno.ahora()));
    } catch {
      /* sin almacenamiento: el descarte dura lo que la pestaña */
    }
  }

  private leerDescarte(): boolean {
    try {
      return descarteVigente(this.entorno.almacen?.getItem(CLAVE_DESCARTE_INSTALACION), this.entorno.ahora());
    } catch {
      return false;
    }
  }
}
