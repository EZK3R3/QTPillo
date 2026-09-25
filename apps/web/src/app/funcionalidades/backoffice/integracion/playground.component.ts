import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import type { RespuestaIntegracion, ToolIntegracion, TransporteIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { validarContraEsquema, type NombreEsquema } from '../../../compartido/contratos/validador-esquema';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { EscrituraAdminService } from '../admin/escritura-admin.service';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import { ClaveApiService } from './clave-api.service';
import {
  ETIQUETA_TRANSPORTE,
  TOOLS_INTEGRACION,
  TRANSPORTES,
  argumentosDesdeFormulario,
  camposDeTool,
  codigoInt,
  descripcionTool,
  escribe,
  estaOculta,
  mensajeCodigo,
  toolPermitida,
  validarArgumentos,
  type CampoTool,
  type EsquemaArgumento,
  type ModoDemo,
} from './integracion.logica';
import { IntegracionService } from './integracion.service';
import { LineaTiempoLlamadaComponent, type DatosLineaTiempo } from './linea-tiempo-llamada.component';

/** Esquema de los argumentos, tal como lo declara `escenario_integracion.v1` (fuente única del contrato). */
async function propiedadesArgumentos(): Promise<Readonly<Record<string, EsquemaArgumento>>> {
  const modulo = await import('@contratos/schemas/escenario_integracion.v1.json');
  const esquema = (modulo as { default: { $defs: { argumentos: { properties: Record<string, EsquemaArgumento> } } } }).default;
  return esquema.$defs.argumentos.properties;
}

/** Espera antes de buscar la fila de auditoría: la escribe el servidor al cerrar la llamada. */
const ESPERA_AUDITORIA_MS = 600;

/**
 * Playground de las seis herramientas: se elige transporte (MCP o espejo REST), herramienta y argumentos, y la
 * consola llama exactamente como lo haría un sistema externo. Debajo, la línea de tiempo muestra petición →
 * respuesta → fila de `auditoria_log` → evento de custodia.
 *
 * La api key vive SOLO en `ClaveApiService` (un `signal` de la pestaña): nunca en `localStorage`, ni en la URL,
 * ni en un log; en pantalla se ve enmascarada y desaparece al salir de la consola. `aprobar` y `rechazar` exigen
 * confirmación modal con resumen (`EscrituraAdminService`) y viajan con el JWT de la sesión: un agente no decide.
 * La respuesta del servidor es DATO: antes de pintarla se valida contra su contrato.
 */
@Component({
  selector: 'qx-integracion-playground',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent, LineaTiempoLlamadaComponent],
  template: `
    <qx-seccion-admin
      ruta="integracion-playground"
      titulo="Playground de herramientas"
      descripcion="Llama a las seis herramientas con una api key de integración, por MCP o por el espejo REST, y mira la trazabilidad que deja cada llamada."
      frase="Permite invocar las herramientas del contrato y ver su respuesta y su rastro."
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="playground-aviso">{{ a.texto }}</qx-aviso>
        }
        @if (playgroundOculto()) {
          <qx-aviso tono="info" titulo="Playground libre desactivado" testid="aviso-playground-oculto">
            El modo demo de este despliegue esconde el playground libre. Usa los escenarios de un clic.
          </qx-aviso>
        }
        <form class="formulario" data-testid="form-api-key" (submit)="guardarClave($event)">
          <h3>Credencial del sistema externo</h3>
          <p class="ayuda">
            La api key solo vive en esta pestaña mientras la consola esté abierta: no se guarda en el navegador, no viaja en la URL y no aparece en
            ningún registro. Al salir de la consola se borra.
          </p>
          <div class="campos">
            <div class="campo">
              <label for="api-key">Api key (<code>qtp_…</code>)</label>
              <input
                id="api-key"
                type="password"
                class="codigo"
                autocomplete="off"
                spellcheck="false"
                data-testid="input-api-key"
                [value]="borrador()"
                (input)="borrador.set(valor($event))"
              />
              <p class="ayuda" data-testid="api-key-estado">
                {{ claves.hayClave() ? 'En memoria: ' + claves.enmascarada() + (claves.valida() ? '' : ' (no tiene la forma qtp_ + 64 hex)') : 'Sin clave en memoria.' }}
              </p>
            </div>
            <div class="campo">
              <label for="api-key-restringida">Api key sin scope (opcional)</label>
              <input
                id="api-key-restringida"
                type="password"
                class="codigo"
                autocomplete="off"
                spellcheck="false"
                data-testid="input-api-key-restringida"
                [value]="borradorRestringida()"
                (input)="borradorRestringida.set(valor($event))"
              />
              <p class="ayuda">Para el escenario de scope insuficiente; también solo en memoria.</p>
            </div>
          </div>
          <div class="botones">
            <qx-boton tipo="submit" testid="btn-guardar-api-key" [deshabilitado]="borrador().trim() === ''" [motivo]="motivoBloqueo()">Usar esta clave</qx-boton>
            <qx-boton variante="secundaria" testid="btn-olvidar-api-key" [deshabilitado]="!claves.hayClave()" (pulsado)="olvidar()">Olvidar clave</qx-boton>
          </div>
        </form>
      </div>

      <form class="formulario" data-testid="form-invocacion" (submit)="invocar($event)">
        <h3>Llamada</h3>
        <div class="campos">
          <div class="campo">
            <span class="etiqueta" id="etiqueta-transporte">Transporte</span>
            <div class="opciones" role="radiogroup" aria-labelledby="etiqueta-transporte">
              @for (t of transportes; track t) {
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="transporte() === t"
                  [attr.data-testid]="'btn-transporte-' + t"
                  [disabled]="!disponible(t)"
                  (click)="transporte.set(t)"
                >
                  {{ etiquetaTransporte(t) }}
                </button>
              }
            </div>
            @if (!disponible(transporte())) {
              <p class="ayuda" data-testid="transporte-sin-configurar">
                Este transporte no está configurado en el despliegue ({{ transporte() === 'mcp' ? 'PUBLIC_MCP_URL' : 'PUBLIC_API_URL' }} vacía).
              </p>
            }
          </div>
          <div class="campo">
            <label for="select-tool">Herramienta</label>
            <select id="select-tool" data-testid="select-tool" (change)="cambiarTool(valor($event))">
              @for (t of toolsVisibles(); track t.nombre) {
                <option [value]="t.nombre" [selected]="tool() === t.nombre">{{ t.titulo }} ({{ t.nombre }})</option>
              }
            </select>
            <p class="ayuda" data-testid="tool-descripcion">{{ detalle().descripcion }} · scope <code>{{ detalle().scope }}</code></p>
          </div>
        </div>

        <div class="campos">
          @for (campo of campos(); track campo.nombre) {
            <div class="campo" [class.campo-multi]="campo.control === 'multi'">
              @if (campo.control === 'multi') {
                <span class="etiqueta" [id]="'etiqueta-' + campo.nombre">
                  {{ campo.etiqueta }}
                  @if (campo.requerido) {
                    <span class="marca-requerido" [attr.data-testid]="'marca-requerido-' + campo.nombre" aria-hidden="true">*</span>
                  }
                </span>
              } @else {
                <label [attr.for]="'arg-' + campo.nombre">
                  {{ campo.etiqueta }}
                  @if (campo.requerido) {
                    <span class="marca-requerido" [attr.data-testid]="'marca-requerido-' + campo.nombre" aria-hidden="true">*</span>
                  }
                </label>
              }
              @switch (campo.control) {
                @case ('select') {
                  <select
                    [id]="'arg-' + campo.nombre"
                    [attr.data-testid]="'arg-' + campo.nombre"
                    [attr.aria-required]="campo.requerido ? 'true' : null"
                    (change)="editar(campo.nombre, valor($event))"
                  >
                    <option value="" [selected]="valorDe(campo.nombre) === ''">—</option>
                    @for (o of campo.opciones; track o) {
                      <option [value]="o" [selected]="valorDe(campo.nombre) === o">{{ o }}</option>
                    }
                  </select>
                }
                @case ('multi') {
                  <div
                    class="opciones-campo"
                    role="group"
                    [attr.aria-labelledby]="'etiqueta-' + campo.nombre"
                    [attr.aria-required]="campo.requerido ? 'true' : null"
                    [attr.data-testid]="'arg-' + campo.nombre"
                  >
                    @for (o of campo.opciones; track o) {
                      <label class="casilla">
                        <input
                          type="checkbox"
                          [attr.data-testid]="'arg-' + campo.nombre + '-' + o"
                          [checked]="opcionElegida(campo, o)"
                          (change)="alternarOpcion(campo, o, $event)"
                        />
                        <span>{{ o }}</span>
                      </label>
                    }
                  </div>
                }
                @case ('fecha-hora') {
                  <input
                    [id]="'arg-' + campo.nombre"
                    type="date"
                    autocomplete="off"
                    [attr.aria-required]="campo.requerido ? 'true' : null"
                    [attr.data-testid]="'arg-' + campo.nombre"
                    [value]="valorDe(campo.nombre)"
                    (input)="editar(campo.nombre, valor($event))"
                  />
                }
                @case ('area') {
                  <textarea
                    [id]="'arg-' + campo.nombre"
                    rows="3"
                    [attr.maxlength]="campo.maxLargo"
                    [attr.aria-required]="campo.requerido ? 'true' : null"
                    [attr.data-testid]="'arg-' + campo.nombre"
                    [value]="valorDe(campo.nombre)"
                    (input)="editar(campo.nombre, valor($event))"
                  ></textarea>
                }
                @default {
                  <input
                    [id]="'arg-' + campo.nombre"
                    [type]="campo.control === 'numero' ? 'number' : 'text'"
                    autocomplete="off"
                    spellcheck="false"
                    [attr.maxlength]="campo.maxLargo"
                    [attr.min]="campo.minimo"
                    [attr.max]="campo.maximo"
                    [attr.aria-required]="campo.requerido ? 'true' : null"
                    [attr.data-testid]="'arg-' + campo.nombre"
                    [value]="valorDe(campo.nombre)"
                    (input)="editar(campo.nombre, valor($event))"
                  />
                }
              }
              @if (campo.ayuda) {
                <p class="ayuda">{{ campo.ayuda }}</p>
              }
            </div>
          }
        </div>

        @if (errores().length) {
          <ul class="errores" data-testid="errores-invocacion">
            @for (e of errores(); track e) {
              <li>{{ e }}</li>
            }
          </ul>
        }

        <div class="botones">
          <qx-boton tipo="submit" testid="btn-invocar" [deshabilitado]="!puedeInvocar()" [ocupado]="ocupado()">
            {{ detalle().escribe ? 'Decidir (pide confirmación)' : 'Invocar' }}
          </qx-boton>
        </div>
      </form>

      @if (linea().peticion) {
        <h3>Trazabilidad de la llamada</h3>
        <qx-linea-tiempo-llamada [datos]="linea()" />
      }

      @if (respuesta(); as r) {
        <h3>Respuesta</h3>
        <p data-testid="resultado-codigo" [attr.data-ok]="r.codigo === null">
          <strong>{{ r.codigo === null ? 'Correcta' : codigoPantalla(r.codigo) }}</strong> — {{ mensaje(r.codigo) }}
        </p>
        @if (contrato(); as c) {
          <p class="nota" data-testid="resultado-contrato">{{ c }}</p>
        }
        <pre class="respuesta" data-testid="resultado-json">{{ json() }}</pre>
      }
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .marca-requerido { color: var(--qx-danger); }
    .opciones-campo { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr)); gap: var(--qx-space-1) var(--qx-space-3); }
    /* El campo de lista ocupa el ancho del formulario (no una sola columna angosta) y reparte sus opciones en
       una grilla que se adapta: varias columnas cuando hay ancho, una sola en pantallas estrechas. */
    .formulario .campos .campo-multi { grid-column: 1 / -1; }
    /* Campos compactos: la rejilla limita cada columna a 22rem (352 px) en vez de estirarla al ancho de la
       sección, y los controles la siguen. Con la pantalla estrecha la columna se contrae al ancho disponible. */
    .formulario .campos { grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 22rem)); justify-content: start; }
    .formulario input:not([type='checkbox']), .formulario select { max-width: 22rem; }
    .formulario textarea { max-width: 22rem; }
    .opciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    .opciones button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm);
    }
    .opciones button[aria-checked='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .opciones button:disabled { opacity: 0.55; cursor: not-allowed; }
    .respuesta {
      margin: 0; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius);
      background: var(--qx-bg-subtle); font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); overflow: auto;
      max-width: 40rem; max-height: 28rem;
    }
    [data-testid='resultado-codigo'][data-ok='false'] strong { color: var(--qx-danger); }
    [data-testid='resultado-codigo'][data-ok='true'] strong { color: var(--qx-success); }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
  `,
})
export class PlaygroundComponent {
  protected readonly claves = inject(ClaveApiService);
  private readonly integracion = inject(IntegracionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly transportes = TRANSPORTES;
  protected readonly borrador = signal('');
  protected readonly borradorRestringida = signal('');
  protected readonly transporte = signal<TransporteIntegracion>(this.integracion.cliente.disponible('mcp') ? 'mcp' : 'rest');
  protected readonly tool = signal<ToolIntegracion>('consultar_expediente');
  protected readonly valores = signal<Record<string, string>>({});
  protected readonly errores = signal<string[]>([]);
  protected readonly respuesta = signal<RespuestaIntegracion | null>(null);
  protected readonly contrato = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<{ tono: 'info' | 'success' | 'warning' | 'danger'; titulo: string; texto: string } | null>(null);
  protected readonly demo = signal<ModoDemo | null>(null);
  protected readonly linea = signal<DatosLineaTiempo>(lineaVacia());

  private readonly propiedades = signal<Readonly<Record<string, EsquemaArgumento>>>({});

  protected readonly detalle = computed(() => descripcionTool(this.tool()));
  protected readonly campos = computed<CampoTool[]>(() => camposDeTool(this.tool(), this.propiedades()));
  protected readonly toolsVisibles = computed(() => TOOLS_INTEGRACION.filter((t) => toolPermitida(this.demo(), t.nombre)));
  protected readonly playgroundOculto = computed(() => estaOculta(this.demo(), 'playground_libre'));
  protected readonly puedeInvocar = computed(() => this.claves.hayClave() && !this.ocupado() && this.integracion.cliente.disponible(this.transporte()));
  /** Falta el dato obligatorio a la vista (la api key): el botón lo explica. */
  protected readonly motivoBloqueo = computed(() => (this.borrador().trim() === '' ? MENSAJE_FALTAN_OBLIGATORIOS : null));

  constructor() {
    void propiedadesArgumentos().then((p) => this.propiedades.set(p));
    void this.integracion.modoDemo().then((d) => this.demo.set(d));
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected etiquetaTransporte(t: TransporteIntegracion): string {
    return ETIQUETA_TRANSPORTE[t];
  }

  protected disponible(t: TransporteIntegracion): boolean {
    return this.integracion.cliente.disponible(t);
  }

  protected guardarClave(evento: Event): void {
    evento.preventDefault();
    // Sin clave no hay nada que guardar: el botón ya está bloqueado, pero un submit directo del formulario no debe mentir.
    if (this.borrador().trim() === '') return;
    this.claves.establecer(this.borrador());
    this.claves.establecerRestringida(this.borradorRestringida());
    this.borrador.set('');
    this.borradorRestringida.set('');
    this.aviso.set({ tono: 'info', titulo: 'Clave en memoria', texto: 'La api key queda solo en esta pestaña y desaparece al salir de la consola.' });
  }

  protected olvidar(): void {
    this.claves.limpiar();
    this.aviso.set({ tono: 'info', titulo: 'Clave olvidada', texto: 'Ya no hay ninguna api key en memoria.' });
  }

  protected cambiarTool(nombre: string): void {
    this.tool.set(nombre as ToolIntegracion);
    this.valores.set({});
    this.errores.set([]);
    this.respuesta.set(null);
    this.contrato.set(null);
    this.linea.set(lineaVacia());
  }

  protected valorDe(campo: string): string {
    return this.valores()[campo] ?? '';
  }

  /** Opciones ya elegidas del campo lista, leídas del valor unido por `\n`. */
  private opcionesDe(campo: CampoTool): Set<string> {
    return new Set(
      this.valorDe(campo.nombre)
        .split(/[\n,]/)
        .map((v) => v.trim())
        .filter(Boolean),
    );
  }

  protected opcionElegida(campo: CampoTool, opcion: string): boolean {
    return this.opcionesDe(campo).has(opcion);
  }

  /** Marca o desmarca una opción y guarda la lista en el orden del esquema (estable para el contrato). */
  protected alternarOpcion(campo: CampoTool, opcion: string, evento: Event): void {
    const marcado = (evento.target as HTMLInputElement).checked;
    const conjunto = this.opcionesDe(campo);
    if (marcado) conjunto.add(opcion);
    else conjunto.delete(opcion);
    this.editar(campo.nombre, campo.opciones.filter((o) => conjunto.has(o)).join('\n'));
  }

  protected editar(campo: string, valor: string): void {
    this.valores.update((v) => ({ ...v, [campo]: valor }));
  }

  protected codigoPantalla(codigo: string | null): string {
    return codigoInt(codigo) ?? 'OK';
  }

  protected mensaje(codigo: string | null): string {
    return mensajeCodigo(codigo);
  }

  protected json(): string {
    const r = this.respuesta();
    return r?.datos ? JSON.stringify(r.datos, null, 2) : 'El servidor no devolvió cuerpo estructurado.';
  }

  protected async invocar(evento: Event): Promise<void> {
    evento.preventDefault();
    const tool = this.tool();
    const campos = this.campos();
    const argumentos = argumentosDesdeFormulario(campos, this.valores());
    const errores = validarArgumentos(campos, argumentos);
    this.errores.set(errores);
    if (errores.length || !this.puedeInvocar()) return;

    let jwt: string | null = null;
    if (escribe(tool)) {
      const numero = String(argumentos['numero_expediente'] ?? '');
      const confirmado = await this.escritura.confirmar({
        titulo: tool === 'aprobar' ? 'Aprobar por integración' : 'Rechazar por integración',
        descripcion: 'Vas a registrar una decisión real de un sistema externo. Tu sesión va como validador humano.',
        filas: [
          { etiqueta: 'Expediente', valor: numero },
          { etiqueta: 'Transporte', valor: ETIQUETA_TRANSPORTE[this.transporte()] },
          { etiqueta: 'Acción', valor: tool },
        ],
        aviso: 'Queda en la cadena de custodia y en la auditoría; no se deshace.',
        textoConfirmar: tool === 'aprobar' ? 'Aprobar' : 'Rechazar',
        peligro: tool === 'rechazar',
      });
      if (!confirmado) return;
      jwt = await this.integracion.jwtValidador();
      if (!jwt) {
        this.aviso.set({ tono: 'danger', titulo: 'Sin sesión', texto: 'Tu sesión no está activa: vuelve a entrar antes de decidir.' });
        return;
      }
    }

    this.ocupado.set(true);
    const peticion = this.integracion.cliente.resumen({ transporte: this.transporte(), tool, argumentos, jwtValidador: jwt });
    this.linea.set({ ...lineaVacia(), peticion, enCurso: true, custodiaEsperada: escribe(tool) ? 'decision_registrada' : null });
    try {
      const respuesta = await this.integracion.cliente.invocar({
        transporte: this.transporte(),
        tool,
        argumentos,
        apiKey: this.claves.valor(),
        jwtValidador: jwt,
      });
      this.respuesta.set(respuesta);
      this.contrato.set(await this.revisarContrato(respuesta));
      this.linea.update((l) => ({ ...l, respuesta, enCurso: false }));
      await this.completarLinea(respuesta, String(argumentos['numero_expediente'] ?? ''));
    } finally {
      this.ocupado.set(false);
    }
  }

  /** La respuesta es dato: se valida contra el contrato del que dice venir antes de darla por buena. */
  private async revisarContrato(respuesta: RespuestaIntegracion): Promise<string | null> {
    if (respuesta.codigo !== null || !respuesta.datos) return null;
    const contrato = this.detalle().contrato as NombreEsquema;
    const resultado = await validarContraEsquema(contrato, respuesta.datos);
    return resultado.valido
      ? `La respuesta cumple ${contrato}.`
      : `Atención: la respuesta NO cumple ${contrato} (${resultado.errores.length} problemas): ${resultado.errores[0]?.ruta} ${resultado.errores[0]?.mensaje}`;
  }

  /** Busca la fila de auditoría y el evento de custodia que dejó la llamada (con una espera corta). */
  private async completarLinea(respuesta: RespuestaIntegracion, numeroExpediente: string): Promise<void> {
    await new Promise((listo) => setTimeout(listo, ESPERA_AUDITORIA_MS));
    const ultima = await this.integracion.ultimaLlamada();
    if (ultima) {
      this.linea.update((l) => ({
        ...l,
        auditoria: { id: 0, ocurridoEn: ultima.ocurridoEn, accion: ultima.accion, clienteIntegracionId: null, objetoTipo: null, reporteId: null, resultado: ultima.resultado, duracionMs: ultima.duracionMs },
      }));
    }
    if (respuesta.codigo !== null || !numeroExpediente) return;
    const reporteId = await this.integracion.reporteDeExpediente(numeroExpediente);
    if (!reporteId) return;
    const eventos = await this.integracion.custodiaDe(reporteId, 1);
    if (eventos.length) this.linea.update((l) => ({ ...l, custodia: eventos[0] }));
  }
}

function lineaVacia(): DatosLineaTiempo {
  return { peticion: null, respuesta: null, auditoria: null, auditoriaEsperada: null, custodia: null, custodiaEsperada: null, enCurso: false };
}
