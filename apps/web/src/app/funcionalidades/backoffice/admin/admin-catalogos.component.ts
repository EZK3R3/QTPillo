import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { HashComponent } from '../../../compartido/ui/hash.component';
import { AdminService, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import {
  construirPublicacionCorpus,
  crearCambioInfraccion,
  crearCambioLiteral,
  diffPublicacion,
  estadoInfraccion,
  estadoLiteral,
  resumirPublicacion,
  validarFilaCorpus,
  type BorradorCorpus,
  type CambioCorpus,
  type FilaDiff,
} from './catalogos.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/** Máximo de literales visibles al abrir; el resto se alcanza con el control «Mostrar todos». */
const MAX_LITERALES_VISIBLES = 5;

/** Máximo de reglas de pico y placa visibles al abrir; el resto, con el control «Mostrar todos». */
const MAX_REGLAS_VISIBLES = 5;

interface RevisionCorpus {
  readonly cambios: readonly CambioCorpus[];
  readonly errores: readonly string[];
  readonly filas: readonly FilaDiff[];
}

const claveLiteral = (l: Pick<LiteralAdmin, 'codigo_infraccion' | 'literal'>): string => `${l.codigo_infraccion}/${l.literal}`;

/**
 * Catálogos: infracciones, literales y reglas de pico y placa. El corpus CNT se edita como borrador
 * local (descripción, cita, vigencia y verificación), se revisa en un diff determinista y se publica
 * con UNA llamada a `publicar_corpus_cnt`, que es atómica y auditada (lote 75). La vigencia se retira
 * sin borrar. Las reglas de pico y placa quedan fuera del lote y siguen su flujo por fila.
 */
@Component({
  selector: 'qx-admin-catalogos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent, HashComponent],
  template: `
    <qx-seccion-admin
      ruta="catalogos"
      titulo="Catálogos"
      descripcion="Vigencia, verificación y procedencia del corpus CNT (infracciones y literales) y reglas de pico y placa. Los cambios del corpus se preparan como borrador y se publican todos juntos."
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
            <tr><th scope="col">Código</th><th scope="col">Descripción</th><th scope="col">Fuente normativa</th><th scope="col">Vigente</th><th scope="col">Verificado</th><th scope="col">Procedencia</th></tr>
          </thead>
          <tbody>
            @for (i of infracciones(); track i.codigo) {
              <tr>
                <td class="mono">{{ i.codigo }}</td>
                <td>
                  <input [value]="bInfra(i.codigo).descripcion" [disabled]="ocupado()" [attr.aria-label]="'Descripción ' + i.codigo" [attr.data-testid]="'descripcion-infraccion-' + i.codigo" (input)="editarInfra(i.codigo, 'descripcion', valor($event))" />
                </td>
                <td>
                  <input [value]="bInfra(i.codigo).fuenteNormativa" [disabled]="ocupado()" [attr.aria-label]="'Fuente normativa ' + i.codigo" [attr.data-testid]="'fuente-infraccion-' + i.codigo" (input)="editarInfra(i.codigo, 'fuenteNormativa', valor($event))" />
                </td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="bInfra(i.codigo).vigente" [attr.aria-label]="'Vigente ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfra(i.codigo, 'vigente')">
                    {{ bInfra(i.codigo).vigente ? 'Sí' : 'No' }}
                  </button>
                </td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="bInfra(i.codigo).verificado" [attr.aria-label]="'Verificado ' + i.codigo" [disabled]="ocupado()" (click)="alternarInfra(i.codigo, 'verificado')">
                    {{ bInfra(i.codigo).verificado ? 'Sí' : 'No' }}
                  </button>
                </td>
                <td [attr.data-testid]="'procedencia-infraccion-' + i.codigo">
                  @if (i.verificado_por && i.verificado_en) {
                    <span>{{ i.verificado_por.slice(0, 8) }} · {{ fecha(i.verificado_en) }}</span>
                    @if (i.verificacion_huella) {
                      <qx-hash [valor]="i.verificacion_huella" etiqueta="huella de verificación" [copiable]="false" />
                    }
                  } @else {
                    <span class="nota">Pendiente de verificación</span>
                  }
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
            <tr><th scope="col">Código</th><th scope="col">Literal</th><th scope="col">Descripción</th><th scope="col">Fuente normativa</th><th scope="col">Vigente</th><th scope="col">Verificado</th><th scope="col">Procedencia</th></tr>
          </thead>
          <tbody>
            @for (l of literalesVisibles(); track claveDe(l)) {
              <tr>
                <td class="mono">{{ l.codigo_infraccion }}</td>
                <td class="mono">{{ l.literal }}</td>
                <td>
                  <input [value]="bLiteral(l).descripcion" [disabled]="ocupado()" [attr.aria-label]="'Descripción ' + l.codigo_infraccion + ' literal ' + l.literal" [attr.data-testid]="'descripcion-literal-' + l.codigo_infraccion + '-' + l.literal" (input)="editarLiteral(l, 'descripcion', valor($event))" />
                </td>
                <td>
                  <input [value]="bLiteral(l).fuenteNormativa" [disabled]="ocupado()" [attr.aria-label]="'Fuente normativa ' + l.codigo_infraccion + ' literal ' + l.literal" [attr.data-testid]="'fuente-literal-' + l.codigo_infraccion + '-' + l.literal" (input)="editarLiteral(l, 'fuenteNormativa', valor($event))" />
                </td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="bLiteral(l).vigente" [attr.aria-label]="'Vigente ' + l.codigo_infraccion + ' literal ' + l.literal" [disabled]="ocupado()" (click)="alternarLiteral(l, 'vigente')">
                    {{ bLiteral(l).vigente ? 'Sí' : 'No' }}
                  </button>
                </td>
                <td>
                  <button type="button" role="switch" [attr.aria-checked]="bLiteral(l).verificado" [attr.aria-label]="'Verificado ' + l.codigo_infraccion + ' literal ' + l.literal" [disabled]="ocupado()" (click)="alternarLiteral(l, 'verificado')">
                    {{ bLiteral(l).verificado ? 'Sí' : 'No' }}
                  </button>
                </td>
                <td [attr.data-testid]="'procedencia-literal-' + l.codigo_infraccion + '-' + l.literal">
                  @if (l.verificado_por && l.verificado_en) {
                    <span>{{ l.verificado_por.slice(0, 8) }} · {{ fecha(l.verificado_en) }}</span>
                    @if (l.verificacion_huella) {
                      <qx-hash [valor]="l.verificacion_huella" etiqueta="huella de verificación" [copiable]="false" />
                    }
                  } @else {
                    <span class="nota">Pendiente de verificación</span>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (literales().length > maxLiteralesVisibles) {
        <div class="paginacion">
          <button type="button" data-testid="btn-expandir-literales" (click)="literalesExpandidos.set(!literalesExpandidos())">
            {{ literalesExpandidos() ? 'Mostrar menos' : 'Mostrar todos (' + literales().length + ')' }}
          </button>
        </div>
      }

      <section class="publicacion">
        <h3>Publicación del corpus</h3>
        <p class="nota">Los cambios del corpus no viajan hasta que revisás y confirmás. La publicación es atómica: o se aplica todo el lote o nada.</p>
        <div class="botones">
          <qx-boton variante="secundaria" testid="btn-revisar-corpus" [deshabilitado]="ocupado()" (pulsado)="revisar()">Revisar cambios</qx-boton>
          <qx-boton testid="btn-publicar-corpus" [deshabilitado]="!puedePublicar()" [ocupado]="ocupado()" (pulsado)="publicar()">Publicar corpus</qx-boton>
        </div>

        @if (revision(); as r) {
          @if (r.errores.length) {
            <ul class="errores" data-testid="errores-corpus">
              @for (e of r.errores; track e) {
                <li>{{ e }}</li>
              }
            </ul>
          } @else if (r.filas.length === 0) {
            <qx-aviso tono="info" titulo="Sin cambios" testid="diff-sin-cambios">No hay diferencias frente al estado publicado.</qx-aviso>
          } @else {
            <div class="envoltura">
              <table class="tabla" data-testid="diff-corpus">
                <caption class="qx-visually-hidden">Diferencias a publicar en el corpus CNT</caption>
                <thead>
                  <tr><th scope="col">Objeto</th><th scope="col">Clave</th><th scope="col">Campo</th><th scope="col">Antes</th><th scope="col">Después</th></tr>
                </thead>
                <tbody>
                  @for (f of r.filas; track f.objeto + f.clave + f.campo) {
                    <tr>
                      <td>{{ f.objeto }}</td>
                      <td class="mono">{{ f.clave }}</td>
                      <td>{{ f.campo }}</td>
                      <td>{{ f.antes }}</td>
                      <td>{{ f.despues }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      </section>

      <h3>Reglas de pico y placa</h3>
      <p class="nota">Las reglas de pico y placa quedan fuera del lote del corpus y conservan su flujo por fila.</p>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-reglas">
          <thead>
            <tr>
              <th scope="col">Ciudad</th><th scope="col">Vehículo</th><th scope="col">Día</th><th scope="col">Dígitos</th><th scope="col">Horario</th><th scope="col">Vigencia</th><th scope="col">Verificado</th>
            </tr>
          </thead>
          <tbody>
            @for (r of reglasVisibles(); track r.id) {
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
      @if (reglas().length > maxReglasVisibles) {
        <div class="paginacion">
          <button type="button" data-testid="btn-expandir-reglas" (click)="reglasExpandidas.set(!reglasExpandidas())">
            {{ reglasExpandidas() ? 'Mostrar menos' : 'Mostrar todos (' + reglas().length + ')' }}
          </button>
        </div>
      }
    </qx-seccion-admin>
  `,
  styles: `
    input {
      min-height: var(--qx-tap-min); width: 100%; padding: var(--qx-space-2); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); font: inherit;
    }
    .publicacion { display: grid; gap: var(--qx-space-3); margin-block: var(--qx-space-4); }
    .botones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .errores { margin: 0; padding-inline-start: var(--qx-space-4); color: var(--qx-danger); }
    .nota { color: var(--qx-text-muted); }
    @media (max-width: 767.98px) { .tabla input { min-width: 12rem; } }
  `,
})
export class AdminCatalogosComponent {
  private readonly servicio = inject(AdminService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly fecha = formatearFechaHora;
  protected readonly claveDe = claveLiteral;
  protected readonly maxLiteralesVisibles = MAX_LITERALES_VISIBLES;
  protected readonly maxReglasVisibles = MAX_REGLAS_VISIBLES;

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly infracciones = signal<InfraccionAdmin[]>([]);
  protected readonly literales = signal<LiteralAdmin[]>([]);
  protected readonly literalesExpandidos = signal(false);
  /** Ventana visible de literales: los cinco primeros, o todos al expandir. No filtra el array fuente. */
  protected readonly literalesVisibles = computed(() => (this.literalesExpandidos() ? this.literales() : this.literales().slice(0, MAX_LITERALES_VISIBLES)));
  protected readonly reglas = signal<ReglaAdmin[]>([]);
  protected readonly reglasExpandidas = signal(false);
  /** Ventana visible de reglas: las cinco primeras, o todas al expandir. No filtra el array fuente. */
  protected readonly reglasVisibles = computed(() => (this.reglasExpandidas() ? this.reglas() : this.reglas().slice(0, MAX_REGLAS_VISIBLES)));
  protected readonly borradoresInfraccion = signal<Record<string, BorradorCorpus>>({});
  protected readonly borradoresLiteral = signal<Record<string, BorradorCorpus>>({});
  protected readonly revision = signal<RevisionCorpus | null>(null);

  protected readonly vacio = computed(() => !this.cargando() && this.infracciones().length + this.literales().length + this.reglas().length === 0);
  protected readonly puedePublicar = computed(() => {
    const r = this.revision();
    return !this.ocupado() && r !== null && r.errores.length === 0 && r.cambios.length > 0;
  });

  constructor() {
    void this.cargar();
  }

  protected dia(n: number): string {
    return DIAS[n] ?? String(n);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected bInfra(codigo: string): BorradorCorpus {
    return this.borradoresInfraccion()[codigo] ?? { descripcion: '', fuenteNormativa: '', vigente: true, verificado: false };
  }

  protected bLiteral(l: LiteralAdmin): BorradorCorpus {
    return this.borradoresLiteral()[claveLiteral(l)] ?? { descripcion: '', fuenteNormativa: '', vigente: true, verificado: false };
  }

  protected editarInfra(codigo: string, campo: 'descripcion' | 'fuenteNormativa', texto: string): void {
    const actual = this.bInfra(codigo);
    this.borradoresInfraccion.update((m) => ({ ...m, [codigo]: { ...actual, [campo]: texto } }));
    this.revision.set(null);
  }

  protected alternarInfra(codigo: string, campo: 'vigente' | 'verificado'): void {
    const actual = this.bInfra(codigo);
    this.borradoresInfraccion.update((m) => ({ ...m, [codigo]: { ...actual, [campo]: !actual[campo] } }));
    this.revision.set(null);
  }

  protected editarLiteral(l: LiteralAdmin, campo: 'descripcion' | 'fuenteNormativa', texto: string): void {
    const clave = claveLiteral(l);
    const actual = this.bLiteral(l);
    this.borradoresLiteral.update((m) => ({ ...m, [clave]: { ...actual, [campo]: texto } }));
    this.revision.set(null);
  }

  protected alternarLiteral(l: LiteralAdmin, campo: 'vigente' | 'verificado'): void {
    const clave = claveLiteral(l);
    const actual = this.bLiteral(l);
    this.borradoresLiteral.update((m) => ({ ...m, [clave]: { ...actual, [campo]: !actual[campo] } }));
    this.revision.set(null);
  }

  /** Construye el lote ordenado, sin no-ops, con esperado/nuevo exactos; nada viaja a la base. */
  protected revisar(): void {
    const cambios: CambioCorpus[] = [];
    const errores: string[] = [];
    for (const i of this.infracciones()) {
      const borrador = this.bInfra(i.codigo);
      errores.push(...validarFilaCorpus(borrador).map((e) => `${i.codigo}: ${e}`));
      const cambio = crearCambioInfraccion(i.codigo, estadoInfraccion(i), borrador);
      if (cambio) cambios.push(cambio);
    }
    for (const l of this.literales()) {
      const borrador = this.bLiteral(l);
      errores.push(...validarFilaCorpus(borrador).map((e) => `${l.codigo_infraccion} ${l.literal}: ${e}`));
      const cambio = crearCambioLiteral(l.codigo_infraccion, l.literal, estadoLiteral(l), borrador);
      if (cambio) cambios.push(cambio);
    }
    const ordenados = construirPublicacionCorpus(cambios);
    this.revision.set({ cambios: ordenados, errores, filas: diffPublicacion(ordenados) });
  }

  protected async publicar(): Promise<void> {
    const r = this.revision();
    if (!this.puedePublicar() || !r) return;
    const resumen = resumirPublicacion(r.cambios);
    const confirmado = await this.escritura.confirmar({
      titulo: 'Publicar cambios del corpus CNT',
      filas: [
        { etiqueta: 'Infracciones', valor: String(resumen.infracciones) },
        { etiqueta: 'Literales', valor: String(resumen.literales) },
        { etiqueta: 'Verificaciones', valor: String(resumen.verificaciones) },
        { etiqueta: 'Retiros', valor: String(resumen.retiros) },
      ],
      aviso: 'Una sola publicación atómica y auditada: se aplica todo el lote o nada.',
      textoConfirmar: 'Publicar',
      peligro: true,
    });
    if (!confirmado) return;
    this.ocupado.set(true);
    try {
      const referencia = await this.servicio.publicarCorpus(r.cambios);
      this.aviso.set(this.escritura.exito(`Publicación ${referencia} aplicada.`, 'Corpus publicado'));
      this.revision.set(null);
      await this.cargar();
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No se publicó el corpus'));
    } finally {
      this.ocupado.set(false);
    }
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
      this.borradoresInfraccion.set(Object.fromEntries(infracciones.map((i) => [i.codigo, estadoInfraccion(i)])));
      this.borradoresLiteral.set(Object.fromEntries(literales.map((l) => [claveLiteral(l), estadoLiteral(l)])));
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar los catálogos'));
    } finally {
      this.cargando.set(false);
    }
  }
}
