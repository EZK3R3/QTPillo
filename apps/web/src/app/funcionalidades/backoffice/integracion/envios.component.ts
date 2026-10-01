import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { ClaveApiService } from './clave-api.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import {
  RESULTADOS_AVISOS,
  TAMANO_PAGINA_ENVIOS,
  etiquetaDestino,
  etiquetaEstadoNotificado,
  etiquetaResultado,
  type ConteosEnvios,
  type FilaEnvio,
} from './envios.logica';
import { IntegracionService } from './integracion.service';

const CONTEOS_VACIOS: ConteosEnvios = { enviados: 0, noEnviados: 0, pendientes: 0 };

/**
 * Pestaña **Envíos** de la consola de integración: conteos y listado paginado de ocho filas de los avisos salientes de
 * decisiones humanas finales (aprobado/rechazado/duplicado).
 *
 * La lectura va por el espejo REST con la api key en memoria de la pestaña (`ClaveApiService`) y el JWT del validador
 * de la sesión; sin clave no se llama a nadie y se explica cómo cargarla. El detalle muestra `aviso_id`, hash, `kid`/
 * `huella`, intentos y último error; **nunca** una clave privada. Un expediente omitido no aparece como fallo: no
 * generó aviso.
 */
@Component({
  selector: 'qx-envios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent],
  template: `
    <qx-seccion-admin
      ruta="integracion-envios"
      titulo="Envíos"
      [descripcion]="descripcion()"
      frase="Los avisos salientes de las decisiones humanas finales, con su resultado e intentos."
      [cargando]="cargando()"
      [vacio]="!sinClave() && !cargando() && filas().length === 0"
    >
      <div cabecera class="cabecera">
        @if (sinClave()) {
          <qx-aviso tono="info" titulo="Falta la api key" testid="envios-sin-clave">
            Cargá la api key de integración en la pestaña Playground para consultar los envíos.
          </qx-aviso>
        } @else if (error(); as e) {
          <qx-aviso tono="danger" titulo="No pudimos leer los envíos" testid="aviso-envios-error">{{ e }}</qx-aviso>
        }

        @if (!sinClave()) {
          <dl class="conteos" role="status" aria-live="polite">
            <div class="tarjeta" data-testid="envios-conteos-enviados">
              <dt>Enviados</dt>
              <dd>{{ conteos().enviados }}</dd>
            </div>
            <div class="tarjeta" data-testid="envios-conteos-no-enviados">
              <dt>No enviados</dt>
              <dd>{{ conteos().noEnviados }}</dd>
            </div>
            <div class="tarjeta" data-testid="envios-conteos-pendientes">
              <dt>Pendientes</dt>
              <dd>{{ conteos().pendientes }}</dd>
            </div>
          </dl>

          <form class="filtros" data-testid="filtros-envios" (submit)="aplicar($event)">
            <div class="campo">
              <label for="envios-resultado">Resultado</label>
              <select id="envios-resultado" data-testid="select-envios-resultado" (change)="cambiarResultado(valor($event))">
                <option value="" [selected]="resultado() === ''">Todos</option>
                @for (r of resultados; track r) {
                  <option [value]="r" [selected]="resultado() === r">{{ etiquetaResultado(r) }}</option>
                }
              </select>
            </div>
            <div class="campo boton">
              <qx-boton tipo="submit" variante="secundaria" testid="btn-filtrar-envios" [ocupado]="cargando()">Filtrar</qx-boton>
            </div>
          </form>
        }
      </div>

      @if (!sinClave()) {
        <div class="envoltura">
          <table class="tabla" data-testid="tabla-envios">
            <thead>
              <tr>
                <th scope="col">Expediente</th>
                <th scope="col">Decisión</th>
                <th scope="col">Destino</th>
                <th scope="col">Resultado</th>
                <th scope="col">Intentos</th>
                <th scope="col"><span class="visualmente-oculto">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              @for (f of filas(); track f.avisoId) {
                <tr [attr.data-testid]="'fila-envio-' + f.avisoId" [attr.data-resultado]="f.resultado">
                  <td class="mono">{{ f.numeroExpediente }}</td>
                  <td>{{ etiquetaEstado(f.estadoNotificado) }}</td>
                  <td>{{ etiquetaDestino(f.destino) }}</td>
                  <td>{{ etiquetaResultado(f.resultado) }}</td>
                  <td class="mono">{{ f.intentos }} / 3</td>
                  <td>
                    <button
                      type="button"
                      [attr.data-testid]="'btn-envio-detalle-' + f.avisoId"
                      [attr.aria-expanded]="expandida() === f.avisoId"
                      (click)="alternar(f.avisoId)"
                    >
                      {{ expandida() === f.avisoId ? 'Ocultar' : 'Ver' }}
                    </button>
                  </td>
                </tr>
                @if (expandida() === f.avisoId) {
                  <tr class="detalle" [attr.data-testid]="'detalle-envio-' + f.avisoId">
                    <td colspan="6">
                      <dl class="datos">
                        <div><dt>aviso_id</dt><dd class="mono">{{ f.avisoId }}</dd></div>
                        <div><dt>hash del cuerpo</dt><dd class="mono">{{ f.hashCuerpo || '—' }}</dd></div>
                        <div><dt>kid</dt><dd class="mono">{{ f.kid ?? '—' }}</dd></div>
                        <div><dt>huella</dt><dd class="mono">{{ f.huella ?? '—' }}</dd></div>
                        <div><dt>acciones</dt><dd class="mono">{{ f.accion || '—' }}</dd></div>
                        <div><dt>último error</dt><dd>{{ f.ultimoError ?? '—' }}</dd></div>
                        <div><dt>actualizado</dt><dd>{{ fecha(f.actualizadoEn) }}</dd></div>
                        @if (f.proximoIntentoEn) {
                          <div><dt>próximo intento</dt><dd>{{ fecha(f.proximoIntentoEn) }}</dd></div>
                        }
                      </dl>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
        <div class="paginacion">
          <qx-boton variante="secundaria" testid="btn-envios-anterior" [deshabilitado]="pagina() === 0 || cargando()" (pulsado)="mover(-1)">Anterior</qx-boton>
          <span class="nota" data-testid="envios-pagina">Página {{ pagina() + 1 }} · {{ tamano }} por página</span>
          <qx-boton variante="secundaria" testid="btn-envios-siguiente" [deshabilitado]="siguienteCursor() === null || cargando()" (pulsado)="mover(1)">Siguiente</qx-boton>
        </div>
      }
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .conteos { display: grid; gap: var(--qx-space-3); grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); margin: 0; }
    .tarjeta { padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .tarjeta dt { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .tarjeta dd { margin: 0; font-size: var(--qx-size-h3); font-weight: var(--qx-weight-bold); }
    .filtros { display: flex; gap: var(--qx-space-3); align-items: end; flex-wrap: wrap; }
    .campo { display: grid; gap: var(--qx-space-1); }
    select {
      min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); font: inherit;
    }
    .datos { display: grid; gap: var(--qx-space-2) var(--qx-space-4); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); margin: 0; }
    .datos div { min-width: 0; }
    .datos dt { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .datos dd { margin: 0; overflow-wrap: anywhere; }
    .detalle td { background: var(--qx-bg-subtle); }
    table button:focus-visible, select:focus-visible { outline: 2px solid var(--qx-text-link); outline-offset: 1px; }
    .visualmente-oculto {
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
    }
  `,
})
export class EnviosComponent {
  private readonly integracion = inject(IntegracionService);
  private readonly claves = inject(ClaveApiService);

