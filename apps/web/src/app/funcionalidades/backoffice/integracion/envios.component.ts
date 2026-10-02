import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { ClaveApiService } from './clave-api.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import {
  AYUDA_NO_ENVIADO,
  RESULTADOS_AVISOS,
  TAMANO_PAGINA_ENVIOS,
  causaVisibleDesde,
  etiquetaCausa,
  etiquetaDestino,
  etiquetaEstadoNotificado,
  etiquetaResultado,
  puedeReintentar,
  rangoUltimosDias,
  type ConteosEnvios,
  type EstadisticasEnvios,
  type FilaEnvio,
  type HistorialItem,
  type ResultadoEnvio,
} from './envios.logica';
import { codigoAcotado } from '../../../compartido/clientes/integracion-cliente';
import { mensajeCodigo } from './integracion.logica';
import { IntegracionService } from './integracion.service';

const CONTEOS_VACIOS: ConteosEnvios = { enviados: 0, noEnviados: 0, pendientes: 0 };
const ESTADISTICAS_VACIAS: EstadisticasEnvios = { pendientes: 0, enviados: 0, fallidos: 0, porDestino: [], porCausa: [] };

/**
 * Pestaña **Envíos** de la consola de integración: conteos, listado paginado de ocho filas, acciones manuales
 * (envío individual, masivo confirmado y reintento recuperable), historial por aviso y estadísticas del período.
 *
 * La lectura y las acciones van por el espejo REST con la api key en memoria (`ClaveApiService`) y el JWT del
 * validador de la sesión; sin clave no se llama a nadie. Un aviso «No enviado» falló sus tres intentos automáticos
 * y es recuperable por acción humana explícita; un aviso ya enviado no se ofrece para reenvío ordinario. El detalle
 * muestra `aviso_id`, hash, `kid`/`huella`, intentos, último error y causa visible; **nunca** una clave privada.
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
          <qx-aviso tono="danger" titulo="No pudimos leer los envíos" testid="aviso-envios-error">{{ textoError(e) }}</qx-aviso>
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
        @if (mensaje(); as m) {
          <p class="operacion" role="status" data-testid="resultado-operacion">{{ m }}</p>
        }

        <section class="acciones" aria-label="Acciones manuales">
          <qx-boton variante="secundaria" testid="btn-enviar-seleccion" [deshabilitado]="!puedeEnviarSeleccion() || operando()"
            (pulsado)="enviarSeleccion()">Enviar seleccionado</qx-boton>
          <qx-boton variante="secundaria" testid="btn-enviar-masivo" [deshabilitado]="seleccionados().size === 0 || operando()"
            (pulsado)="abrirMasivo()">Enviar seleccionados en lote</qx-boton>
          <span class="nota" data-testid="seleccion-envios">{{ seleccionados().size }} seleccionado(s)</span>
        </section>

        @if (dialogoMasivo()) {
          <div class="dialogo" role="dialog" aria-modal="true" aria-labelledby="titulo-masivo" data-testid="dialogo-confirmar-masivo">
            <h3 id="titulo-masivo">Confirmar envío masivo</h3>
            <p>Se enviarán {{ seleccionados().size }} aviso(s) pendiente(s). Esta acción queda auditada.</p>
            <div class="dialogo-acciones">
              <qx-boton variante="secundaria" testid="btn-cancelar-masivo" (pulsado)="cancelarMasivo()">Cancelar</qx-boton>
              <qx-boton testid="btn-confirmar-masivo" [ocupado]="operando()" (pulsado)="confirmarMasivo()">Confirmar envío</qx-boton>
            </div>
          </div>
        }

        @if (resultadosMasivo().length > 0) {
          <div class="resultados" data-testid="resultado-masivo-por-aviso">
            <h3>Resultado del lote {{ loteId() }}</h3>
            <ul>
              @for (r of resultadosMasivo(); track r.avisoId) {
                <li [attr.data-testid]="'resultado-aviso-' + r.avisoId">
                  <span class="mono">{{ r.avisoId }}</span> ·
                  {{ r.ok ? 'Enviado' : 'Falló' }}
                  @if (!r.ok) {
                    · {{ etiquetaCausa(r.causaVisible) }}
                  }
                </li>
              }
            </ul>
          </div>
        }

        <div class="envoltura">
          <table class="tabla" data-testid="tabla-envios">
            <thead>
              <tr>
                <th scope="col"><span class="visualmente-oculto">Selección</span></th>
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
                  <td>
                    @if (f.resultado === 'pendiente') {
                      <input
                        type="checkbox"
                        [attr.data-testid]="'check-envio-' + f.avisoId"
                        [checked]="estaSeleccionado(f.avisoId)"
                        (change)="alternarSeleccion(f.avisoId)"
                        [attr.aria-label]="'Seleccionar aviso ' + f.numeroExpediente"
                      />
                    }
                  </td>
                  <td class="mono">{{ f.numeroExpediente }}</td>
                  <td>{{ etiquetaEstado(f.estadoNotificado) }}</td>
                  <td>{{ etiquetaDestino(f.destino) }}</td>
                  <td>{{ etiquetaResultado(f.resultado) }}</td>
                  <td class="mono">{{ f.intentos }} / 3</td>
                  <td class="celda-acciones">
                    @if (puedeReintentarFila(f)) {
                      <button
                        type="button"
                        [attr.data-testid]="'btn-reintentar-' + f.avisoId"
                        [disabled]="operando()"
                        (click)="reintentar(f.avisoId)"
                      >
                        Reintentar
                      </button>
                    }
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
                    <td colspan="7">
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
                      @if (f.resultado === 'no_enviado') {
                        <p class="causa" [attr.data-testid]="'causa-fallo-' + f.avisoId">
                          Causa: {{ etiquetaCausa(causaDe(f)) }} · {{ ayudaNoEnviado }}
                        </p>
                      }
                      <section class="historial" [attr.data-testid]="'historial-manual-' + f.avisoId">
                        <h4>Historial</h4>
                        @if (historialDe(f.avisoId); as hist) {
                          <ul>
                            @for (h of hist; track $index) {
                              <li>
                                <span class="etiqueta-origen">{{ h.origen }}</span>
                                {{ fecha(h.iniciadoEn) }} · {{ h.ok ? 'OK' : 'Falló' }}
                                @if (!h.ok) { · {{ etiquetaCausa(h.causaVisible) }} }
                                @if (h.origen === 'manual') {
                                  · actor {{ h.actorSub ?? '—' }} ({{ h.actorRol ?? '—' }})
                                }
                              </li>
                            }
                          </ul>
                        } @else {
                          <p class="nota">{{ cargandoHistorial() === f.avisoId ? 'Cargando historial…' : 'Sin historial cargado.' }}</p>
                        }
                      </section>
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

        <section class="estadisticas" data-testid="estadisticas-envios" aria-label="Estadísticas del período">
          <h3>Estadísticas del período</h3>
          <form class="filtros" (submit)="aplicarPeriodo($event)">
            <div class="campo">
              <label for="periodo-desde">Desde</label>
              <input id="periodo-desde" type="text" data-testid="filtro-periodo-desde" [value]="periodoDesde()" (input)="periodoDesde.set(valor($event))" />
            </div>
            <div class="campo">
              <label for="periodo-hasta">Hasta</label>
              <input id="periodo-hasta" type="text" data-testid="filtro-periodo-hasta" [value]="periodoHasta()" (input)="periodoHasta.set(valor($event))" />
            </div>
            <div class="campo boton">
              <qx-boton tipo="submit" variante="secundaria" testid="btn-aplicar-periodo" [ocupado]="cargandoEstadisticas()">Aplicar</qx-boton>
            </div>
          </form>
          <dl class="conteos">
            <div class="tarjeta" data-testid="estadisticas-pendientes"><dt>Pendientes</dt><dd>{{ estadisticas().pendientes }}</dd></div>
            <div class="tarjeta" data-testid="estadisticas-enviados"><dt>Enviados</dt><dd>{{ estadisticas().enviados }}</dd></div>
            <div class="tarjeta" data-testid="estadisticas-fallidos"><dt>Fallidos</dt><dd>{{ estadisticas().fallidos }}</dd></div>
          </dl>
          <div class="desgloses">
            <div>
              <h4>Envíos por destino</h4>
              <ul data-testid="desglose-destino">
                @for (d of estadisticas().porDestino; track d.etiqueta) {
                  <li>{{ etiquetaDestino(d.etiqueta) }}: {{ d.count }}</li>
                } @empty {
                  <li class="nota">Sin datos</li>
                }
              </ul>
            </div>
            <div>
              <h4>Fallos por causa</h4>
              <ul data-testid="desglose-causa">
                @for (c of estadisticas().porCausa; track c.etiqueta) {
                  <li>{{ etiquetaCausa(c.etiqueta) }}: {{ c.count }}</li>
                } @empty {
                  <li class="nota">Sin datos</li>
                }
              </ul>
            </div>
          </div>
        </section>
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
    select, input[type='text'] {
      min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); font: inherit;
    }
    .datos { display: grid; gap: var(--qx-space-2) var(--qx-space-4); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); margin: 0; }
    .datos div { min-width: 0; }
    .datos dt { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .datos dd { margin: 0; overflow-wrap: anywhere; }
    .detalle td { background: var(--qx-bg-subtle); }
    .acciones { display: flex; gap: var(--qx-space-3); align-items: center; flex-wrap: wrap; }
    .dialogo { border: 1px solid var(--qx-border); border-radius: var(--qx-radius); padding: var(--qx-space-4); background: var(--qx-bg); display: grid; gap: var(--qx-space-2); }
    .dialogo-acciones { display: flex; gap: var(--qx-space-3); }
    .resultados ul, .historial ul, .desgloses ul { list-style: none; padding: 0; margin: var(--qx-space-2) 0; display: grid; gap: var(--qx-space-1); }
    .estadisticas { display: grid; gap: var(--qx-space-3); margin-top: var(--qx-space-4); }
    .desgloses { display: grid; gap: var(--qx-space-4); grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); }
    .operacion { color: var(--qx-text-body); }
    .causa { overflow-wrap: anywhere; }
    .etiqueta-origen { text-transform: uppercase; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .celda-acciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    table button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--qx-text-link); outline-offset: 1px; }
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
  protected readonly etiquetaCausa = etiquetaCausa;
  protected readonly ayudaNoEnviado = AYUDA_NO_ENVIADO;

  protected readonly conteos = signal<ConteosEnvios>(CONTEOS_VACIOS);
  protected readonly filas = signal<FilaEnvio[]>([]);
  protected readonly cargando = signal(true);
  protected readonly error = signal('');
  protected readonly sinClave = signal(false);
  protected readonly resultado = signal('');
  protected readonly pagina = signal(0);
  protected readonly siguienteCursor = signal<string | null>(null);
  protected readonly expandida = signal<string | null>(null);

  protected readonly seleccionados = signal<ReadonlySet<string>>(new Set());
  protected readonly dialogoMasivo = signal(false);
  protected readonly resultadosMasivo = signal<ResultadoEnvio[]>([]);
  protected readonly loteId = signal<string | null>(null);
  protected readonly operando = signal(false);
  protected readonly mensaje = signal('');

  protected readonly historial = signal<ReadonlyMap<string, HistorialItem[]>>(new Map());
  protected readonly cargandoHistorial = signal<string | null>(null);

  protected readonly estadisticas = signal<EstadisticasEnvios>(ESTADISTICAS_VACIAS);
  protected readonly cargandoEstadisticas = signal(false);
  protected readonly periodoDesde = signal(rangoUltimosDias().desde);
  protected readonly periodoHasta = signal(rangoUltimosDias().hasta);

  protected readonly puedeEnviarSeleccion = computed(() => this.seleccionados().size === 1);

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
    await this.cargarEstadisticas();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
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
    const abriendo = this.expandida() !== avisoId;
    this.expandida.update((actual) => (actual === avisoId ? null : avisoId));
    if (abriendo && !this.historial().has(avisoId)) {
      void this.cargarHistorial(avisoId);
    }
  }

  protected fecha(iso: string | null): string {
    return iso ? formatearFechaHora(iso) : '—';
  }

  // --- vía manual ------------------------------------------------------------------------------------------------

  protected estaSeleccionado(avisoId: string): boolean {
    return this.seleccionados().has(avisoId);
  }

  protected alternarSeleccion(avisoId: string): void {
    this.seleccionados.update((actual) => {
      const copia = new Set(actual);
      if (copia.has(avisoId)) copia.delete(avisoId);
      else copia.add(avisoId);
      return copia;
    });
  }

  protected puedeReintentarFila(fila: FilaEnvio): boolean {
    return puedeReintentar(fila);
  }

  protected causaDe(fila: FilaEnvio): string {
    return causaVisibleDesde(fila.ultimoError);
  }

  protected historialDe(avisoId: string): HistorialItem[] | null {
    return this.historial().get(avisoId) ?? null;
  }

  protected async enviarSeleccion(): Promise<void> {
    const [avisoId] = [...this.seleccionados()];
    if (!avisoId) return;
    await this.ejecutar(async (apiKey, jwt) => {
      const r = await this.integracion.enviarAviso(apiKey, jwt, avisoId);
      this.mensaje.set(r.ok ? 'Aviso enviado.' : `No se pudo enviar: ${etiquetaCausa(r.causaVisible)}`);
    });
  }

  protected async reintentar(avisoId: string): Promise<void> {
    await this.ejecutar(async (apiKey, jwt) => {
      const r = await this.integracion.reintentarAviso(apiKey, jwt, avisoId);
      this.mensaje.set(r.ok ? 'Reintento enviado.' : `Reintento falló: ${etiquetaCausa(r.causaVisible)}`);
      this.historial.update((mapa) => {
        const copia = new Map(mapa);
        copia.delete(avisoId);
        return copia;
      });
    });
  }

  protected abrirMasivo(): void {
    if (this.seleccionados().size === 0) return;
    this.dialogoMasivo.set(true);
  }

  protected cancelarMasivo(): void {
    this.dialogoMasivo.set(false);
  }

  protected async confirmarMasivo(): Promise<void> {
    const ids = [...this.seleccionados()];
    this.dialogoMasivo.set(false);
    if (ids.length === 0) return;
    await this.ejecutar(async (apiKey, jwt) => {
      const lote = await this.integracion.enviarMasivo(apiKey, jwt, ids);
      this.loteId.set(lote.loteId);
      this.resultadosMasivo.set(lote.resultados);
      const fallos = lote.resultados.filter((r) => !r.ok).length;
      this.mensaje.set(`Lote procesado: ${lote.resultados.length - fallos} enviado(s), ${fallos} con fallo.`);
    });
  }

  /** Texto en es-CO del código que devolvió la API (o del transporte), con el código entre paréntesis para soporte. */
  protected textoError(codigo: string): string {
    return `${mensajeCodigo(codigo)} (${codigoAcotado(codigo, 'error')})`;
  }

  private async ejecutar(accion: (apiKey: string, jwt: string | null) => Promise<void>): Promise<void> {
    const apiKey = this.claves.valor();
    if (!apiKey) return;
    this.operando.set(true);
    try {
      const jwt = await this.integracion.jwtValidador();
      await accion(apiKey, jwt);
      this.seleccionados.set(new Set());
      await this.cargar();
    } catch (e) {
      this.mensaje.set(this.textoError(e instanceof Error ? e.message : 'error_operacion'));
    } finally {
      this.operando.set(false);
    }
  }

  private async cargarHistorial(avisoId: string): Promise<void> {
    const apiKey = this.claves.valor();
    if (!apiKey) return;
    this.cargandoHistorial.set(avisoId);
    try {
      const jwt = await this.integracion.jwtValidador();
      const items = await this.integracion.historialAviso(apiKey, jwt, avisoId);
      this.historial.update((mapa) => new Map(mapa).set(avisoId, items));
    } catch {
      this.historial.update((mapa) => new Map(mapa).set(avisoId, []));
    } finally {
      this.cargandoHistorial.set(null);
    }
  }

  protected aplicarPeriodo(evento: Event): void {
    evento.preventDefault();
    void this.cargarEstadisticas();
  }

  private async cargarEstadisticas(): Promise<void> {
    const apiKey = this.claves.valor();
    if (!apiKey) return;
    this.cargandoEstadisticas.set(true);
    try {
      const jwt = await this.integracion.jwtValidador();
      this.estadisticas.set(await this.integracion.estadisticasAvisos(apiKey, jwt, this.periodoDesde(), this.periodoHasta()));
    } catch {
      this.estadisticas.set(ESTADISTICAS_VACIAS);
    } finally {
      this.cargandoEstadisticas.set(false);
    }
  }
}
