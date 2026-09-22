import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { EscenarioIntegracionV1 } from '@contratos/generated/ts/escenario_integracion.v1';

import type { RespuestaIntegracion, ToolIntegracion, TransporteIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { validarContraEsquema, type NombreEsquema } from '../../../compartido/contratos/validador-esquema';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { EscrituraAdminService } from '../admin/escritura-admin.service';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import { ClaveApiService } from './clave-api.service';
import {
  cargarEscenarios,
  ejecutarEscenario,
  escenarioVisible,
  resumir,
  type NombreEscenario,
  type ResultadoPaso,
  type ResumenCorrida,
} from './escenarios.logica';
import { ETIQUETA_TRANSPORTE, TRANSPORTES, codigoInt, type ModoDemo } from './integracion.logica';
import { IntegracionService } from './integracion.service';

/** Contratos de salida que un escenario puede exigir; se validan en el navegador antes de dar un paso por bueno. */
const CONTRATOS: readonly NombreEsquema[] = [
  'expediente_integracion.v1',
  'listado_reportes.v1',
  'decision_integracion.v1',
  'verificacion_expediente.v1',
  'estadisticas_integracion.v1',
];

/**
 * Escenarios de un clic: los diez de `packages/contracts/examples/escenarios/`, los MISMOS que ejecuta el
 * simulador `services/sim-externo`. Cada paso muestra lo esperado frente a lo obtenido, el código del catálogo,
 * la acción de auditoría que debe haber quedado y el evento de custodia cuando lo hay.
 *
 * Modo demo (DA-52): sin `integracion_demo` vigente con `activo = true` no se ofrecen; las opciones listadas en
 * `ocultar` desaparecen. Los pasos que escriben solo corren sobre `expediente_demo` y cada uno pide confirmación.
 */
@Component({
  selector: 'qx-integracion-escenarios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent],
  template: `
    <qx-seccion-admin
      ruta="integracion-escenarios"
      titulo="Escenarios de un clic"
      descripcion="Las mismas definiciones que ejecuta el simulador externo, desde el navegador y con la api key en memoria."
      frase="Ejecuta un escenario de integración paso a paso y compara lo esperado con lo obtenido."
      [cargando]="cargando()"
    >
      <div cabecera class="cabecera">
        @if (!demoActivo()) {
          <qx-aviso tono="warning" titulo="Modo demo apagado" testid="aviso-demo-apagado">
            La configuración <code>integracion_demo</code> no está vigente con <code>activo: true</code>, así que los escenarios de un clic no se
            ofrecen. Publícala desde Administración › Configuraciones con el expediente designado para la demostración.
          </qx-aviso>
        }
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="escenarios-aviso">{{ a.texto }}</qx-aviso>
        }
        @if (demoActivo()) {
          <div class="formulario">
            <h3>Cómo se ejecuta</h3>
            <div class="campos">
              <div class="campo">
                <span class="etiqueta" id="etiqueta-transporte-escenarios">Transporte</span>
                <div class="opciones" role="radiogroup" aria-labelledby="etiqueta-transporte-escenarios">
                  @for (t of transportes; track t) {
                    <button
                      type="button"
                      role="radio"
                      [attr.aria-checked]="transporte() === t"
                      [attr.data-testid]="'btn-escenario-transporte-' + t"
                      [disabled]="!disponible(t) || corriendo()"
                      (click)="transporte.set(t)"
                    >
                      {{ etiquetaTransporte(t) }}
                    </button>
                  }
                </div>
              </div>
              <div class="campo">
                <label for="semilla">Semilla</label>
                <input id="semilla" type="number" min="0" data-testid="input-semilla" [value]="semilla() ?? ''" (input)="cambiarSemilla(valor($event))" />
                <p class="ayuda">Vacía = la semilla del escenario. La misma semilla repite los mismos valores generados.</p>
              </div>
              <div class="campo">
                <span class="etiqueta">Expediente designado</span>
                <p class="ayuda mono" data-testid="expediente-demo">{{ demo()?.expedienteDemo ?? 'sin designar' }}</p>
                <p class="ayuda">Es el único sobre el que un escenario decide. El cliente de la demo es {{ demo()?.clienteDemo ?? '—' }}.</p>
              </div>
            </div>
            @if (!claves.hayClave()) {
              <p class="errores" data-testid="escenarios-sin-clave">Introduce la api key en el Playground: los escenarios la usan y nunca se guarda.</p>
            }
          </div>
        }
      </div>

      @if (demoActivo()) {
        <div class="envoltura">
          <table class="tabla" data-testid="tabla-escenarios">
            <thead>
              <tr><th scope="col">Escenario</th><th scope="col">Qué demuestra</th><th scope="col">Transportes</th><th scope="col"></th></tr>
            </thead>
            <tbody>
              @for (e of escenarios(); track e.nombre) {
                <tr [attr.data-testid]="'fila-escenario-' + e.nombre">
                  <td class="mono">{{ e.nombre }}</td>
                  <td>{{ e.descripcion }}</td>
                  <td class="mono">{{ e.transportes.join(', ') }}</td>
                  <td>
                    <button
                      type="button"
                      class="aplicar"
                      [attr.data-testid]="'btn-ejecutar-' + e.nombre"
                      [disabled]="!puedeEjecutar(e)"
                      (click)="ejecutar(e)"
                    >
                      Ejecutar
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (activo(); as nombre) {
        <h3>Corrida de {{ nombre }} por {{ etiquetaTransporte(transporte()) }}</h3>
        @if (resumen(); as r) {
          <p data-testid="resumen-corrida" [attr.data-fallos]="r.fallos">
            {{ r.ok }} de {{ r.total }} pasos correctos · {{ r.fallos }} fallos · {{ r.omitidos }} omitidos · {{ r.duracionMs }} ms
          </p>
        }
        <div class="envoltura">
          <table class="tabla" data-testid="tabla-pasos">
            <thead>
              <tr>
                <th scope="col">Paso</th>
                <th scope="col">Herramienta</th>
                <th scope="col">Esperado</th>
                <th scope="col">Obtenido</th>
                <th scope="col">Auditoría</th>
                <th scope="col">Custodia</th>
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              @for (p of pasos(); track p.paso) {
                <tr [attr.data-testid]="'paso-' + p.paso" [attr.data-estado]="p.estado">
                  <td class="mono">{{ p.paso }}</td>
                  <td class="mono">{{ p.tool }}</td>
                  <td class="mono">{{ p.esperado }}</td>
                  <td class="mono">{{ p.codigo === null ? 'ok · ' + p.duracionMs + ' ms' : codigoPantalla(p.codigo) }}</td>
                  <td class="mono">{{ p.auditoriaAccion }}</td>
                  <td class="mono">{{ p.custodiaEvento ?? '—' }}</td>
                  <td>
                    {{ p.estado }}
                    @if (p.motivo) {
                      <br /><span class="nota">{{ p.motivo }}</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .opciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    .opciones button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm);
    }
    .opciones button[aria-checked='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .opciones button:disabled { opacity: 0.55; cursor: not-allowed; }
    tr[data-estado='fallo'] { background: var(--qx-danger-bg); }
    tr[data-estado='omitido'] td { color: var(--qx-text-muted); }
    [data-testid='resumen-corrida'][data-fallos='0'] { color: var(--qx-success); font-weight: var(--qx-weight-bold); }
  `,
})
export class EscenariosComponent {
  protected readonly claves = inject(ClaveApiService);
  private readonly integracion = inject(IntegracionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly transportes = TRANSPORTES;
  protected readonly transporte = signal<TransporteIntegracion>(this.integracion.cliente.disponible('mcp') ? 'mcp' : 'rest');
  protected readonly semilla = signal<number | null>(null);
  protected readonly escenarios = signal<EscenarioIntegracionV1[]>([]);
  protected readonly demo = signal<ModoDemo | null>(null);
  protected readonly cargando = signal(true);
  protected readonly corriendo = signal(false);
  protected readonly activo = signal<NombreEscenario | null>(null);
  protected readonly pasos = signal<ResultadoPaso[]>([]);
  protected readonly resumen = signal<ResumenCorrida | null>(null);
  protected readonly aviso = signal<{ tono: 'info' | 'success' | 'warning' | 'danger'; titulo: string; texto: string } | null>(null);

  protected readonly demoActivo = computed(() => this.demo()?.activo === true);

  constructor() {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const [escenarios, demo] = await Promise.all([cargarEscenarios(), this.integracion.modoDemo()]);
      this.demo.set(demo);
      this.escenarios.set(escenarios.filter((e) => escenarioVisible(e, demo?.activo ? demo.ocultar : [])));
    } catch {
      this.aviso.set({ tono: 'danger', titulo: 'No pudimos cargar los escenarios', texto: 'Vuelve a entrar en la sección; las definiciones vienen de los contratos.' });
    } finally {
      this.cargando.set(false);
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected etiquetaTransporte(t: TransporteIntegracion): string {
    return ETIQUETA_TRANSPORTE[t];
  }

  protected disponible(t: TransporteIntegracion): boolean {
    return this.integracion.cliente.disponible(t);
  }

  protected codigoPantalla(codigo: string): string {
    return `${codigoInt(codigo)} (${codigo})`;
  }

  protected cambiarSemilla(valor: string): void {
    const numero = Number.parseInt(valor, 10);
    this.semilla.set(Number.isFinite(numero) && numero >= 0 ? numero : null);
  }

  protected puedeEjecutar(escenario: EscenarioIntegracionV1): boolean {
    return (
      !this.corriendo() &&
      this.claves.hayClave() &&
      this.disponible(this.transporte()) &&
      (escenario.transportes as readonly string[]).includes(this.transporte())
    );
  }

  protected async ejecutar(escenario: EscenarioIntegracionV1): Promise<void> {
    this.corriendo.set(true);
    this.activo.set(escenario.nombre);
    this.pasos.set([]);
    this.resumen.set(null);
    const demo = this.demo();
    try {
      const resultados = await ejecutarEscenario(
        escenario,
        {
          transporte: this.transporte(),
          semilla: this.semilla() ?? escenario.semilla_defecto,
          expedienteDemo: demo?.expedienteDemo ?? null,
          apiKey: this.claves.valor(),
          apiKeyRestringida: this.claves.valorRestringida() || null,
        },
        {
          invocar: (peticion) => this.invocar(peticion),
          jwtValidador: () => this.integracion.jwtValidador(),
          confirmar: (paso) =>
            this.escritura.confirmar({
              titulo: `Paso que decide: ${paso.paso}`,
              descripcion: `El escenario ${paso.escenario} va a ejecutar «${paso.tool}» de verdad, con tu sesión como validador humano.`,
              filas: [
                { etiqueta: 'Expediente designado', valor: paso.expediente },
                { etiqueta: 'Transporte', valor: ETIQUETA_TRANSPORTE[this.transporte()] },
              ],
              aviso: 'Queda en la cadena de custodia y en la auditoría; no se deshace.',
              textoConfirmar: 'Ejecutar el paso',
              peligro: paso.tool === 'rechazar',
            }),
          validarContrato: (contrato, datos) => this.validarContrato(contrato, datos),
          alAvanzar: (resultado) => this.pasos.update((p) => [...p, resultado]),
        },
      );
      this.pasos.set(resultados);
      this.resumen.set(resumir(resultados));
    } catch {
      this.aviso.set({ tono: 'danger', titulo: 'La corrida se interrumpió', texto: 'Revisa la api key, el transporte y que el servidor esté en marcha.' });
    } finally {
      this.corriendo.set(false);
    }
  }

  private async invocar(peticion: {
    transporte: TransporteIntegracion;
    tool: ToolIntegracion;
    argumentos: Record<string, unknown>;
    apiKey: string;
    jwtValidador: string | null;
    repetir: number;
  }): Promise<RespuestaIntegracion[]> {
    const una = () =>
      this.integracion.cliente.invocar({
        transporte: peticion.transporte,
        tool: peticion.tool,
        argumentos: peticion.argumentos,
        apiKey: peticion.apiKey,
        jwtValidador: peticion.jwtValidador,
      });
    return Promise.all(Array.from({ length: Math.max(1, peticion.repetir) }, () => una()));
  }

  /** La respuesta del servidor es dato: se valida contra su JSON Schema antes de dar el paso por bueno. */
  private async validarContrato(contrato: string, datos: Record<string, unknown> | null): Promise<boolean> {
    if (!CONTRATOS.includes(contrato as NombreEsquema)) return false;
    const resultado = await validarContraEsquema(contrato as NombreEsquema, datos ?? {});
    return resultado.valido;
  }
}
