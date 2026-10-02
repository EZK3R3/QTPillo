import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { PlateTagComponent } from '../../../compartido/ui/plate-tag.component';
import {
  AVISO_SIMULADO,
  ETIQUETA_LIMITACION,
  MENSAJE_SIN_PLACA,
  fichaDe,
  filasCaracteristicas,
  filasComparendos,
  filasFuentes,
  filasIdentificacion,
  filasLicencia,
  filasPropietario,
  filasRegistro,
  filasRtm,
  filasSimit,
  filasSoat,
  formatearDia,
  horaConsulta,
  motivoSinSeccion,
  reincidencia,
  resultadoFuente,
  type ContextoRegistros,
  type EstadoFicha,
  type FilaDetalle,
} from './ficha-integrada.logica';

/**
 * Apartado «Registros RUNT y SIMIT» del expediente (DA-96): la ficha integrada COMPLETA del vehículo objetivo en bloques
 * —vehículo (identificación, características, registro y limitaciones), SOAT y revisión técnico-mecánica, propietario
 * con todos sus datos, licencia con la vigencia de cada categoría, SIMIT con la tabla de comparendos (los que cuentan
 * como reincidencia frente a la infracción del expediente, marcados con texto) y las fuentes consultadas con su modo y
 * resultado— y la hora de la consulta. Con el proveedor simulado, un aviso fijo lo dice. Las secciones que su fuente no
 * respondió o no tiene dicen por qué. Solo lectura: nada se guarda ni se escribe.
 */
