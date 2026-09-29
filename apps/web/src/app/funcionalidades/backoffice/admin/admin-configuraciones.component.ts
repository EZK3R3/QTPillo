import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { Json } from '@contratos/generated/database.types';

import type { ErrorEsquema } from '../../../compartido/contratos/validador-esquema';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { AdminConfiguracionService, type ConfiguracionVigente, type VersionConfiguracion } from '../servicios/admin-configuracion.service';
import { abrirAyudaConfiguracion } from './ayuda-configuracion.component';
import {
  CLAVES_CONFIGURACION,
  ESQUEMA_POR_CLAVE,
  ETIQUETA_CLAVE,
  PISO_K_MINIMO,
  avisoPublicacion,
  cargarAyudaConfiguracion,
  diffJson,
  esClaveConfiguracion,
  formatearJson,
  formatearValorDiff,
  kBajoPiso,
  parsearJson,
  validarConfiguracion,
  type AyudaConfiguracion,
  type CambioJson,
  type ClaveConfiguracion,
} from './configuraciones.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

interface Revision {
  readonly valor: Record<string, unknown> | null;
  readonly errores: readonly ErrorEsquema[];
  readonly cambios: readonly CambioJson[];
}

const TEXTO_INICIAL = '{\n  "version": 1\n}';

/** Clave cuyo historial se abre comprimido; las demás claves muestran sus versiones completas. */
const CLAVE_VERSIONES_COMPRIMIDAS: ClaveConfiguracion = 'pipeline';

/** Máximo de versiones de `pipeline` visibles al abrir; el resto, con el control «Mostrar todas». */
const MAX_VERSIONES_PIPELINE = 3;

/**
 * Configuraciones (E5.2): las diez claves con su historial de versiones. El editor se precarga con
 * la vigente; «Revisar cambios» valida contra el JSON Schema de la clave en el navegador y muestra
 * el diff frente a la vigente; publicar es la RPC `publicar_configuracion`, que cierra la vigente y
 * crea la versión siguiente. La base repite la validación con su CHECK.
 */
