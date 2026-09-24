import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import type { ErrorEsquema } from '../../../compartido/contratos/validador-esquema';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { abrirConfirmacion, type FilaResumen } from '../../../compartido/ui/dialogo-confirmacion.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { formatearFechaCorta } from '../../../compartido/ui/formato-es-co';
import { MOTIVO_RETIRO_MAXIMO, TAMANO_MAXIMO_CORRIDA, leerArchivoCorrida, resumenCorrida, validarCorrida, validarMotivoRetiro } from './ingreso-corrida.logica';
import { ETIQUETA_ORIGEN, ETIQUETA_PARTICION, traducirErrorMetricas, type OrigenDato, type Particion } from './metricas.logica';
import { ErrorMetricas, MetricasService, type CorridaResumen } from './metricas.service';

interface Resultado {
  readonly tono: 'success' | 'info' | 'danger';
  readonly titulo: string;
  readonly texto: string;
}

const ETIQUETA_VIA: Readonly<Record<string, string>> = { backoffice: 'Administración', worker: 'Worker', simulador: 'Simulador' };

/**
 * Corridas de evaluación (solo administrador; E2, DA-10): carga un archivo `evaluacion_corrida.v1`, lo
 * valida en el navegador (esquema con `@cfworker/json-schema` y coherencia aritmética) y, solo si pasa,
 * hace UNA llamada a `registrar_evaluacion_corrida`, distinguiendo «ya existía» por id igual. Lista las
 * corridas registradas y permite retirarlas con motivo obligatorio. Es el único `input[type=file]` de
 * la aplicación y vive fuera de la captura ciudadana: aquí el archivo es un informe, no una evidencia.
 */
