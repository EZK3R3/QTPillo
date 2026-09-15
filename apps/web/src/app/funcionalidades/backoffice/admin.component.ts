import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';

import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { abrirConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { formatearFechaHora } from '../../compartido/ui/formato-es-co';
import { HashComponent } from '../../compartido/ui/hash.component';
import { ETIQUETA_ROL, ROLES, leerVigencia, puedeCambiarRol, traducirErrorAdmin } from './admin.logica';
import { ATAJOS_GENERALES, abrirAyudaAtajos } from './ayuda-atajos.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import {
  AdminService,
  ErrorAdmin,
  type InfraccionAdmin,
  type LiteralAdmin,
  type PerfilEjecucionAdmin,
  type PerfilUsuarioAdmin,
  type ReglaAdmin,
} from './servicios/admin.service';

type Pestana = 'catalogos' | 'roles' | 'perfiles';

interface Aviso {
  readonly tono: 'success' | 'danger' | 'warning';
  readonly titulo: string;
  readonly texto: string;
}

const PESTANAS: readonly { readonly id: Pestana; readonly etiqueta: string }[] = [
  { id: 'catalogos', etiqueta: 'Catálogos' },
  { id: 'roles', etiqueta: 'Roles' },
  { id: 'perfiles', etiqueta: 'Perfiles de ejecución' },
];

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/**
 * Administración (E9, solo administrador): catálogos (`vigente`/`verificado`), roles de `perfiles`
 * y ciclo de vida de los perfiles de ejecución. Publicar es retirar el vigente y poner vigente un
 * borrador (dos llamadas, aviso de no atomicidad); nunca se edita un perfil ni hay editor JSON.
 */