  protected readonly resultados = RESULTADOS_AVISOS;
  protected readonly tamano = TAMANO_PAGINA_ENVIOS;
  protected readonly etiquetaResultado = etiquetaResultado;
  protected readonly etiquetaDestino = etiquetaDestino;
  protected readonly etiquetaEstado = etiquetaEstadoNotificado;

  protected readonly conteos = signal<ConteosEnvios>(CONTEOS_VACIOS);
  protected readonly filas = signal<FilaEnvio[]>([]);
  protected readonly cargando = signal(true);
  protected readonly error = signal('');
  protected readonly sinClave = signal(false);
  protected readonly resultado = signal('');
  protected readonly pagina = signal(0);
  protected readonly siguienteCursor = signal<string | null>(null);
  protected readonly expandida = signal<string | null>(null);

  /** Cursores por página: `cursores()[n]` es el cursor con el que se pidió la página `n` (null en la primera). */
  private readonly cursores = signal<(string | null)[]>([null]);

  protected readonly descripcion = computed(
    () => 'Avisos salientes de decisiones humanas finales (aprobado, rechazado o duplicado) y su entrega al destino configurado.',
  );

  constructor() {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    const apiKey = this.claves.valor();
    if (!apiKey) {
      this.sinClave.set(true);
      this.cargando.set(false);
      this.filas.set([]);
      this.conteos.set(CONTEOS_VACIOS);
      return;
    }
    this.sinClave.set(false);
    this.cargando.set(true);
    try {
      const jwt = await this.integracion.jwtValidador();
      const cursor = this.cursores()[this.pagina()] ?? null;
      const [conteos, pagina] = await Promise.all([
        this.integracion.conteosAvisos(apiKey, jwt),
        this.integracion.listarAvisos(apiKey, jwt, { resultado: this.resultado(), cursor }),
      ]);
      this.conteos.set(conteos);
      this.filas.set(pagina.filas);
      this.siguienteCursor.set(pagina.siguienteCursor);
      this.error.set('');
    } catch (e) {
      this.filas.set([]);
      this.conteos.set(CONTEOS_VACIOS);
      this.siguienteCursor.set(null);
      this.error.set(e instanceof Error ? e.message : 'error_envios');
    } finally {
      this.cargando.set(false);
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  protected cambiarResultado(valor: string): void {
    this.resultado.set(valor);
  }

  protected aplicar(evento: Event): void {
    evento.preventDefault();
    this.expandida.set(null);
    this.pagina.set(0);
    this.cursores.set([null]);
    void this.cargar();
  }

  protected mover(delta: number): void {
    if (delta > 0) {
      const siguiente = this.siguienteCursor();
      if (siguiente === null) return;
      const pagina = this.pagina();
      this.cursores.update((cursores) => {
        const copia = cursores.slice(0, pagina + 1);
        copia[pagina + 1] = siguiente;
        return copia;
      });
      this.pagina.set(pagina + 1);
    } else {
      if (this.pagina() === 0) return;
      this.pagina.update((p) => p - 1);
    }
    this.expandida.set(null);
    void this.cargar();
  }

  protected alternar(avisoId: string): void {
    this.expandida.update((actual) => (actual === avisoId ? null : avisoId));
  }

  protected fecha(iso: string | null): string {
    return iso ? formatearFechaHora(iso) : '—';
  }
}