@Component({
  selector: 'qx-ingreso-corrida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, EsqueletoComponent],
  host: { 'data-testid': 'seccion-corridas' },
  template: `
    <section class="corridas" aria-labelledby="titulo-corridas">
      <h2 id="titulo-corridas">Corridas de evaluación</h2>
      <p class="intro">
        Registra una corrida <code>evaluacion_corrida.v1</code> producida por la herramienta de evaluación. El archivo se valida aquí (esquema y
        coherencia aritmética) y la base lo vuelve a comprobar; el registro es idempotente por SHA-256 y una corrida solo se retira con motivo.
      </p>

      <div class="campo">
        <label for="corrida-archivo">Archivo JSON (máximo {{ maximoKib }} KiB)</label>
        <input id="corrida-archivo" type="file" accept="application/json,.json" [disabled]="leyendo() || registrando()" (change)="alElegirArchivo($event)" data-testid="cargar-corrida" />
        @if (nombreArchivo(); as nombre) {
          <p class="nota">Archivo: {{ nombre }}</p>
        }
      </div>

      @if (leyendo()) {
        <p class="nota" role="status">Validando el archivo…</p>
      }

      @if (errores().length) {
        <div class="errores" role="alert" data-testid="errores-corrida">
          <p class="titulo-errores">
            El archivo no se puede registrar ({{ errores().length }} {{ errores().length === 1 ? 'error' : 'errores' }}); no se llamó a la base.
          </p>
          <ul>
            @for (e of errores(); track $index) {
              <li><code>{{ e.ruta }}</code> {{ e.mensaje }}</li>
            }
          </ul>
        </div>
      }

      @if (corrida(); as c) {
        <div class="vista-previa" data-testid="vista-previa-corrida" [attr.data-origen]="c.origen_dato">
          <p class="origen">
            Origen de los datos: <strong>{{ etiquetaOrigen[c.origen_dato] }}</strong>
            @if (c.origen_dato === 'simulado') {
              <span class="badge-simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</span>
            }
          </p>
          <dl class="resumen">
            @for (f of resumen(); track f.etiqueta) {
              <div class="fila">
                <dt>{{ f.etiqueta }}</dt>
                <dd>{{ f.valor }}</dd>
              </div>
            }
          </dl>
          <div class="acciones">
            <qx-boton testid="btn-registrar-corrida" [ocupado]="registrando()" (pulsado)="registrar()">Registrar corrida</qx-boton>
          </div>
        </div>
      }

      @if (resultado(); as r) {
        <qx-aviso [tono]="r.tono" [titulo]="r.titulo" testid="aviso-corrida">{{ r.texto }}</qx-aviso>
      }

      <h3>Corridas registradas</h3>
      @if (errorLista(); as e) {
        <qx-aviso tono="danger" testid="error-corridas">{{ e }}</qx-aviso>
      }
      @if (cargandoLista()) {
        <qx-esqueleto [lineas]="4" alto="28px" />
      } @else if (lista().length) {
        <div class="envoltura">
          <table data-testid="tabla-corridas">
            <caption class="qx-visually-hidden">Corridas de evaluación registradas, de la más reciente a la más antigua</caption>
            <thead>
              <tr>
                <th scope="col">Ejecutada</th>
                <th scope="col">Origen</th>
                <th scope="col">Partición</th>
                <th scope="col">Dataset</th>
                <th scope="col">Herramienta</th>
                <th scope="col">Vía</th>
                <th scope="col">Estado</th>
                <th scope="col">Retiro</th>
                <th scope="col"><span class="qx-visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @for (c of lista(); track c.id) {
                <tr [attr.data-testid]="'fila-corrida-' + c.id" [attr.data-origen]="c.origen_dato" [class.retirada]="c.retirada_en !== null">
                  <td class="nowrap">{{ fecha(c.ejecutada_en) }}</td>
                  <td>
                    {{ etiquetaOrigen[c.origen_dato] }}
                    @if (c.origen_dato === 'simulado') {
                      <span class="badge-simulado" data-testid="aviso-simulado">Simulado</span>
                    }
                  </td>
                  <td>{{ etiquetaParticion(c.particion) }}</td>
                  <td class="mono">{{ c.dataset_version }}</td>
                  <td>{{ c.herramienta }} {{ c.herramienta_version }}</td>
                  <td>{{ via(c.registrada_via) }}</td>
                  <td>{{ c.estado }}{{ c.mvp ? ' · MVP' : '' }}</td>
                  <td>
                    @if (c.retirada_en) {
                      Retirada {{ fecha(c.retirada_en) }}: {{ c.motivo_retiro }}
                    } @else {
                      Vigente
                    }
                  </td>
                  <td>
                    <button
                      type="button"
                      class="secundario"
                      [disabled]="c.retirada_en !== null || retirandoEnCurso()"
                      [attr.aria-pressed]="retirando() === c.id"
                      (click)="prepararRetiro(c.id)"
                      data-testid="retirar-corrida"
                      [attr.data-corrida]="c.id"
                    >
                      Retirar
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="nota" data-testid="corridas-vacias">Todavía no hay corridas de evaluación registradas.</p>
      }

      @if (retirando(); as id) {
        <div class="retiro" data-testid="formulario-retiro">
          <p class="titulo-retiro">Retirar la corrida <code>{{ id }}</code></p>
          <label for="corrida-motivo">Motivo del retiro (obligatorio, hasta {{ motivoMaximo }} caracteres)</label>
          <textarea id="corrida-motivo" rows="2" [attr.maxlength]="motivoMaximo" [value]="motivo()" (input)="motivo.set(valor($event))" data-testid="motivo-retiro"></textarea>
          @if (errorMotivo(); as e) {
            <p class="ayuda" data-testid="error-motivo">{{ e }}</p>
          }
          <div class="acciones">
            <qx-boton variante="fantasma" testid="btn-cancelar-retiro" (pulsado)="cancelarRetiro()">Cancelar</qx-boton>
            <qx-boton variante="peligro" testid="btn-confirmar-retiro" [deshabilitado]="errorMotivo() !== null" [ocupado]="retirandoEnCurso()" [motivo]="motivoBloqueo()" (pulsado)="confirmarRetiro()">
              Retirar corrida
            </qx-boton>
          </div>
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .corridas { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    h3 { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-body); }
    .intro, .nota, .ayuda { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .campo { display: flex; flex-direction: column; gap: 4px; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    input[type='file'] { min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px dashed var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); color: var(--qx-text-body); font-size: var(--qx-size-sm); }
    .errores { padding: var(--qx-space-2) var(--qx-space-3); border-left: 3px solid var(--qx-danger-fill); border-radius: var(--qx-radius); background: var(--qx-danger-bg); color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .titulo-errores { margin: 0 0 var(--qx-space-1); font-weight: var(--qx-weight-bold); }
    .errores ul { margin: 0; padding-left: var(--qx-space-4); color: var(--qx-text-body); }
    code { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .vista-previa { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .origen { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    .badge-simulado { display: inline-block; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .resumen { margin: 0; display: grid; gap: var(--qx-space-1); }
    .fila { display: grid; grid-template-columns: minmax(9rem, 30%) 1fr; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); overflow-wrap: anywhere; }
    .acciones { display: flex; justify-content: flex-end; gap: var(--qx-space-2); flex-wrap: wrap; }
    .envoltura { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); vertical-align: top; }
    th { color: var(--qx-text); }
    tr.retirada td { color: var(--qx-text-muted); }
    .nowrap { white-space: nowrap; }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .secundario { min-height: 36px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-danger); border-radius: var(--qx-radius); background: transparent; color: var(--qx-danger); cursor: pointer; font-weight: var(--qx-weight-bold); font-size: var(--qx-size-sm); }
    .secundario:disabled { opacity: 0.45; cursor: not-allowed; }
    .retiro { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-danger-fill); border-radius: var(--qx-radius); }
    .titulo-retiro { margin: 0; font-weight: var(--qx-weight-bold); }
    textarea { min-height: 44px; padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-size: var(--qx-size-sm); resize: vertical; }
  `,
})
export class IngresoCorridaComponent {
  /** Id de la corrida registrada (nueva o ya existente): el tablero recarga sus cifras. */
  readonly registrada = output<string>();
  /** Id de la corrida retirada: el tablero recarga sus cifras. */
  readonly retirada = output<string>();

