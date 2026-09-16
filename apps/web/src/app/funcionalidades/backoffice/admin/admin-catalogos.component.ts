import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { AdminService, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/**
 * Catálogos: infracciones (`vigente`, `verificado`), literales y reglas de pico y placa (`verificado`).
 * Cada conmutador pide confirmación y hace un UPDATE del campo editado; los expedientes ya
 * decididos conservan su referencia.
 */
@Component({
  selector: 'qx-admin-catalogos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent],
  template: `
    <qx-seccion-admin
      ruta="catalogos"
      titulo="Catálogos"
      descripcion="Vigencia y verificación de infracciones, literales y reglas de pico y placa. Un cambio afecta a las decisiones futuras; los expedientes ya decididos conservan su referencia."
      frase="Muestra las infracciones, los literales y las reglas de pico y placa con sus marcas de vigencia y verificación."
      [cargando]="cargando()"
      [vacio]="vacio()"
    >
      @if (aviso(); as a) {
        <qx-aviso cabecera [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
      }

      <h3>Infracciones</h3>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-infracciones">
          <thead>
            <tr><th scope="col">Código</th><th scope="col">Descripción</th><th scope="col">Categoría</th><th scope="col">Vigente</th><th scope="col">Verificado</th></tr>
          </thead>
          <tbody>
            @for (i of infracciones(); track i.codigo) {
              <tr>
                <td class="mono">{{ i.codigo }}</td>
                <td>{{ i.descripcion }}</td>
                <td>{{ i.categoria }}</td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="i.vigente" [attr.aria-label]="'Vigente ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfraccion(i, 'vigente')">
                    {{ i.vigente ? 'Sí' : 'No' }}
                  </button>
                </td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="i.verificado" [attr.aria-label]="'Verificado ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfraccion(i, 'verificado')">
                    {{ i.verificado ? 'Sí' : 'No' }}
                  </button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <h3>Literales</h3>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-literales">
          <thead>
            <tr><th scope="col">Código</th><th scope="col">Literal</th><th scope="col">Descripción</th><th scope="col">Verificado</th></tr>
          </thead>
          <tbody>
            @for (l of literales(); track l.codigo_infraccion + l.literal) {
              <tr>
                <td class="mono">{{ l.codigo_infraccion }}</td>
                <td class="mono">{{ l.literal }}</td>
                <td>{{ l.descripcion }}</td>
                <td>
                  <button
                    type="button"
                    role="switch"
                    [attr.aria-checked]="l.verificado"
                    [attr.aria-label]="'Verificado ' + l.codigo_infraccion + ' literal ' + l.literal"
                    [disabled]="ocupado()"
                    (click)="alternarLiteral(l)"
                  >
                    {{ l.verificado ? 'Sí' : 'No' }}
                  </button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <h3>Reglas de pico y placa</h3>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-reglas">
          <thead>
            <tr>
              <th scope="col">Ciudad</th><th scope="col">Vehículo</th><th scope="col">Día</th><th scope="col">Dígitos</th><th scope="col">Horario</th><th scope="col">Vigencia</th><th scope="col">Verificado</th>
            </tr>
          </thead>
          <tbody>
            @for (r of reglas(); track r.id) {
              <tr>
                <td>{{ r.ciudad }}</td>
                <td>{{ r.tipoVehiculo }}</td>
                <td>{{ dia(r.diaSemana) }}</td>
                <td class="mono">{{ r.digitos.join(', ') || '—' }} ({{ r.posicionDigito }})</td>
                <td class="mono">{{ r.horaInicio.slice(0, 5) }}–{{ r.horaFin.slice(0, 5) }}</td>
                <td>{{ r.vigenteDesde }} → {{ r.vigenteHasta ?? 'abierta' }}</td>
                <td>
                  <button
                    type="button"
                    role="switch"
                    [attr.aria-checked]="r.verificado"
                    [attr.aria-label]="'Verificada la regla de ' + r.ciudad + ' ' + dia(r.diaSemana)"
                    [disabled]="ocupado()"
                    (click)="alternarRegla(r)"
                  >
                    {{ r.verificado ? 'Sí' : 'No' }}
                  </button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </qx-seccion-admin>
  `,
})
export class AdminCatalogosComponent {
  private readonly servicio = inject(AdminService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly infracciones = signal<InfraccionAdmin[]>([]);
  protected readonly literales = signal<LiteralAdmin[]>([]);
  protected readonly reglas = signal<ReglaAdmin[]>([]);
  protected readonly vacio = computed(() => !this.cargando() && this.infracciones().length + this.literales().length + this.reglas().length === 0);

  constructor() {
    void this.cargar();
  }

  protected dia(n: number): string {
    return DIAS[n] ?? String(n);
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

  private async escribir(confirmacion: { titulo: string; filas?: { etiqueta: string; valor: string }[]; aviso?: string }, accion: () => Promise<void>, textoExito: string): Promise<void> {
    const confirmado = await this.escritura.confirmar(confirmacion);
    if (!confirmado) return;
    this.ocupado.set(true);
    try {
      await accion();
      this.aviso.set(this.escritura.exito(textoExito));
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e));
    } finally {
      this.ocupado.set(false);
      await this.cargar();
    }
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const [infracciones, literales, reglas] = await Promise.all([this.servicio.infracciones(), this.servicio.literales(), this.servicio.reglas()]);
      this.infracciones.set(infracciones);
      this.literales.set(literales);
      this.reglas.set(reglas);
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar los catálogos'));
    } finally {
      this.cargando.set(false);
    }
  }
}
