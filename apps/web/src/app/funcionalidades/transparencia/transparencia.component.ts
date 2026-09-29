import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideFileText, lucideInfo, lucideShieldCheck } from '@ng-icons/lucide';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { CifrasPublicasComponent } from './cifras-publicas.component';
import { traducirErrorTransparencia, type ErrorTransparencia } from '../../compartido/cifras/cifras.logica';
import { DatosAbiertosComponent } from './datos-abiertos.component';
import { ErrorCifras, EstadisticasPublicasService } from '../../compartido/cifras/estadisticas-publicas.service';

interface Documento {
  readonly ruta: string;
  readonly etiqueta: string;
  readonly detalle: string;
  readonly testid: string;
  readonly fragmento?: string;
}

/** Documentos vigentes que rigen el piloto, con su página. */
const DOCUMENTOS: readonly Documento[] = [
  { ruta: '/terminos', etiqueta: 'Términos y condiciones', detalle: 'Las reglas para usar QTPillo.', testid: 'doc-terminos' },
  { ruta: '/privacidad/politica', etiqueta: 'Política de privacidad y tratamiento de datos', detalle: 'Qué datos tratamos, para qué y tus derechos.', testid: 'doc-politica' },
  { ruta: '/derechos-de-autor', etiqueta: 'Derechos de autor', detalle: 'Quién es dueño de qué y qué puedes reutilizar.', testid: 'doc-derechos-autor' },
  {
    ruta: '/infracciones/transparencia',
    fragmento: 'titulo-datos',
    etiqueta: 'Aviso de privacidad vigente',
    detalle: 'El aviso que aceptas antes de enviar tu primer reporte.',
    testid: 'doc-aviso',
  },
  { ruta: '/accesibilidad', etiqueta: 'Declaración de accesibilidad', detalle: 'Cómo cumplimos las pautas de accesibilidad y cómo pedir ayuda.', testid: 'doc-accesibilidad' },
];

/**
 * `/transparencia` (portal y `todo`, sin sesión): hub público del piloto. «QTPillo en cifras» (`estadisticas_publicas.v1`
 * con supresión por privacidad), «Datos abiertos» (CSV y JSON generados en el navegador), «Así cuidamos tu reporte»
 * (enlaces a la explicación y a la guía de uso), «Documentos» (términos, política, derechos de autor, aviso vigente y
 * declaración de accesibilidad) y «Cómo medimos» (la medición de uso es opcional y se retira en el Centro de privacidad).
 * Móvil primero, sin ECharts. Las cifras se leen una vez; los datos abiertos reutilizan esa lectura.
 */
@Component({
  selector: 'qx-transparencia-publica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, EncabezadoPaginaComponent, CifrasPublicasComponent, DatosAbiertosComponent],
  viewProviders: [provideIcons({ lucideChevronRight, lucideFileText, lucideInfo, lucideShieldCheck })],
  template: `
    <div class="qx-container-narrow transparencia" data-testid="pantalla-transparencia">
      <qx-encabezado-pagina
        titulo="Transparencia"
        bajada="Cifras públicas del piloto, datos abiertos y los documentos que lo rigen, sin datos personales."
      />

      <section aria-labelledby="titulo-cifras" data-testid="seccion-cifras">
        <h2 id="titulo-cifras">QTPillo en cifras</h2>
        <qx-cifras-publicas [datos]="datos()" [cargando]="cargando()" [error]="error()" (reintentar)="cargar()" />
      </section>

      <section aria-labelledby="titulo-datos-abiertos" data-testid="seccion-datos-abiertos">
        <h2 id="titulo-datos-abiertos">Datos abiertos</h2>
        <qx-datos-abiertos [datos]="datos()" />
      </section>

      <section aria-labelledby="titulo-cuidado" data-testid="seccion-cuidado">
        <h2 id="titulo-cuidado">Así cuidamos tu reporte</h2>
        <p>
          Guardamos tu foto con una huella que permite comprobar que nadie la cambió, la analizamos y ninguna infracción se aprueba sin que
          una persona la revise. La inteligencia artificial no aprueba ni sanciona.
        </p>
        <ul class="enlaces">
          <li>
            <a routerLink="/infracciones/transparencia" data-testid="lnk-asi-cuidamos">
              <ng-icon name="lucideShieldCheck" size="20" strokeWidth="1.5" aria-hidden="true" />
              <span>Qué pasa con tu foto, paso a paso</span>
              <ng-icon class="flecha" name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
            </a>
          </li>
          <li>
            <a routerLink="/como-funciona" data-testid="lnk-como-funciona">
              <ng-icon name="lucideInfo" size="20" strokeWidth="1.5" aria-hidden="true" />
              <span>Cómo funciona QTPillo</span>
              <ng-icon class="flecha" name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>

      <section aria-labelledby="titulo-documentos" data-testid="seccion-documentos">
        <h2 id="titulo-documentos">Documentos</h2>
        <ul class="enlaces">
          @for (d of documentos; track d.testid) {
            <li>
              <a [routerLink]="d.ruta" [fragment]="d.fragmento" [attr.data-testid]="d.testid">
                <ng-icon name="lucideFileText" size="20" strokeWidth="1.5" aria-hidden="true" />
                <span class="texto">
                  <span class="etiqueta">{{ d.etiqueta }}</span>
                  <span class="detalle">{{ d.detalle }}</span>
                </span>
                <ng-icon class="flecha" name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
              </a>
            </li>
          }
        </ul>
      </section>

      <section aria-labelledby="titulo-como-medimos" data-testid="seccion-como-medimos">
        <h2 id="titulo-como-medimos">Cómo medimos</h2>
        <p>
          Solo si lo permites, QTPillo cuenta de forma anónima qué pantallas se usan, en qué paso del reporte se detiene la gente, qué errores
          aparecen y qué tan rápido carga la aplicación. Esos registros no llevan tu dirección IP ni identificadores tuyos, de tus reportes o de
          tus expedientes, y se borran a los 90 días. La medición viene apagada y puedes retirar el permiso cuando quieras.
        </p>
        <a class="accion" routerLink="/privacidad" data-testid="lnk-centro-privacidad">Revisa o cambia tu decisión en el Centro de privacidad</a>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .transparencia { display: flex; flex-direction: column; gap: var(--qx-space-7); }
    section { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    h2, p { margin: 0; }
    p { max-width: 65ch; }
    .enlaces { display: grid; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .enlaces a {
      display: flex; align-items: center; gap: var(--qx-space-3); min-block-size: var(--qx-tap-min); padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); color: var(--qx-text-link); text-decoration: none;
    }
    .enlaces a:hover { background: var(--qx-bg-subtle); }
    .texto { display: flex; flex-direction: column; flex: 1; }
    .etiqueta { font-weight: var(--qx-weight-bold); }
    .detalle { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .flecha { margin-inline-start: auto; }
    .accion { display: inline-flex; align-items: center; min-block-size: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class TransparenciaPublicaComponent {
  private readonly servicio = inject(EstadisticasPublicasService);

  protected readonly documentos = DOCUMENTOS;
  protected readonly datos = signal<EstadisticasPublicasV1 | null>(null);
  protected readonly cargando = signal(true);
  protected readonly error = signal<ErrorTransparencia | null>(null);

  constructor() {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.datos.set(await this.servicio.cargar());
    } catch (e) {
      this.datos.set(null);
      this.error.set(e instanceof ErrorCifras ? { codigo: e.codigo, mensaje: e.message } : traducirErrorTransparencia(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