@Component({
  selector: 'qx-registros-integrados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, PlateTagComponent],
  host: { 'data-testid': 'registros-detalle', '[attr.data-estado]': 'estado().estado', '[attr.aria-busy]': 'estado().estado === "cargando" ? "true" : null' },
  template: `
    @switch (estado().estado) {
      @case ('cargando') {
        <qx-esqueleto [lineas]="6" alto="16px" data-testid="registros-cargando" />
        <p class="qx-visually-hidden">Consultando los registros RUNT y SIMIT…</p>
      }
      @case ('no_configurada') {
        <qx-aviso tono="info" titulo="Registros no configurados" testid="registros-sin-api">{{ mensaje() }} ({{ codigo() }})</qx-aviso>
      }
      @case ('error') {
        <qx-aviso tono="warning" titulo="No pudimos consultar los registros" testid="registros-error">
          {{ mensaje() }} ({{ codigo() }})
          <button type="button" class="enlace" data-testid="btn-reintentar-registros-detalle" (click)="reintentar.emit()">Reintentar</button>
        </qx-aviso>
      }
      @case ('sin_placa') {
        <p class="nota" data-testid="registros-sin-placa">{{ sinPlaca }}. El expediente no tiene una placa legible del vehículo objetivo; la placa nunca la escribe el navegador.</p>
      }
      @case ('lista') {
        @if (ficha(); as f) {
          @if (f.simulado) {
            <qx-aviso tono="info" titulo="Datos simulados" testid="aviso-registros-simulados">{{ avisoSimulado }}</qx-aviso>
          }
          <p class="consulta" data-testid="registros-consulta">
            <span>Placa consultada</span>
            <qx-plate-tag [placa]="f.placa" [legible]="true" [enmascarar]="false" />
            <span>· consultado el {{ hora() }}</span>
          </p>

          <section class="bloque" aria-labelledby="reg-vehiculo" data-testid="registros-bloque-vehiculo">
            <h3 class="sub" id="reg-vehiculo">Vehículo</h3>
            @if (f.vehiculo; as v) {
              <div class="columnas">
                <div>
                  <h4>Identificación</h4>
                  <dl>
                    @for (fila of identificacion(); track fila.rotulo) {
                      <div><dt>{{ fila.rotulo }}</dt><dd class="mono">{{ fila.valor }}</dd></div>
                    }
                  </dl>
                </div>
                <div>
                  <h4>Características</h4>
                  <dl>
                    @for (fila of caracteristicas(); track fila.rotulo) {
                      <div><dt>{{ fila.rotulo }}</dt><dd>{{ fila.valor }}</dd></div>
                    }
                  </dl>
                </div>
                <div>
                  <h4>Registro y limitaciones</h4>
                  <dl>
                    @for (fila of registro(); track fila.rotulo) {
                      <div><dt>{{ fila.rotulo }}</dt><dd [attr.data-tono]="fila.tono ?? null">{{ fila.valor }}</dd></div>
                    }
                  </dl>
                  @if (v.registro.limitaciones.length) {
                    <ul class="limitaciones" data-testid="registros-limitaciones">
                      @for (l of v.registro.limitaciones; track $index) {
                        <li><strong>{{ etiquetaLimitacion[l.tipo] }}</strong> · {{ l.entidad }} · desde {{ dia(l.desde) }}</li>
                      }
                    </ul>
                  } @else {
                    <p class="nota">Sin limitaciones a la propiedad.</p>
                  }
                </div>
              </div>
            } @else {
              <p class="nota">{{ sinSeccion('runt_vehiculos') }}</p>
            }
          </section>

          @if (f.vehiculo; as v) {
            <section class="bloque" aria-labelledby="reg-soat-rtm" data-testid="registros-bloque-soat-rtm">
              <h3 class="sub" id="reg-soat-rtm">SOAT y revisión técnico-mecánica</h3>
              <div class="columnas">
                <div>
                  <h4>SOAT</h4>
                  <dl>
                    @for (fila of soat(); track fila.rotulo) {
                      <div><dt>{{ fila.rotulo }}</dt><dd [attr.data-tono]="fila.tono ?? null">{{ fila.valor }}</dd></div>
                    }
                  </dl>
                </div>
                <div>
                  <h4>Revisión técnico-mecánica</h4>
                  <dl>
                    @for (fila of rtm(); track fila.rotulo) {
                      <div><dt>{{ fila.rotulo }}</dt><dd [attr.data-tono]="fila.tono ?? null">{{ fila.valor }}</dd></div>
                    }
                  </dl>
                </div>
              </div>
            </section>
          }

          <section class="bloque" aria-labelledby="reg-propietario" data-testid="registros-bloque-propietario">
            <h3 class="sub" id="reg-propietario">Propietario</h3>
            @if (f.propietario) {
              <dl class="ancho">
                @for (fila of propietario(); track fila.rotulo) {
                  <div><dt>{{ fila.rotulo }}</dt><dd>{{ fila.valor }}</dd></div>
                }
              </dl>
            } @else {
              <p class="nota">{{ sinSeccion('runt_personas') }}</p>
            }
          </section>

          <section class="bloque" aria-labelledby="reg-licencia" data-testid="registros-bloque-licencia">
            <h3 class="sub" id="reg-licencia">Licencia de conducción del propietario</h3>
            @if (f.licencia; as l) {
              <dl class="ancho">
                @for (fila of licencia(); track fila.rotulo) {
                  <div><dt>{{ fila.rotulo }}</dt><dd [attr.data-tono]="fila.tono ?? null">{{ fila.valor }}</dd></div>
                }
              </dl>
              <div class="envoltura" role="region" aria-labelledby="cap-categorias" tabindex="0">
                <table data-testid="tabla-categorias">
                  <caption id="cap-categorias">Categorías de la licencia y su vigencia</caption>
                  <thead><tr><th scope="col">Categoría</th><th scope="col">Vigente hasta</th></tr></thead>
                  <tbody>
                    @for (c of l.categorias; track c.categoria) {
                      <tr><th scope="row">{{ c.categoria }}</th><td>{{ dia(c.vigente_hasta) }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              <p class="nota">Es la licencia del propietario: no identifica a quien conducía en la captura.</p>
            } @else {
              <p class="nota">{{ f.propietario?.tipo_persona === 'juridica' ? 'El propietario es una persona jurídica: no tiene licencia de conducción.' : sinSeccion('runt_licencias') }}</p>
            }
          </section>

          <section class="bloque" aria-labelledby="reg-simit" data-testid="registros-bloque-simit">
            <h3 class="sub" id="reg-simit">Estado de cuenta SIMIT</h3>
            @if (f.simit; as s) {
              <dl class="ancho">
                @for (fila of simit(); track fila.rotulo) {
                  <div><dt>{{ fila.rotulo }}</dt><dd [attr.data-tono]="fila.tono ?? null">{{ fila.valor }}</dd></div>
                }
              </dl>
              @if (reincide(); as r) {
                <p class="reincidencia" data-testid="registros-reincidencia">
                  <strong>Reincidencia:</strong> {{ r.comparendos.length === 1 ? '1 comparendo' : r.comparendos.length + ' comparendos' }} con el código {{ r.codigo }} de la infracción del
                  expediente en los 12 meses anteriores al hecho.
                </p>
              }
              @if (comparendos().length) {
                <div class="envoltura" role="region" aria-labelledby="cap-comparendos" tabindex="0">
                  <table data-testid="tabla-comparendos">
                    <caption id="cap-comparendos">Comparendos del propietario, del más reciente al más antiguo</caption>
                    <thead>
                      <tr>
                        <th scope="col">Número</th>
                        <th scope="col">Fecha</th>
                        <th scope="col">Código</th>
                        <th scope="col">Descripción</th>
                        <th scope="col">Ciudad</th>
                        <th scope="col">Estado</th>
                        <th scope="col" class="numero">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (c of comparendos(); track c.numero) {
                        <tr [attr.data-reincide]="c.reincide ? 'true' : null" data-testid="fila-comparendo">
                          <th scope="row" class="mono">{{ c.numero }}</th>
                          <td>{{ c.fecha }}</td>
                          <td>{{ c.codigo }}@if (c.reincide) {<span class="marca">Reincidencia</span>}</td>
                          <td>{{ c.descripcion }}</td>
                          <td>{{ c.ciudad }}</td>
                          <td>{{ c.estado }}</td>
                          <td class="numero">{{ c.valor }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="nota">Valores y total como los informa la fuente: QTPillo no calcula multas.</p>
              } @else {
                <p class="nota">Sin comparendos registrados.</p>
              }
            } @else {
              <p class="nota">{{ sinSeccion('simit') }}</p>
            }
          </section>

          <section class="bloque" aria-labelledby="reg-fuentes" data-testid="registros-bloque-fuentes">
            <h3 class="sub" id="reg-fuentes">Fuentes consultadas</h3>
            <div class="envoltura" role="region" aria-labelledby="cap-fuentes" tabindex="0">
              <table data-testid="tabla-fuentes">
                <caption id="cap-fuentes">Sistemas consultados, modo y resultado · consulta del {{ hora() }}</caption>
                <thead><tr><th scope="col">Sistema</th><th scope="col">Modo</th><th scope="col">Resultado</th></tr></thead>
                <tbody>
                  @for (fuente of fuentes(); track fuente.sistema) {
                    <tr><th scope="row">{{ fuente.sistema }}</th><td>{{ fuente.modo }}</td><td [attr.data-tono]="fuente.tono">{{ fuente.resultado }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        }
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    p { margin: 0; }
    .nota { color: var(--qx-text-muted); }
    .consulta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--qx-space-2); color: var(--qx-text-body); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); min-width: 0; }
    .sub { margin: 0; font-size: var(--qx-size-sm); }
    h4 { margin: 0 0 4px; color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-transform: uppercase; letter-spacing: 0.04em; }
    .columnas { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: var(--qx-space-3) var(--qx-space-4); }
    dl { display: grid; gap: 2px; margin: 0; }
    dl.ancho { grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); column-gap: var(--qx-space-4); }
    dl > div { display: grid; grid-template-columns: minmax(7rem, 40%) minmax(0, 1fr); gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); overflow-wrap: anywhere; }
    dd[data-tono='ok'], td[data-tono='ok'] { color: var(--qx-success); font-weight: var(--qx-weight-bold); }
    dd[data-tono='aviso'], td[data-tono='aviso'] { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    dd[data-tono='alarma'], td[data-tono='alarma'] { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .limitaciones { margin: 4px 0 0; padding-left: var(--qx-space-4); }
    .reincidencia { padding: 4px var(--qx-space-2); border-left: 3px solid var(--qx-warning-fill); background: var(--qx-warning-bg); color: var(--qx-text); }
    .envoltura { max-width: 100%; overflow-x: auto; border-radius: var(--qx-radius-sm); }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-xs); }
    caption { padding: 0 0 4px; color: var(--qx-text-muted); text-align: left; }
    th, td { padding: 4px var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    thead th { color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    tbody th { font-weight: var(--qx-weight-regular); }
    .numero { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr[data-reincide='true'] { background: var(--qx-warning-bg); }
    .marca { margin-left: 4px; padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    .enlace { margin-left: var(--qx-space-2); border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; font: inherit; cursor: pointer; }
    .enlace:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    @media (max-width: 767.98px) { .enlace { min-height: var(--qx-tap-min); } dl > div { grid-template-columns: minmax(0, 1fr); gap: 0; } }
  `,
})
export class RegistrosIntegradosComponent {
  readonly estado = input.required<EstadoFicha>();
  readonly contexto = input<ContextoRegistros>({ codigoInfraccion: null, recibidoEn: null });
  readonly reintentar = output();