@Component({
  selector: 'qx-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NavegacionBackofficeComponent, AvisoComponent, EsqueletoComponent, HashComponent],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-admin">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Administración</h1>

      <div class="pestanas" role="tablist" aria-label="Secciones de administración">
        @for (p of pestanas; track p.id) {
          <button
            type="button"
            role="tab"
            [id]="'adm-tab-' + p.id"
            [attr.aria-controls]="'adm-panel-' + p.id"
            [attr.aria-selected]="pestana() === p.id"
            [attr.tabindex]="pestana() === p.id ? 0 : -1"
            (click)="elegir(p.id)"
            (keydown)="navegar($event)"
            [attr.data-testid]="'tab-' + p.id"
          >
            {{ p.etiqueta }}
          </button>
        }
      </div>

      @if (aviso(); as a) {
        <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
      }

      @switch (pestana()) {
        @case ('catalogos') {
          <div id="adm-panel-catalogos" role="tabpanel" aria-labelledby="adm-tab-catalogos" class="panel">
            @if (cargando()) {
              <qx-esqueleto [lineas]="6" alto="28px" />
            } @else {
              <h2>Infracciones</h2>
              <div class="envoltura">
                <table class="tabla" data-testid="tabla-infracciones">
                  <thead><tr><th scope="col">Código</th><th scope="col">Descripción</th><th scope="col">Categoría</th><th scope="col">Vigente</th><th scope="col">Verificado</th></tr></thead>
                  <tbody>
                    @for (i of infracciones(); track i.codigo) {
                      <tr>
                        <td class="mono">{{ i.codigo }}</td>
                        <td>{{ i.descripcion }}</td>
                        <td>{{ i.categoria }}</td>
                        <td><button type="button" role="switch" [attr.aria-checked]="i.vigente" [attr.aria-label]="'Vigente ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfraccion(i, 'vigente')">{{ i.vigente ? 'Sí' : 'No' }}</button></td>
                        <td><button type="button" role="switch" [attr.aria-checked]="i.verificado" [attr.aria-label]="'Verificado ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfraccion(i, 'verificado')">{{ i.verificado ? 'Sí' : 'No' }}</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              <h2>Literales</h2>
              <div class="envoltura">
                <table class="tabla" data-testid="tabla-literales">
                  <thead><tr><th scope="col">Código</th><th scope="col">Literal</th><th scope="col">Descripción</th><th scope="col">Verificado</th></tr></thead>
                  <tbody>
                    @for (l of literales(); track l.codigo_infraccion + l.literal) {
                      <tr>
                        <td class="mono">{{ l.codigo_infraccion }}</td>
                        <td class="mono">{{ l.literal }}</td>
                        <td>{{ l.descripcion }}</td>
                        <td><button type="button" role="switch" [attr.aria-checked]="l.verificado" [attr.aria-label]="'Verificado ' + l.codigo_infraccion + ' literal ' + l.literal" [disabled]="ocupado()" (click)="alternarLiteral(l)">{{ l.verificado ? 'Sí' : 'No' }}</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              <h2>Reglas de pico y placa</h2>
              <div class="envoltura">
                <table class="tabla" data-testid="tabla-reglas">
                  <thead><tr><th scope="col">Ciudad</th><th scope="col">Vehículo</th><th scope="col">Día</th><th scope="col">Dígitos</th><th scope="col">Horario</th><th scope="col">Vigencia</th><th scope="col">Verificado</th></tr></thead>
                  <tbody>
                    @for (r of reglas(); track r.id) {
                      <tr>
                        <td>{{ r.ciudad }}</td>
                        <td>{{ r.tipoVehiculo }}</td>
                        <td>{{ dia(r.diaSemana) }}</td>
                        <td class="mono">{{ r.digitos.join(', ') || '—' }} ({{ r.posicionDigito }})</td>
                        <td class="mono">{{ r.horaInicio.slice(0, 5) }}–{{ r.horaFin.slice(0, 5) }}</td>
                        <td>{{ r.vigenteDesde }} → {{ r.vigenteHasta ?? 'abierta' }}</td>
                        <td><button type="button" role="switch" [attr.aria-checked]="r.verificado" [attr.aria-label]="'Verificada la regla de ' + r.ciudad + ' ' + dia(r.diaSemana)" [disabled]="ocupado()" (click)="alternarRegla(r)">{{ r.verificado ? 'Sí' : 'No' }}</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        }
        @case ('roles') {
          <div id="adm-panel-roles" role="tabpanel" aria-labelledby="adm-tab-roles" class="panel">
            @if (cargando()) {
              <qx-esqueleto [lineas]="6" alto="28px" />
            } @else {
              <p class="nota">El rol vive en perfiles.rol; nadie cambia su propio rol.</p>
              <div class="envoltura">
                <table class="tabla" data-testid="tabla-roles">
                  <thead><tr><th scope="col">Perfil</th><th scope="col">Alias</th><th scope="col">Activo</th><th scope="col">Rol</th><th scope="col"><span class="qx-visually-hidden">Acción</span></th></tr></thead>
                  <tbody>
                    @for (p of perfiles(); track p.id) {
                      <tr>
                        <td><qx-hash [valor]="p.id" etiqueta="id del perfil" [copiable]="false" /></td>
                        <td>{{ p.alias ?? '—' }}</td>
                        <td>{{ p.activo ? 'Sí' : 'No' }}</td>
                        <td>
                          <label class="qx-visually-hidden" [for]="'rol-' + p.id">Rol de {{ p.alias ?? p.id }}</label>
                          <select [id]="'rol-' + p.id" [disabled]="p.id === miUid() || ocupado()" (change)="elegirRol(p.id, valor($event))">
                            @for (r of roles; track r) {
                              <option [value]="r" [selected]="(rolPendiente()[p.id] ?? p.rol) === r">{{ etiquetaRol[r] }}</option>
                            }
                          </select>
                          @if (p.id === miUid()) { <span class="nota">(tú)</span> }
                        </td>
                        <td>
                          @if (rolPendiente()[p.id] && rolPendiente()[p.id] !== p.rol) {
                            <button type="button" class="aplicar" [disabled]="ocupado()" (click)="aplicarRol(p)" data-testid="btn-aplicar-rol">Aplicar</button>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        }
        @case ('perfiles') {
          <div id="adm-panel-perfiles" role="tabpanel" aria-labelledby="adm-tab-perfiles" class="panel">
            @if (cargando()) {
              <qx-esqueleto [lineas]="4" alto="28px" />
            } @else {
              <qx-aviso tono="info" titulo="Un perfil publicado no se edita">
                Para cambiar pesos, umbrales, modelos o la regla de agregación se crea otro perfil (migración de datos) y aquí se publica.
              </qx-aviso>
              <div class="envoltura">
                <table class="tabla" data-testid="tabla-perfiles-ejecucion">
                  <thead><tr><th scope="col">Clave</th><th scope="col">Estado</th><th scope="col">Vigencia</th><th scope="col">Calibración</th><th scope="col">Aprobación</th><th scope="col">Notas</th><th scope="col"><span class="qx-visually-hidden">Acciones</span></th></tr></thead>
                  <tbody>
                    @for (p of perfilesEjecucion(); track p.id) {
                      <tr [class.vigente]="p.estado === 'vigente'">
                        <td class="mono">{{ p.clave }}</td>
                        <td><strong>{{ p.estado }}</strong></td>
                        <td>{{ vigencia(p) }}</td>
                        <td>{{ p.calibrado ? 'Calibrado' : 'No calibrado' }}</td>
                        <td>{{ p.aprobadoEn ? fecha(p.aprobadoEn) + ' · ' + (p.aprobacionOrigen ?? '') : '—' }}</td>
                        <td>{{ p.notas ?? '—' }}</td>
                        <td class="acciones">
                          @switch (p.estado) {
                            @case ('borrador') {
                              <button type="button" class="aplicar" [disabled]="ocupado()" (click)="publicar(p)" data-testid="btn-publicar-perfil">Publicar como vigente</button>
                              <button type="button" [disabled]="ocupado()" (click)="retirar(p)" data-testid="btn-retirar-borrador">Retirar borrador</button>
                            }
                            @case ('vigente') {
                              <span class="nota">Vigente: no se edita</span>
                            }
                            @default {
                              <span class="nota">Retirado</span>
                            }
                          }
                        </td>
                      </tr>
                    } @empty {
                      <tr><td colspan="7" class="nota">No hay perfiles de ejecución visibles.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        }
      }
    </section>
  `,
  styles: `
    h1 { margin: 0 0 var(--qx-space-3); font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); }
    h2 { margin: var(--qx-space-4) 0 var(--qx-space-2); font-size: var(--qx-size-h3); }
    .pestanas { display: flex; gap: var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); margin-bottom: var(--qx-space-3); }
    [role='tab'] { min-height: 36px; padding: 0 var(--qx-space-3); border: 0; border-bottom: 2px solid transparent; background: none; color: var(--qx-text-body); cursor: pointer; font-weight: var(--qx-weight-bold); }
    [role='tab'][aria-selected='true'] { color: var(--qx-text-link); border-bottom-color: var(--qx-text-link); }
    .panel { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .envoltura { overflow-x: auto; }
    .tabla { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    th, td { height: 32px; padding: 2px var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: middle; }
    th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); background: var(--qx-bg-subtle); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); white-space: nowrap; }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    button, select { min-height: 32px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    button:disabled, select:disabled { opacity: 0.55; cursor: not-allowed; }
    [role='switch'][aria-checked='true'] { border-color: var(--qx-success); color: var(--qx-success); font-weight: var(--qx-weight-bold); }
    .aplicar { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .acciones { display: flex; gap: var(--qx-space-1); flex-wrap: wrap; }
    tr.vigente { background: var(--qx-success-bg); }
  `,
})
export class AdminComponent {
  private readonly servicio = inject(AdminService);
  private readonly sesion = inject(SesionService);
  private readonly dialog = inject(Dialog);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly pestanas = PESTANAS;
  protected readonly roles = ROLES;
  protected readonly etiquetaRol = ETIQUETA_ROL;
  protected readonly fecha = formatearFechaHora;

  protected readonly pestana = signal<Pestana>('catalogos');
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<Aviso | null>(null);
  protected readonly infracciones = signal<InfraccionAdmin[]>([]);
  protected readonly literales = signal<LiteralAdmin[]>([]);
  protected readonly reglas = signal<ReglaAdmin[]>([]);
  protected readonly perfiles = signal<PerfilUsuarioAdmin[]>([]);
  protected readonly perfilesEjecucion = signal<PerfilEjecucionAdmin[]>([]);
  protected readonly rolPendiente = signal<Readonly<Partial<Record<string, RolUsuario>>>>({});
  protected readonly miUid = computed(() => this.sesion.uid());

  constructor() {
    void this.cargar('catalogos');
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  protected dia(n: number): string {
    return DIAS[n] ?? String(n);
  }

  protected vigencia(p: PerfilEjecucionAdmin): string {
    const v = leerVigencia(p.vigencia);
    return `${v.desde ? formatearFechaHora(v.desde) : '—'} → ${v.hasta ? formatearFechaHora(v.hasta) : 'abierta'}`;
  }

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }

  protected elegir(pestana: Pestana): void {
    if (this.pestana() === pestana) return;
    this.pestana.set(pestana);
    void this.cargar(pestana);
  }

  protected navegar(evento: KeyboardEvent): void {
    const indice = PESTANAS.findIndex((p) => p.id === this.pestana());
    let destino = indice;
    if (evento.key === 'ArrowRight') destino = (indice + 1) % PESTANAS.length;
    else if (evento.key === 'ArrowLeft') destino = (indice - 1 + PESTANAS.length) % PESTANAS.length;
    else if (evento.key === 'Home') destino = 0;
    else if (evento.key === 'End') destino = PESTANAS.length - 1;
    else return;
    evento.preventDefault();
    const pestana = PESTANAS[destino];
    if (!pestana) return;
    this.elegir(pestana.id);
    this.host.nativeElement.querySelector<HTMLElement>(`#adm-tab-${pestana.id}`)?.focus();
  }

  protected async alternarInfraccion(i: InfraccionAdmin, campo: 'vigente' | 'verificado'): Promise<void> {
    const nuevo = !i[campo];
    await this.escribir(
      {
        titulo: `Cambiar «${campo}» de ${i.codigo}`,
        filas: [
          { etiqueta: 'Código', valor: i.codigo },
          { etiqueta: 'Campo', valor: campo },
          { etiqueta: 'Cambio', valor: `${i[campo] ? 'Sí' : 'No'} → ${nuevo ? 'Sí' : 'No'}` },
        ],
        aviso: 'Afecta a las decisiones futuras; los expedientes ya decididos conservan su referencia.',
      },
      () => this.servicio.actualizarInfraccion(i.codigo, { [campo]: nuevo }),
      `${i.codigo}: «${campo}» ahora es ${nuevo ? 'Sí' : 'No'}.`,
    );
  }

  protected async alternarLiteral(l: LiteralAdmin): Promise<void> {
    const nuevo = !l.verificado;
    await this.escribir(
      {
        titulo: `Cambiar «verificado» de ${l.codigo_infraccion} literal ${l.literal}`,
        filas: [{ etiqueta: 'Cambio', valor: `${l.verificado ? 'Sí' : 'No'} → ${nuevo ? 'Sí' : 'No'}` }],
      },
      () => this.servicio.actualizarLiteral(l.codigo_infraccion, l.literal, nuevo),
      `${l.codigo_infraccion} literal ${l.literal}: verificado ${nuevo ? 'Sí' : 'No'}.`,
    );
  }

  protected async alternarRegla(r: ReglaAdmin): Promise<void> {
    const nuevo = !r.verificado;
    await this.escribir(
      {
        titulo: `Cambiar «verificado» de la regla de ${r.ciudad}`,
        filas: [
          { etiqueta: 'Regla', valor: `${r.tipoVehiculo} · ${this.dia(r.diaSemana)} · ${r.horaInicio.slice(0, 5)}–${r.horaFin.slice(0, 5)}` },
          { etiqueta: 'Cambio', valor: `${r.verificado ? 'Sí' : 'No'} → ${nuevo ? 'Sí' : 'No'}` },
        ],
        aviso: 'Una regla sin verificar se muestra como «regla sin cotejar» en cada expediente que la use.',
      },
      () => this.servicio.actualizarRegla(r.id, nuevo),
      `Regla de ${r.ciudad}: verificada ${nuevo ? 'Sí' : 'No'}.`,
    );
  }

  protected elegirRol(id: string, rol: string): void {
    if (!(ROLES as readonly string[]).includes(rol)) return;
    this.rolPendiente.update((actual) => ({ ...actual, [id]: rol as RolUsuario }));
  }

  protected async aplicarRol(p: PerfilUsuarioAdmin): Promise<void> {
    const nuevo = this.rolPendiente()[p.id];
    if (!nuevo) return;
    const permiso = puedeCambiarRol(p.id, this.miUid(), p.rol, nuevo);
    if (!permiso.permitido) {
      this.aviso.set({ tono: 'warning', titulo: 'Cambio no permitido', texto: permiso.motivo ?? '' });
      return;
    }
    await this.escribir(
      {
        titulo: 'Cambiar rol',
        filas: [
          { etiqueta: 'Perfil', valor: p.alias ?? p.id },
          { etiqueta: 'Cambio', valor: `${ETIQUETA_ROL[p.rol]} → ${ETIQUETA_ROL[nuevo]}` },
        ],
        aviso: 'El rol decide qué puede leer y decidir esa cuenta. La RLS lo aplica en su próxima consulta.',
      },
      () => this.servicio.cambiarRol(p.id, nuevo),
      `Rol actualizado a ${ETIQUETA_ROL[nuevo]}.`,
    );
    this.rolPendiente.update((actual) => {
      const { [p.id]: _descartado, ...resto } = actual;
      return resto;
    });
  }

  protected async publicar(borrador: PerfilEjecucionAdmin): Promise<void> {
    const vigente = this.perfilesEjecucion().find((p) => p.estado === 'vigente') ?? null;
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: `Publicar ${borrador.clave}`,
      filas: [
        { etiqueta: 'Se retira', valor: vigente?.clave ?? 'ningún perfil vigente' },
        { etiqueta: 'Queda vigente', valor: borrador.clave },
      ],
      aviso:
        'Son dos operaciones separadas y NO atómicas: primero se retira el perfil vigente y después se publica el borrador. Si la segunda falla, no quedará ningún perfil vigente y el worker no tomará análisis nuevos hasta que publiques de nuevo.',
      textoConfirmar: 'Publicar',
      peligro: true,
    });
    if (!confirmado) return;
    this.ocupado.set(true);
    try {
      await this.servicio.publicarPerfil(borrador.id, vigente?.id ?? null);
      this.exito(`${borrador.clave} es ahora el perfil vigente.`);
    } catch (e) {
      const traducido = traducirErrorAdmin(e);
      const error = e instanceof ErrorAdmin ? e : new ErrorAdmin(traducido.codigo, traducido.mensaje);
      const sinVigente = error.paso === 'publicar' && !!vigente;
      this.aviso.set({
        tono: 'danger',
        titulo: sinVigente ? 'No quedó ningún perfil vigente' : 'No se publicó el perfil',
        texto: sinVigente
          ? `Se retiró ${vigente?.clave} pero la publicación de ${borrador.clave} falló: ${error.message} (${error.codigo}). Publica de nuevo un borrador cuanto antes.`
          : `${error.message} (${error.codigo})`,
      });
      this.anunciador.announce(error.message, 'assertive');
    } finally {
      this.ocupado.set(false);
      await this.cargar('perfiles');
    }
  }

  protected async retirar(borrador: PerfilEjecucionAdmin): Promise<void> {
    await this.escribir(
      { titulo: `Retirar el borrador ${borrador.clave}`, aviso: 'Retirado es terminal: el borrador no podrá publicarse después.' },
      () => this.servicio.retirarPerfil(borrador.id),
      `${borrador.clave} quedó retirado.`,
    );
  }

  private async escribir(
    confirmacion: { titulo: string; filas?: { etiqueta: string; valor: string }[]; aviso?: string },
    accion: () => Promise<void>,
    textoExito: string,
  ): Promise<void> {
    const confirmado = await abrirConfirmacion(this.dialog, { ...confirmacion, textoConfirmar: 'Aplicar cambio' });
    if (!confirmado) return;
    this.ocupado.set(true);
    try {
      await accion();
      this.exito(textoExito);
    } catch (e) {
      const t = e instanceof ErrorAdmin ? { codigo: e.codigo, mensaje: e.message } : traducirErrorAdmin(e);
      this.aviso.set({ tono: 'danger', titulo: 'No se aplicó el cambio', texto: `${t.mensaje} (${t.codigo})` });
      this.anunciador.announce(t.mensaje, 'assertive');
    } finally {
      this.ocupado.set(false);
      await this.cargar(this.pestana());
    }
  }

  private exito(texto: string): void {
    this.aviso.set({ tono: 'success', titulo: 'Cambio aplicado', texto });
    this.anunciador.announce(texto, 'polite');
  }

  private async cargar(pestana: Pestana): Promise<void> {
    this.cargando.set(true);
    try {
      if (pestana === 'catalogos') {
        const [infracciones, literales, reglas] = await Promise.all([this.servicio.infracciones(), this.servicio.literales(), this.servicio.reglas()]);
        this.infracciones.set(infracciones);
        this.literales.set(literales);
        this.reglas.set(reglas);
      } else if (pestana === 'roles') {
        this.perfiles.set(await this.servicio.perfilesUsuario());
      } else {
        this.perfilesEjecucion.set(await this.servicio.perfilesEjecucion());
      }
    } catch (e) {
      const t = traducirErrorAdmin(e);
      this.aviso.set({ tono: 'danger', titulo: 'No pudimos cargar la sección', texto: `${t.mensaje} (${t.codigo})` });
    } finally {
      this.cargando.set(false);
    }
  }
}