  private readonly servicio = inject(MetricasService);
  private readonly dialog = inject(Dialog);

  protected readonly maximoKib = TAMANO_MAXIMO_CORRIDA / 1024;
  protected readonly motivoMaximo = MOTIVO_RETIRO_MAXIMO;
  protected readonly etiquetaOrigen: Readonly<Record<OrigenDato, string>> = ETIQUETA_ORIGEN;
  protected readonly fecha = formatearFechaCorta;

  protected readonly nombreArchivo = signal<string | null>(null);
  protected readonly leyendo = signal(false);
  protected readonly errores = signal<readonly ErrorEsquema[]>([]);
  protected readonly corrida = signal<EvaluacionCorridaV1 | null>(null);
  protected readonly registrando = signal(false);
  protected readonly resultado = signal<Resultado | null>(null);

  protected readonly lista = signal<readonly CorridaResumen[]>([]);
  protected readonly cargandoLista = signal(true);
  protected readonly errorLista = signal<string | null>(null);

  protected readonly retirando = signal<string | null>(null);
  protected readonly motivo = signal('');
  protected readonly retirandoEnCurso = signal(false);

  protected readonly resumen = computed<FilaResumen[]>(() => {
    const c = this.corrida();
    return c ? resumenCorrida(c) : [];
  });
  protected readonly errorMotivo = computed(() => validarMotivoRetiro(this.motivo()));
  /** «Faltan campos obligatorios» solo si el motivo está vacío (uno demasiado largo «sobra», no «falta»). */
  protected readonly motivoBloqueo = computed(() => (!this.motivo().trim() ? MENSAJE_FALTAN_OBLIGATORIOS : null));

