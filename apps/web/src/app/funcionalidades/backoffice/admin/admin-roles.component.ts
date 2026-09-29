import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { SesionService, type RolUsuario } from '../../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { HashComponent } from '../../../compartido/ui/hash.component';
import { ETIQUETA_ROL, ROLES, puedeCambiarRol } from '../admin.logica';
import { AdminService, type PerfilUsuarioAdmin } from '../servicios/admin.service';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { TAMANO_PAGINA_ROLES } from './roles.logica';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Roles: `perfiles.rol` de cada cuenta. Nadie cambia su propio rol (otra persona administradora debe
 * hacerlo); el cambio se confirma y la RLS lo aplica en la próxima consulta de esa cuenta. Cada
 * cuenta se lee como una unidad (identidad, estado y rol/acción juntos) y la lista se pagina de 10
 * en 10 en el servidor.
 */
@Component({
  selector: 'qx-admin-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, HashComponent],
  template: `
    <qx-seccion-admin
      ruta="roles"
      titulo="Roles"
      descripcion="El rol vive en perfiles.rol y decide qué puede leer y decidir cada cuenta. Nadie cambia su propio rol."
      frase="Muestra las cuentas con su alias, si están activas y su rol; el rol decide qué puede leer y decidir cada cuenta."
      [cargando]="cargando()"
      [vacio]="!cargando() && perfiles().length === 0 && pagina() === 0"
    >
      @if (aviso(); as a) {
        <qx-aviso cabecera [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
      }
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-roles">
          <thead>
            <tr><th scope="col">Cuenta</th><th scope="col">Estado</th><th scope="col">Rol</th></tr>
          </thead>
          <tbody>
            @for (p of perfiles(); track p.id) {
              <tr>
                <td class="identidad">
                  <span class="alias">{{ p.alias ?? '—' }}</span>
                  <qx-hash [valor]="p.id" etiqueta="id del perfil" [copiable]="false" />
                </td>
                <td>
                  <span class="insignia" [class.insignia-activa]="p.activo" [class.insignia-inactiva]="!p.activo">{{ p.activo ? 'Activa' : 'Inactiva' }}</span>
                </td>
                <td class="celda-rol">
                  <label class="qx-visually-hidden" [for]="'rol-' + p.id">Rol de {{ p.alias ?? p.id }}</label>
                  <select [id]="'rol-' + p.id" [disabled]="p.id === miUid() || ocupado()" (change)="elegirRol(p.id, valor($event))">
                    @for (r of roles; track r) {
                      <option [value]="r" [selected]="(rolPendiente()[p.id] ?? p.rol) === r">{{ etiquetaRol[r] }}</option>
                    }
                  </select>
                  @if (p.id === miUid()) {
                    <span class="nota">(tú)</span>
                  }
                  @if (rolPendiente()[p.id] && rolPendiente()[p.id] !== p.rol) {
                    <button type="button" class="aplicar" [disabled]="ocupado()" (click)="aplicarRol(p)" data-testid="btn-aplicar-rol">Aplicar</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="3" class="nota">No hay más filas en esta página.</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="paginacion">
        <span class="nota">Página {{ pagina() + 1 }} · {{ tamano }} por página</span>
        <button type="button" [disabled]="pagina() === 0 || cargando()" (click)="irA(pagina() - 1)" data-testid="btn-pagina-anterior">Anterior</button>
        <button type="button" [disabled]="!hayMas() || cargando()" (click)="irA(pagina() + 1)" data-testid="btn-pagina-siguiente">Siguiente</button>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .identidad { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--qx-space-1) var(--qx-space-2); }
    .identidad .alias { font-weight: var(--qx-weight-bold); }
    .insignia {
      display: inline-block; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: 999px;
      font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); white-space: nowrap;
    }
    .insignia-activa { border-color: var(--qx-success); color: var(--qx-success); }
    .insignia-inactiva { color: var(--qx-text-muted); }
    .celda-rol { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1); }
    .paginacion button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-weight: var(--qx-weight-bold);
    }
    .paginacion button:disabled { opacity: 0.55; cursor: not-allowed; }
  `,
})
export class AdminRolesComponent {
  private readonly servicio = inject(AdminService);
  private readonly sesion = inject(SesionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly roles = ROLES;
  protected readonly etiquetaRol = ETIQUETA_ROL;
  protected readonly tamano = TAMANO_PAGINA_ROLES;
  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly perfiles = signal<PerfilUsuarioAdmin[]>([]);
  protected readonly pagina = signal(0);
  protected readonly hayMas = signal(false);
  protected readonly rolPendiente = signal<Readonly<Partial<Record<string, RolUsuario>>>>({});
  protected readonly miUid = computed(() => this.sesion.uid());

  constructor() {
    void this.cargar(0);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  protected elegirRol(id: string, rol: string): void {
    if (!(ROLES as readonly string[]).includes(rol)) return;
    this.rolPendiente.update((actual) => ({ ...actual, [id]: rol as RolUsuario }));
  }

  protected irA(pagina: number): void {
    if (pagina < 0) return;
    this.pagina.set(pagina);
    void this.cargar(pagina);
  }

  protected async aplicarRol(p: PerfilUsuarioAdmin): Promise<void> {
    const nuevo = this.rolPendiente()[p.id];
    if (!nuevo) return;
    const permiso = puedeCambiarRol(p.id, this.miUid(), p.rol, nuevo);
    if (!permiso.permitido) {
      this.aviso.set({ tono: 'warning', titulo: 'Cambio no permitido', texto: permiso.motivo ?? '' });
      return;
    }
    const confirmado = await this.escritura.confirmar({
      titulo: 'Cambiar rol',
      filas: [
        { etiqueta: 'Perfil', valor: p.alias ?? p.id },
        { etiqueta: 'Cambio', valor: `${ETIQUETA_ROL[p.rol]} → ${ETIQUETA_ROL[nuevo]}` },
      ],
      aviso: 'El rol decide qué puede leer y decidir esa cuenta. La RLS lo aplica en su próxima consulta.',
    });
    if (!confirmado) return;
    this.ocupado.set(true);
    try {
      await this.servicio.cambiarRol(p.id, nuevo);
      this.aviso.set(this.escritura.exito(`Rol actualizado a ${ETIQUETA_ROL[nuevo]}.`));
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e));
    } finally {
      this.ocupado.set(false);
      this.rolPendiente.update((actual) => {
        const { [p.id]: _descartado, ...resto } = actual;
        return resto;
      });
      await this.cargar(this.pagina());
    }
  }

  private async cargar(pagina: number): Promise<void> {
    this.cargando.set(true);
    try {
      const { filas, hayMas } = await this.servicio.paginaPerfiles(pagina);
      this.perfiles.set(filas);
      this.hayMas.set(hayMas);
    } catch (e) {
      this.perfiles.set([]);
      this.hayMas.set(false);
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar los roles'));
    } finally {
      this.cargando.set(false);
    }
  }
}