@Component({
  selector: 'qx-admin-configuraciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent],
  template: `
    <qx-seccion-admin
      ruta="configuraciones"
      titulo="Configuraciones"
      descripcion="Cada clave tiene versiones; publicar una nueva cierra la vigente. El valor se valida contra su contrato antes de enviarlo y la base vuelve a comprobarlo."
      frase="Muestra las versiones de cada clave de configuración y permite publicar la siguiente tras validarla y revisar el diff."
      [cargando]="cargando()"
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
        <div class="campo selector">
          <label for="clave-configuracion">Clave</label>
          <select id="clave-configuracion" data-testid="select-clave-configuracion" [disabled]="ocupado()" (change)="cambiarClave(valor($event))">
            @for (c of claves; track c) {
              <option [value]="c" [selected]="clave() === c">{{ etiqueta[c] }} ({{ c }})</option>
            }
          </select>
        </div>
      </div>

      <h3>Versiones de {{ etiqueta[clave()] }}</h3>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-versiones-configuracion">
          <thead>
            <tr><th scope="col">Versión</th><th scope="col">Estado</th><th scope="col">Vigente desde</th><th scope="col">Vigente hasta</th><th scope="col">Descripción</th></tr>
          </thead>
          <tbody>
            @for (v of versionesVisibles(); track v.id) {
              <tr [class.vigente]="v.vigenteHasta === null">
                <td class="mono">v{{ v.version }}</td>
                <td>{{ v.vigenteHasta === null ? 'vigente' : 'cerrada' }}</td>
                <td>{{ fecha(v.vigenteDesde) }}</td>
                <td>{{ v.vigenteHasta ? fecha(v.vigenteHasta) : '—' }}</td>
                <td>{{ v.descripcion ?? '—' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="nota">Esta clave todavía no tiene versiones.</td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (puedeExpandirVersiones()) {
        <div class="paginacion">
          <button type="button" data-testid="btn-expandir-versiones" (click)="versionesExpandidas.set(!versionesExpandidas())">
            {{ versionesExpandidas() ? 'Mostrar menos' : 'Mostrar todas (' + versiones().length + ')' }}
          </button>
        </div>
      }

      <form class="formulario" data-testid="form-configuracion" (submit)="publicar($event)">
        <div class="cabecera-ayuda">
          <h3>Nueva versión: v{{ versionSiguiente() }}</h3>
          <button
            type="button"
            class="btn-ayuda"
            data-testid="btn-ayuda-restricciones"
            aria-haspopup="dialog"
            [disabled]="ayudaCargando()"
            [attr.aria-busy]="ayudaCargando() ? 'true' : null"
            (click)="abrirAyuda()"
          >
            ¿Cómo funciona?
          </button>
        </div>
        <p class="nota">{{ avisoClave() }}</p>

        <div class="campo">
          <label for="editor-configuracion">Valor (JSON)</label>
          <textarea id="editor-configuracion" class="codigo" rows="14" spellcheck="false" data-testid="editor-configuracion" [value]="texto()" (input)="editarTexto(valor($event))"></textarea>
          <p class="ayuda">Contrato {{ esquema() }}. Precargado con la versión vigente{{ vigente() ? ' (v' + vigente()!.version + ')' : '' }}.</p>
        </div>
        <div class="campo">
          <label for="descripcion-configuracion">Descripción del cambio (opcional)</label>
          <input id="descripcion-configuracion" type="text" maxlength="500" autocomplete="off" data-testid="input-descripcion-configuracion" [value]="descripcion()" (input)="descripcion.set(valor($event))" />
        </div>
        <div class="botones">
          <qx-boton variante="secundaria" testid="btn-revisar-configuracion" [deshabilitado]="ocupado()" [ocupado]="revisando()" (pulsado)="revisar()">Revisar cambios</qx-boton>
          <qx-boton tipo="submit" testid="btn-publicar-configuracion" [deshabilitado]="!puedePublicar()" [ocupado]="ocupado()" [motivo]="motivoPublicacion()">Publicar v{{ versionSiguiente() }}</qx-boton>
        </div>

        @if (revision(); as r) {
          @if (r.errores.length) {
            <ul class="errores" data-testid="errores-configuracion">
              @for (e of r.errores; track e.ruta + e.mensaje) {
                <li><code>{{ e.ruta }}</code> {{ e.mensaje }}</li>
              }
            </ul>
          } @else {
            @if (kBajo() !== null) {
              <qx-aviso tono="warning" titulo="k_minimo por debajo del piso" testid="aviso-piso-k">
                Publicarás k_minimo = {{ kBajo() }}, pero la base aplica greatest({{ pisoK }}, k_minimo): el mapa seguirá exigiendo {{ pisoK }} reportes por celda.
              </qx-aviso>
            }
            @if (r.cambios.length === 0) {
              <qx-aviso tono="info" titulo="Sin cambios" testid="diff-sin-cambios">El valor es idéntico a la versión vigente: no hay nada que publicar.</qx-aviso>
            } @else {
              <div class="envoltura">
                <table class="tabla" data-testid="diff-configuracion">
                  <caption class="qx-visually-hidden">Diferencias entre la versión vigente y la nueva</caption>
                  <thead>
                    <tr><th scope="col">Ruta</th><th scope="col">Cambio</th><th scope="col">Vigente</th><th scope="col">Nuevo</th></tr>
                  </thead>
                  <tbody>
                    @for (c of r.cambios; track c.ruta) {
                      <tr>
                        <td class="mono">{{ c.ruta }}</td>
                        <td>{{ c.tipo }}</td>
                        <td class="mono">{{ valorDiff(c.antes) }}</td>
                        <td class="mono">{{ valorDiff(c.despues) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          }
        }
      </form>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .selector { max-width: 28rem; }
    .selector select {
      min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); font: inherit; width: 100%;
    }
    .cabecera-ayuda { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    .cabecera-ayuda h3 { margin: 0; }
    .btn-ayuda {
      min-height: var(--qx-tap-min); padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-link); font: inherit; cursor: pointer;
    }
    .btn-ayuda:disabled { opacity: 0.55; cursor: not-allowed; }
  `,
})
export class AdminConfiguracionesComponent {
  private readonly servicio = inject(AdminConfiguracionService);
  private readonly escritura = inject(EscrituraAdminService);
  private readonly dialogo = inject(Dialog);

