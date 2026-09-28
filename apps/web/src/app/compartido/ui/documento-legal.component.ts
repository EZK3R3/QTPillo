import { DOCUMENT, Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePrinter } from '@ng-icons/lucide';

import { BotonComponent } from './boton.component';
import {
  fechaVigencia,
  huellaSha256,
  indiceDocumento,
  urlConAncla,
  type DocumentoLegal,
  type EstadoHuella,
} from './documento-legal.logica';
import { esClicSimple } from './encabezado-pagina.logica';
import { HashComponent } from './hash.component';
import { MarkdownSeguroComponent, slugAncla } from './markdown-seguro.component';

/**
 * Documento legal (términos, política de privacidad, derechos de autor, declaración de accesibilidad): versión,
 * vigencia, huella SHA-256 del texto exacto calculada en el navegador, «Imprimir», «Lo esencial», índice navegable y
 * el texto con `qx-markdown`. El `h1` lo pone la página con `qx-encabezado-pagina`; lo que la página proyecte (por
 * ejemplo, documentos relacionados) va al final.
 *
 * El índice no usa `href="#…"`: con `<base href="/">` el navegador lo resolvería contra la raíz del sitio. Cada
 * entrada apunta a la ruta actual con el fragmento (sirve para abrirla en otra pestaña o copiarla) y, con un clic
 * simple, desplaza hasta el título y le pasa el foco sin navegar. Sin animación si la persona pidió movimiento reducido.
 */
@Component({
  selector: 'qx-documento-legal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, BotonComponent, HashComponent, MarkdownSeguroComponent],
  viewProviders: [provideIcons({ lucidePrinter })],
  template: `
    <article class="documento" data-testid="documento-legal" [attr.data-documento]="documento().id">
      <div class="cabeza">
        <dl class="ficha">
          <div>
            <dt>Versión</dt>
            <dd data-testid="documento-version">{{ documento().version }}</dd>
          </div>
          <div>
            <dt>Vigente desde</dt>
            <dd data-testid="documento-vigente-desde">
              <time [attr.datetime]="documento().vigenteDesde">{{ vigencia() }}</time>
            </dd>
          </div>
          <div>
            <dt>Huella del documento</dt>
            <dd data-testid="documento-huella" [attr.data-estado]="estadoHuella()">
              @if (huella(); as valor) {
                <qx-hash [valor]="valor" etiqueta="huella del documento" />
                <span class="huella-completa">{{ valor }}</span>
              } @else if (estadoHuella() === 'calculando') {
                Calculando…
              } @else {
                No disponible en este navegador
              }
            </dd>
          </div>
        </dl>
        <qx-boton variante="secundaria" testid="btn-imprimir" (pulsado)="imprimir()">
          <ng-icon name="lucidePrinter" size="24" strokeWidth="1.5" aria-hidden="true" />
          Imprimir
        </qx-boton>
      </div>
      <p class="nota">La huella (SHA-256) identifica este texto exacto: si cambiara una sola letra, la huella sería otra.</p>

      <section class="esencial" [attr.aria-labelledby]="prefijo() + '--esencial'" data-testid="documento-esencial">
        <h2 [id]="prefijo() + '--esencial'">Lo esencial</h2>
        <ul>
          @for (frase of documento().esencial; track $index) {
            <li>{{ frase }}</li>
          }
        </ul>
      </section>

      @if (enlacesIndice().length > 0) {
        <section class="indice" [attr.aria-labelledby]="prefijo() + '--indice'" data-testid="documento-indice">
          <h2 [id]="prefijo() + '--indice'">En este documento</h2>
          <ol>
            @for (entrada of enlacesIndice(); track entrada.id) {
              <li>
                <a [href]="entrada.href" [attr.data-testid]="'indice-' + entrada.id" (click)="irA($event, entrada.id)">{{ entrada.texto }}</a>
              </li>
            }
          </ol>
        </section>
      }

      <div class="texto" data-testid="documento-texto">
        <qx-markdown [contenido]="documento().contenido" [prefijoAnclas]="documento().id" />
      </div>
      <ng-content />
    </article>
  `,
  styles: `
    :host { display: block; }
    .documento { display: grid; gap: var(--qx-space-5); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--qx-space-4); }
    .ficha { display: grid; gap: var(--qx-space-2); margin: 0; }
    .ficha div { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--qx-space-2); }
    dt { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    dd { margin: 0; color: var(--qx-text-body); }
    .huella-completa { display: none; font-family: var(--qx-font-mono); overflow-wrap: anywhere; }
    .nota { margin: 0; max-width: 65ch; color: var(--qx-text-muted); }
    .esencial { padding: var(--qx-space-4) var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    h2 { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    ul, ol { margin: 0; padding-left: var(--qx-space-5); color: var(--qx-text-body); }
    .esencial li + li { margin-top: var(--qx-space-2); }
    .indice a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
    .texto { max-width: 70ch; }
    @media print {
      qx-boton, qx-hash { display: none; }
      .huella-completa { display: inline; }
      .esencial { background: none; }
    }
  `,
})
export class DocumentoLegalComponent {
  private readonly pagina = inject(DOCUMENT);
  private readonly location = inject(Location);

  readonly documento = input.required<DocumentoLegal>();

  /** Prefijo de los ids propios del componente; `--` no aparece en las anclas de los títulos, así que no chocan. */
  protected readonly prefijo = computed(() => slugAncla(this.documento().id));
  protected readonly vigencia = computed(() => fechaVigencia(this.documento().vigenteDesde));
  protected readonly enlacesIndice = computed(() => {
    const ruta = this.location.path();
    return indiceDocumento(this.documento()).map((entrada) => ({
      ...entrada,
      href: this.location.prepareExternalUrl(urlConAncla(ruta, entrada.id)),
    }));
  });

  protected readonly huella = signal<string | null>(null);
  protected readonly estadoHuella = signal<EstadoHuella>('calculando');

  constructor() {
    effect((alLimpiar) => {
      const texto = this.documento().contenido;
      let vigente = true;
      alLimpiar(() => (vigente = false));
      this.huella.set(null);
      this.estadoHuella.set('calculando');
      huellaSha256(texto).then(
        (valor) => {
          if (!vigente) return;
          this.huella.set(valor);
          this.estadoHuella.set(valor ? 'lista' : 'no_disponible');
        },
        () => {
          if (vigente) this.estadoHuella.set('no_disponible');
        },
      );
    });
  }

  protected imprimir(): void {
    this.pagina.defaultView?.print();
  }

  /** Clic simple en el índice: desplaza hasta el título y le pasa el foco, sin navegar ni tocar el historial. */
  protected irA(evento: MouseEvent, id: string): void {
    if (!esClicSimple(evento)) return;
    const destino = this.pagina.getElementById(id);
    if (!destino) return;
    evento.preventDefault();
    destino.scrollIntoView?.({ behavior: this.movimientoReducido() ? 'auto' : 'smooth', block: 'start' });
    destino.focus({ preventScroll: true });
  }

  private movimientoReducido(): boolean {
    const vista = this.pagina.defaultView;
    return (
      this.pagina.documentElement.dataset['movimiento'] === 'reducido' ||
      Boolean(vista?.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );
  }
}