  protected readonly avisoSimulado = AVISO_SIMULADO;
  protected readonly sinPlaca = MENSAJE_SIN_PLACA;
  protected readonly etiquetaLimitacion = ETIQUETA_LIMITACION;
  protected readonly dia = formatearDia;

  protected readonly ficha = computed(() => fichaDe(this.estado()));
  protected readonly mensaje = computed(() => {
    const e = this.estado();
    return e.estado === 'error' || e.estado === 'no_configurada' ? e.mensaje : '';
  });
  protected readonly codigo = computed(() => {
    const e = this.estado();
    return e.estado === 'error' || e.estado === 'no_configurada' ? e.codigo : '';
  });
  protected readonly hora = computed(() => {
    const f = this.ficha();
    return f ? horaConsulta(f) : '—';
  });
  private readonly vehiculo = computed(() => this.ficha()?.vehiculo ?? null);
  protected readonly identificacion = computed(() => this.filas(this.vehiculo(), filasIdentificacion));
  protected readonly caracteristicas = computed(() => this.filas(this.vehiculo(), filasCaracteristicas));
  protected readonly registro = computed(() => this.filas(this.vehiculo(), filasRegistro));
  protected readonly soat = computed(() => this.filas(this.vehiculo()?.soat ?? null, filasSoat));
  protected readonly rtm = computed(() => this.filas(this.vehiculo()?.rtm ?? null, filasRtm));
  protected readonly propietario = computed(() => this.filas(this.ficha()?.propietario ?? null, filasPropietario));
  protected readonly licencia = computed(() => this.filas(this.ficha()?.licencia ?? null, filasLicencia));
  protected readonly simit = computed(() => this.filas(this.ficha()?.simit ?? null, filasSimit));
  protected readonly reincide = computed(() => {
    const c = this.contexto();
    return reincidencia(this.ficha()?.simit ?? null, c.codigoInfraccion, c.recibidoEn);
  });
  protected readonly comparendos = computed(() => {
    const s = this.ficha()?.simit;
    return s ? filasComparendos(s, this.reincide()) : [];
  });
  protected readonly fuentes = computed(() => {
    const f = this.ficha();
    return f ? filasFuentes(f) : [];
  });

  private filas<T>(seccion: T | null, derivar: (s: T) => readonly FilaDetalle[]): readonly FilaDetalle[] {
    return seccion ? derivar(seccion) : [];
  }

  protected sinSeccion(sistema: 'runt_vehiculos' | 'runt_personas' | 'runt_licencias' | 'simit'): string {
    const f = this.ficha();
    return f ? motivoSinSeccion(resultadoFuente(f, sistema), sistema) : '';
  }
}