  protected readonly claves = CLAVES_CONFIGURACION;
  protected readonly etiqueta = ETIQUETA_CLAVE;
  protected readonly pisoK = PISO_K_MINIMO;
  protected readonly fecha = formatearFechaHora;
  protected readonly valorDiff = formatearValorDiff;

  protected readonly clave = signal<ClaveConfiguracion>(CLAVES_CONFIGURACION[0]);
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly revisando = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly versiones = signal<VersionConfiguracion[]>([]);
  protected readonly versionesExpandidas = signal(false);
  /** Ventana visible de versiones: las tres más recientes de `pipeline`, o todas al expandir o en otras claves. */
  protected readonly versionesVisibles = computed(() => {
    const todas = this.versiones();
    return this.clave() === CLAVE_VERSIONES_COMPRIMIDAS && !this.versionesExpandidas() ? todas.slice(0, MAX_VERSIONES_PIPELINE) : todas;
  });
  protected readonly vigente = signal<ConfiguracionVigente | null>(null);
  protected readonly texto = signal(TEXTO_INICIAL);
  protected readonly descripcion = signal('');
  protected readonly revision = signal<Revision | null>(null);
  protected readonly ayudaCargando = signal(false);
  /** Cargador de la ayuda de una clave; campo sustituible en las pruebas para ejercitar el fallo sin tocar los schemas. */
  protected readonly cargadorAyuda: (clave: ClaveConfiguracion) => Promise<AyudaConfiguracion> = cargarAyudaConfiguracion;

  protected readonly esquema = computed(() => ESQUEMA_POR_CLAVE[this.clave()]);
  protected readonly avisoClave = computed(() => avisoPublicacion(this.clave()));
  protected readonly versionSiguiente = computed(() => (this.versiones()[0]?.version ?? 0) + 1);
  /** El control de expansión solo existe para `pipeline` cuando su historial supera el máximo visible. */
  protected readonly puedeExpandirVersiones = computed(() => this.clave() === CLAVE_VERSIONES_COMPRIMIDAS && this.versiones().length > MAX_VERSIONES_PIPELINE);
  protected readonly kBajo = computed(() => {
    const r = this.revision();
    return r && r.errores.length === 0 ? kBajoPiso(this.clave(), r.valor) : null;
  });
  protected readonly puedePublicar = computed(() => {
    const r = this.revision();
    return !this.ocupado() && !this.revisando() && r !== null && r.errores.length === 0 && r.cambios.length > 0;
  });
  /**
   * Razón exacta del bloqueo de Publicar, en orden de precedencia: sin ella el botón deshabilitado
   * parecía «no hacer nada» (causa de UX del CA). `null` cuando Publicar está habilitado.
   */
  protected readonly motivoPublicacion = computed<string | null>(() => {
    if (this.puedePublicar()) return null;
    if (this.ocupado()) return 'La publicación está en curso.';
    if (this.revisando()) return 'La revisión de cambios está en curso.';
    const r = this.revision();
    if (r === null) return 'Primero usa Revisar cambios para validar el contenido y ver el diff antes de publicar.';
    if (r.errores.length > 0) return 'Corrige los errores de validación y vuelve a usar Revisar cambios.';
    if (r.cambios.length === 0) return 'No hay cambios respecto de la versión vigente para publicar.';
    return 'Completa la revisión de cambios antes de publicar.';
  });

