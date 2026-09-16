import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { AdminIntegracionService, type ClaveEmitida, type ClienteIntegracion } from '../servicios/admin-integracion.service';
import { ClaveEmitidaComponent } from './clave-emitida.component';
import { SCOPES, SCOPE_SENSIBLE, alternarScope, etiquetaScope, expiracionAIso, scopesPorDefecto, testidScope, validarCliente, type DatosCliente } from './clientes.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

const FORMULARIO_VACIO = (): DatosCliente => ({ nombre: '', scopes: scopesPorDefecto(), expiraEn: '' });

/**
 * Clientes de integración (E4): tabla sin `api_key_hash`, formulario con los scopes del CHECK de la
 * base (`datos_personales:leer` nunca por defecto y con advertencia) y la api key mostrada una sola
 * vez al crear o rotar. Rotar y activar/desactivar piden confirmación; todo va por RPC auditada.
 */
@Component({
  selector: 'qx-admin-clientes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent, ClaveEmitidaComponent],
  template: `
    <qx-seccion-admin
      ruta="clientes"
      titulo="Clientes de integración"
      descripcion="Cuentas de máquina para el MCP y el espejo REST. La base guarda solo la huella de cada clave; la clave completa se ve una sola vez al crearla o rotarla."
      frase="Muestra los clientes de integración con su prefijo de clave, alcances y vigencia; la clave completa se ve una sola vez al crearla o rotarla."
      [cargando]="cargando()"
      [vacio]="!cargando() && clientes().length === 0"
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
        @if (claveEmitida(); as k) {
          <qx-clave-emitida [clave]="k.apiKey" [prefijo]="k.prefijoClave" [nombre]="k.nombre" (cerrado)="claveEmitida.set(null)" />
        }
        @if (!cargando()) {
          <form class="formulario" data-testid="form-cliente" (submit)="crear($event)">
            <h3>Nuevo cliente</h3>
            <div class="campos">
              <div class="campo">
                <label for="nombre-cliente">Nombre</label>
                <input id="nombre-cliente" type="text" minlength="3" maxlength="80" autocomplete="off" data-testid="input-nombre-cliente" [value]="formulario().nombre" (input)="editar({ nombre: valor($event) })" />
                <p class="ayuda">De 3 a 80 caracteres; identifica al sistema que se conecta (por ejemplo, Innti).</p>
              </div>
              <div class="campo">
                <label for="expira-cliente">Expira (opcional)</label>
                <input id="expira-cliente" type="datetime-local" data-testid="input-expira-cliente" [value]="formulario().expiraEn" (input)="editar({ expiraEn: valor($event) })" />
                <p class="ayuda">Sin fecha, la clave vale hasta que se rote o se desactive.</p>
              </div>
            </div>
            <fieldset class="campo alcances">
              <legend class="etiqueta">Alcances</legend>
              @for (s of scopes; track s.id) {
                <label class="casilla">
                  <input type="checkbox" [attr.data-testid]="testidScope(s.id)" [checked]="formulario().scopes.includes(s.id)" (change)="alternar(s.id, marcado($event))" />
                  <span><strong>{{ s.etiqueta }}</strong> <span class="mono">{{ s.id }}</span><br /><span class="ayuda">{{ s.descripcion }}</span></span>
                </label>
              }
              @if (formulario().scopes.includes(scopeSensible)) {
                <qx-aviso tono="warning" titulo="Datos personales" testid="aviso-scope-sensible">
                  Este alcance entrega datos personales a un sistema externo. Asegúrate de tener la base legal y el registro de tratamiento antes de crear el cliente.
                </qx-aviso>
              }
            </fieldset>
            @if (erroresVisibles().length) {
              <ul class="errores" data-testid="errores-cliente">
                @for (e of erroresVisibles(); track e.campo + e.mensaje) {
                  <li>{{ e.mensaje }}</li>
                }
              </ul>
            }
            <div class="botones">
              <qx-boton tipo="submit" testid="btn-crear-cliente" [ocupado]="ocupado()">Crear cliente y mostrar su clave</qx-boton>
            </div>
          </form>
        }
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-clientes">
          <thead>
            <tr>
              <th scope="col">Nombre</th><th scope="col">Prefijo</th><th scope="col">Alcances</th><th scope="col">Activo</th><th scope="col">Expira</th><th scope="col">Último uso</th><th scope="col">Creado</th>
              <th scope="col"><span class="qx-visually-hidden">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            @for (c of clientes(); track c.id) {
              <tr [class.inactivo]="!c.activo">
                <td>{{ c.nombre }}</td>
                <td class="mono">{{ c.prefijoClave }}…</td>
                <td>
                  @for (s of c.scopes; track s) {
                    <span class="alcance" [class.sensible]="s === scopeSensible">{{ etiquetaScope(s) }}</span>
                  }
                </td>
                <td>{{ c.activo ? 'Sí' : 'No' }}</td>
                <td>{{ c.expiraEn ? fecha(c.expiraEn) : 'no expira' }}</td>
                <td>{{ c.ultimoUsoEn ? fecha(c.ultimoUsoEn) : 'nunca' }}</td>
                <td>{{ fecha(c.creadoEn) }}</td>
                <td class="acciones">
                  <button type="button" class="aplicar" [disabled]="ocupado()" (click)="rotar(c)" data-testid="btn-rotar-cliente">Rotar clave</button>
                  <button type="button" [class.peligro]="c.activo" [disabled]="ocupado()" (click)="cambiarActivo(c)" data-testid="btn-activo-cliente">{{ c.activo ? 'Desactivar' : 'Activar' }}</button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .alcances { border: 0; margin: 0; padding: 0; min-width: 0; }
    .alcances legend { padding: 0; margin-bottom: var(--qx-space-1); }
    .alcance { display: inline-block; margin: 1px var(--qx-space-1) 1px 0; padding: 0 var(--qx-space-1); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); font-size: var(--qx-size-xs); }
    .alcance.sensible { background: var(--qx-warning-bg); color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
  `,
})
export class AdminClientesComponent {
  private readonly servicio = inject(AdminIntegracionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly scopes = SCOPES;
  protected readonly scopeSensible = SCOPE_SENSIBLE;
  protected readonly testidScope = testidScope;
  protected readonly etiquetaScope = etiquetaScope;
  protected readonly fecha = formatearFechaHora;

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly clientes = signal<ClienteIntegracion[]>([]);
  protected readonly formulario = signal<DatosCliente>(FORMULARIO_VACIO());
  protected readonly intentado = signal(false);
  /** Solo en memoria de la vista: se borra al cerrar el panel o al destruir el componente. */
  protected readonly claveEmitida = signal<(ClaveEmitida & { readonly nombre: string }) | null>(null);
  protected readonly erroresVisibles = computed(() => (this.intentado() ? validarCliente(this.formulario()) : []));

  constructor() {
    void this.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected editar(cambio: Partial<DatosCliente>): void {
    this.formulario.update((f) => ({ ...f, ...cambio }));
  }

  protected alternar(scope: string, activo: boolean): void {
    this.formulario.update((f) => ({ ...f, scopes: alternarScope(f.scopes, scope, activo) }));
  }

  protected async crear(evento: Event): Promise<void> {
    evento.preventDefault();
    this.intentado.set(true);
    const datos = this.formulario();
    if (validarCliente(datos).length) return;
    const nombre = datos.nombre.trim();
    const expiraEn = expiracionAIso(datos.expiraEn);
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Crear el cliente ${nombre}`,
        filas: [
          { etiqueta: 'Alcances', valor: datos.scopes.map(etiquetaScope).join(', ') },
          { etiqueta: 'Expira', valor: expiraEn ? formatearFechaHora(expiraEn) : 'no expira' },
        ],
        aviso: `La clave se mostrará UNA sola vez al terminar.${datos.scopes.includes(SCOPE_SENSIBLE) ? ' Incluye acceso a datos personales.' : ''}`,
        textoConfirmar: 'Crear cliente',
      },
      () => this.servicio.crearCliente(nombre, datos.scopes, expiraEn),
      `Cliente ${nombre} creado. Copia la clave ahora: no volverá a mostrarse.`,
      this.aviso,
      this.ocupado,
      'No se creó el cliente',
    );
    if (resultado.hecho) {
      this.claveEmitida.set({ ...resultado.resultado, nombre });
      this.formulario.set(FORMULARIO_VACIO());
      this.intentado.set(false);
      await this.cargar();
    }
  }

  protected async rotar(cliente: ClienteIntegracion): Promise<void> {
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Rotar la clave de ${cliente.nombre}`,
        filas: [{ etiqueta: 'Prefijo actual', valor: `${cliente.prefijoClave}…` }],
        aviso: 'La clave anterior deja de funcionar al instante; el sistema conectado quedará sin acceso hasta que reciba la nueva. Se mostrará una sola vez.',
        textoConfirmar: 'Rotar clave',
        peligro: true,
      },
      () => this.servicio.rotarCliente(cliente.id),
      `Clave de ${cliente.nombre} rotada. Copia la nueva ahora: no volverá a mostrarse.`,
      this.aviso,
      this.ocupado,
      'No se rotó la clave',
    );
    if (resultado.hecho) {
      this.claveEmitida.set({ ...resultado.resultado, nombre: cliente.nombre });
      await this.cargar();
    }
  }

  protected async cambiarActivo(cliente: ClienteIntegracion): Promise<void> {
    const activar = !cliente.activo;
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `${activar ? 'Activar' : 'Desactivar'} el cliente ${cliente.nombre}`,
        filas: [{ etiqueta: 'Cambio', valor: `${cliente.activo ? 'activo' : 'inactivo'} → ${activar ? 'activo' : 'inactivo'}` }],
        aviso: activar ? 'Volverá a autenticar con su clave actual.' : 'Dejará de autenticar al instante; su clave no cambia y podrás reactivarlo.',
        textoConfirmar: activar ? 'Activar' : 'Desactivar',
        peligro: !activar,
      },
      () => this.servicio.cambiarActivo(cliente.id, activar),
      `Cliente ${cliente.nombre} ${activar ? 'activado' : 'desactivado'}.`,
      this.aviso,
      this.ocupado,
    );
    if (resultado.hecho) await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.clientes.set(await this.servicio.clientes());
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar los clientes'));
    } finally {
      this.cargando.set(false);
    }
  }
}