  constructor() {
    void this.cargarLista();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLTextAreaElement).value;
  }

  protected etiquetaParticion(particion: string): string {
    return (ETIQUETA_PARTICION as Readonly<Record<string, string>>)[particion as Particion] ?? particion;
  }

  protected via(via: string): string {
    return ETIQUETA_VIA[via] ?? via;
  }

  /** Lee el archivo elegido y lo valida; nunca llama a la base desde aquí. */
  protected async alElegirArchivo(evento: Event): Promise<void> {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    if (!archivo) return;
    this.nombreArchivo.set(archivo.name);
    this.resultado.set(null);
    this.corrida.set(null);
    this.errores.set([]);
    this.leyendo.set(true);
    try {
      const lectura = leerArchivoCorrida(await archivo.text(), archivo.size);
      if (!lectura.ok) {
        this.errores.set([{ ruta: '/', mensaje: `${lectura.error.mensaje} (${lectura.error.codigo})` }]);
        return;
      }
      const validacion = await validarCorrida(lectura.valor);
      this.errores.set(validacion.errores);
      this.corrida.set(validacion.corrida);
    } catch {
      this.errores.set([{ ruta: '/', mensaje: 'No pudimos leer el archivo (MET-ARCHIVO).' }]);
    } finally {
      this.leyendo.set(false);
      // Permite volver a elegir el mismo archivo tras corregirlo.
      entrada.value = '';
    }
  }

  protected async registrar(): Promise<void> {
    const c = this.corrida();
    if (!c || this.registrando()) return;
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: 'Registrar corrida de evaluación',
      filas: this.resumen(),
      aviso:
        c.origen_dato === 'simulado'
          ? 'Corrida simulada: quedará etiquetada como tal y nunca se agregará con las reales. El registro es permanente; solo se retira con motivo.'
          : 'El registro es permanente y auditado; una corrida solo se retira con motivo.',
      textoConfirmar: 'Registrar',
    });
    if (!confirmado) return;

    this.registrando.set(true);
    this.resultado.set(null);
    try {
      const registro = await this.servicio.registrarCorrida(c);
      this.resultado.set(
        registro.yaExistia
          ? { tono: 'info', titulo: 'La corrida ya existía', texto: `Esta misma corrida ya estaba registrada (id ${registro.id}); no se creó otra.` }
          : { tono: 'success', titulo: 'Corrida registrada', texto: `Quedó registrada con el id ${registro.id}. El tablero ya la muestra en su origen y partición.` },
      );
      this.corrida.set(null);
      this.nombreArchivo.set(null);
      this.registrada.emit(registro.id);
      await this.cargarLista();
    } catch (e) {
      const t = e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
      this.resultado.set({ tono: 'danger', titulo: 'No se registró la corrida', texto: `${t.mensaje} (${t.codigo})` });
    } finally {
      this.registrando.set(false);
    }
  }

  protected prepararRetiro(id: string): void {
    this.retirando.set(id);
    this.motivo.set('');
    this.resultado.set(null);
  }

  protected cancelarRetiro(): void {
    this.retirando.set(null);
    this.motivo.set('');
  }

  protected async confirmarRetiro(): Promise<void> {
    const id = this.retirando();
    const motivo = this.motivo().trim();
    if (!id || this.errorMotivo() !== null || this.retirandoEnCurso()) return;
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: 'Retirar corrida de evaluación',
      descripcion: 'La corrida y sus resultados permanecen en la base, pero dejan de contarse en el tablero.',
      filas: [
        { etiqueta: 'Corrida', valor: id },
        { etiqueta: 'Motivo', valor: motivo },
      ],
      aviso: 'El retiro queda auditado y no se puede deshacer.',
      textoConfirmar: 'Retirar',
      peligro: true,
    });
    if (!confirmado) return;

    this.retirandoEnCurso.set(true);
    try {
      await this.servicio.retirarCorrida(id, motivo);
      this.resultado.set({ tono: 'success', titulo: 'Corrida retirada', texto: `La corrida ${id} dejó de contarse en el tablero.` });
      this.cancelarRetiro();
      this.retirada.emit(id);
      await this.cargarLista();
    } catch (e) {
      const t = e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
      this.resultado.set({ tono: 'danger', titulo: 'No se retiró la corrida', texto: `${t.mensaje} (${t.codigo})` });
    } finally {
      this.retirandoEnCurso.set(false);
    }
  }

  private async cargarLista(): Promise<void> {
    this.cargandoLista.set(true);
    this.errorLista.set(null);
    try {
      this.lista.set(await this.servicio.corridas());
    } catch (e) {
      const t = e instanceof ErrorMetricas ? { codigo: e.codigo, mensaje: e.message } : traducirErrorMetricas(e);
      this.lista.set([]);
      this.errorLista.set(`${t.mensaje} (${t.codigo})`);
    } finally {
      this.cargandoLista.set(false);
    }
  }
}