  constructor() {
    void this.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected cambiarClave(clave: string): void {
    if (!esClaveConfiguracion(clave) || clave === this.clave()) return;
    this.clave.set(clave);
    this.descripcion.set('');
    this.versionesExpandidas.set(false);
    void this.cargar();
  }

  protected editarTexto(texto: string): void {
    this.texto.set(texto);
    this.revision.set(null);
  }

  /**
   * Abre la ayuda contextual de la clave activa. Captura la clave antes de esperar el schema, de modo
   * que un cambio de selector durante la carga no redirija el diálogo; el payload queda congelado. Un
   * segundo clic mientras carga no abre nada y un fallo avisa sin bloquear la pantalla.
   */
  protected async abrirAyuda(): Promise<void> {
    if (this.ayudaCargando()) return;
    const clave = this.clave();
    this.ayudaCargando.set(true);
    try {
      const ayuda = await this.cargadorAyuda(clave);
      abrirAyudaConfiguracion(this.dialogo, ayuda);
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar la ayuda de esta configuración'));
    } finally {
      this.ayudaCargando.set(false);
    }
  }

  /** Parseo, contrato de la clave y diff frente a la vigente; nada viaja a la base. */
  protected async revisar(): Promise<void> {
    const parseado = parsearJson(this.texto());
    if (!parseado.ok) {
      this.revision.set({ valor: null, errores: [{ ruta: '/', mensaje: parseado.mensaje }], cambios: [] });
      return;
    }
    this.revisando.set(true);
    try {
      const errores = await validarConfiguracion(this.clave(), parseado.valor);
      const cambios = diffJson(this.vigente()?.valor ?? null, parseado.valor);
      this.revision.set({ valor: parseado.valor, errores, cambios });
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar el contrato de la clave'));
    } finally {
      this.revisando.set(false);
    }
  }

  protected async publicar(evento: Event): Promise<void> {
    evento.preventDefault();
    const r = this.revision();
    if (!this.puedePublicar() || !r?.valor) return;
    const clave = this.clave();
    const valor = r.valor as Json;
    const descripcion = this.descripcion().trim() || null;
    const kBajo = this.kBajo();
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Publicar ${ETIQUETA_CLAVE[clave]} v${this.versionSiguiente()}`,
        filas: [
          { etiqueta: 'Clave', valor: clave },
          { etiqueta: 'Versión', valor: `v${this.versionSiguiente()} (cierra ${this.vigente() ? 'v' + this.vigente()!.version : 'ninguna'})` },
          { etiqueta: 'Cambios', valor: `${r.cambios.length}` },
          { etiqueta: 'Descripción', valor: descripcion ?? '—' },
        ],
        aviso: `${avisoPublicacion(clave)}${kBajo !== null ? ` k_minimo = ${kBajo}: la base aplicará ${PISO_K_MINIMO}.` : ''}`,
        textoConfirmar: 'Publicar',
        peligro: true,
      },
      () => this.servicio.publicar(clave, valor, descripcion),
      `${ETIQUETA_CLAVE[clave]} v${this.versionSiguiente()} publicada.`,
      this.aviso,
      this.ocupado,
      'No se publicó la configuración',
    );
    if (resultado.hecho) {
      this.descripcion.set('');
      await this.cargar();
    }
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    this.revision.set(null);
    const clave = this.clave();
    try {
      const [versiones, vigente] = await Promise.all([this.servicio.versiones(clave), this.servicio.vigente(clave)]);
      if (clave !== this.clave()) return;
      this.versiones.set(versiones);
      this.vigente.set(vigente);
      this.texto.set(vigente ? formatearJson(vigente.valor) : TEXTO_INICIAL);
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar la configuración'));
    } finally {
      this.cargando.set(false);
    }
  }
}
