import { DOCUMENT } from '@angular/common';
import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideLink, lucidePrinter, lucideShieldCheck, lucideShieldX } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { HashComponent } from '../../compartido/ui/hash.component';
import { QrCodigoComponent } from '../../compartido/ui/qr-codigo.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { abrirAyudaVerificacion } from './ayuda-verificacion.component';
import { CadenaPublicaComponent } from './cadena-publica.component';
import { CONTEXTO_VERIFICACION } from './contexto-verificacion';
import { DocumentoVerificacionComponent } from './documento-verificacion.component';
import { EtiquetaEnumComponent } from './etiqueta-enum.component';
import { EvidenciasPublicasComponent } from './evidencias-publicas.component';
import { VerificacionService } from './verificacion.service';
import {
  ETIQUETA_ESTADO_SELLO,
  ETIQUETA_PROVEEDOR_SELLO,
  ETIQUETA_ZONA,
  etiquetar,
  formatearDia,
  formatearDiaDeInstante,
  formatearMinuto,
  fraseIntegridad,
  urlVerificacion,
  type ResultadoVerificacion,
} from './verificacion.logica';

/**
 * `/verificar/:expediente` (y `/backoffice/verificar/:expediente`) — documento público (§8.3). Sin sesión y sin
 * datos personales: pinta solo los campos del contrato de `verificar_expediente` que pasaron el validador.
 * Resultado binario arriba; «no encontrado» no distingue «no existe» de «sin permiso». La lectura es
 * ciudadana (estado + movimientos + última actualización) y las explicaciones van en el modal
 * «¿Cómo leer esta verificación?», que no se imprime; los hashes/huellas quedan como «Referencia para
 * consultas». «Verificar otro» vuelve a la búsqueda del contexto (`CONTEXTO_VERIFICACION`); el QR y
 * «Copiar enlace» dan siempre el enlace público.
 */
@Component({
  selector: 'qx-expediente-publico',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    BotonComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    HashComponent,
    QrCodigoComponent,
    StateBadgeComponent,
    CadenaPublicaComponent,
    DocumentoVerificacionComponent,
    EtiquetaEnumComponent,
    EvidenciasPublicasComponent,
  ],
  viewProviders: [provideIcons({ lucideShieldCheck, lucideShieldX, lucideLink, lucidePrinter })],
  host: { '(window:beforeprint)': 'detalleAbierto.set(true)' },
  template: `
    <qx-documento-verificacion [ocupado]="!resultado()">
      <div class="cabecera">
        <h1 class="titulo">Verificación pública de expediente</h1>
        @if (datos()) {
          <div class="ayuda-lectura">
            <qx-boton variante="secundaria" testid="btn-como-leer" (pulsado)="abrirAyuda()">¿Cómo leer esta verificación?</qx-boton>
          </div>
        }
      </div>

      @if (resultado(); as r) {
        @if (datos(); as d) {
          <article class="documento" data-testid="expediente-publico">
            <div class="resultado" role="status" data-testid="resultado-integridad" [attr.data-integra]="d.cadena.integra">
              <ng-icon [name]="d.cadena.integra ? 'lucideShieldCheck' : 'lucideShieldX'" size="40" strokeWidth="1.5" aria-hidden="true" />
              <div class="texto-resultado">
                <p class="veredicto">{{ d.cadena.integra ? 'Cadena íntegra' : 'Cadena rota' }}</p>
                <p class="frase" data-testid="frase-integridad">{{ frase() }}</p>
              </div>
            </div>

            <section class="bloque" aria-labelledby="titulo-expediente" data-testid="datos-expediente">
              <h2 id="titulo-expediente">Expediente</h2>
              <dl class="datos">
                <div>
                  <dt>Número</dt>
                  <dd data-testid="dato-numero"><qx-hash [valor]="d.numero_expediente" etiqueta="número de expediente" /></dd>
                </div>
                <div>
                  <dt>Estado</dt>
                  <dd><qx-state-badge [estado]="d.estado" /></dd>
                </div>
                <div>
                  <dt>Ciudad</dt>
                  <dd data-testid="dato-ciudad">{{ d.ciudad ?? 'No registrada' }}</dd>
                </div>
                <div>
                  <dt>Recibido</dt>
                  <dd data-testid="dato-recibido">
                    <time [attr.datetime]="d.recibido_en">{{ minuto(d.recibido_en) }}</time> ({{ zona }})
                  </dd>
                </div>
                <div>
                  <dt>Decisión final</dt>
                  <dd data-testid="dato-decision">
                    @if (d.decision_final_en; as dia) {
                      <time [attr.datetime]="dia">{{ formatoDia(dia) }}</time>
                    } @else {
                      Sin decisión final
                    }
                  </dd>
                </div>
                @if (d.codigo_infraccion; as codigo) {
                  <div>
                    <dt>Infracción</dt>
                    <dd data-testid="dato-infraccion">
                      <span class="qx-mono">{{ codigo }}</span>
                      @if (d.articulo_cnt) {
                        <span> · {{ d.articulo_cnt }}</span>
                      }
                    </dd>
                  </div>
                }
              </dl>
            </section>

            <section class="bloque" aria-labelledby="titulo-referencia" data-testid="referencia-consulta">
              <h2 id="titulo-referencia">Referencia para consultas</h2>
              <p class="referencia-texto">Este código identifica el expediente tal como estaba hoy. Sirve para citarlo; no sirve para buscarlo, recuperar otra fecha ni verificarlo por tu cuenta.</p>
              <dl class="datos">
                <div>
                  <dt>Número</dt>
                  <dd>{{ d.numero_expediente }}</dd>
                </div>
                <div>
                  <dt>Código</dt>
                  <dd>
                    @if (d.cadena.hash_cabeza; as codigo) {
                      <qx-hash [valor]="codigo" etiqueta="código de referencia" />
                    } @else {
                      Sin movimientos registrados
                    }
                  </dd>
                </div>
                <div>
                  <dt>Consultado</dt>
                  <dd>
                    <time [attr.datetime]="d.verificado_en">{{ minuto(d.verificado_en) }}</time> ({{ zona }})
                  </dd>
                </div>
              </dl>
            </section>

            <qx-evidencias-publicas [evidencias]="d.evidencias" />

            <qx-cadena-publica [cadena]="d.cadena" [(abierto)]="detalleAbierto" />

            <section class="bloque" aria-labelledby="titulo-sellos" data-testid="sellos">
              <h2 id="titulo-sellos">Sellos de tiempo</h2>
              @if (d.sellos.length) {
                <ul class="lista">
                  @for (s of d.sellos; track $index) {
                    <li data-testid="sello">
                      <qx-etiqueta-enum [etiqueta]="proveedor(s.proveedor)" />
                      <span aria-hidden="true">·</span>
                      <qx-etiqueta-enum [etiqueta]="estadoSello(s.estado)" />
                      @if (s.confirmado_en) {
                        <time [attr.datetime]="s.confirmado_en">{{ diaInstante(s.confirmado_en) }}</time>
                      }
                      <qx-hash [valor]="s.hash_sellado" etiqueta="hash sellado" />
                    </li>
                  }
                </ul>
              } @else {
                <p data-testid="sello-sin-registro">No hay sello de tiempo registrado</p>
              }
            </section>

            <section class="bloque" aria-labelledby="titulo-firma" data-testid="firma">
              <h2 id="titulo-firma">Firma</h2>
              @if (d.firma.eventos_firmados > 0) {
                <p data-testid="firma-eventos">Hay firma registrada en {{ d.firma.eventos_firmados }} de {{ d.cadena.eventos }} movimientos.</p>
                <p class="nota">La pantalla informa que el sistema guardó ese registro; no muestra una comprobación independiente hecha por usted.</p>
                @if (d.firma.huella; as huella) {
                  <p class="con-hash">Referencia de la clave <qx-hash [valor]="huella" etiqueta="referencia de la clave de firma" /></p>
                }
              } @else {
                <p data-testid="firma-pendiente">Aún no hay firma registrada.</p>
              }
            </section>

            <section class="cierre" data-testid="cierre-documento">
              <p class="sin-datos" data-testid="sin-datos-personales">Este expediente no contiene datos personales.</p>
              <p class="verificado" data-testid="verificado-en">
                Verificado el <time [attr.datetime]="d.verificado_en">{{ minuto(d.verificado_en) }}</time> ({{ zona }}).
              </p>
            </section>

            <section class="acciones" aria-labelledby="titulo-acciones" data-testid="acciones-documento">
              <h2 id="titulo-acciones" class="qx-visually-hidden">Compartir y guardar</h2>
              <div class="botones">
                <qx-boton variante="secundaria" testid="btn-copiar-enlace" (pulsado)="copiarEnlace()">
                  <ng-icon name="lucideLink" size="20" strokeWidth="1.5" aria-hidden="true" />Copiar enlace
                </qx-boton>
                <qx-boton variante="secundaria" testid="btn-imprimir" (pulsado)="imprimir()">
                  <ng-icon name="lucidePrinter" size="20" strokeWidth="1.5" aria-hidden="true" />Imprimir o guardar PDF
                </qx-boton>
                <a [routerLink]="contexto.base" class="enlace" data-testid="lnk-verificar-otro">Verificar otro</a>
              </div>
              <span class="qx-visually-hidden" aria-live="polite" data-testid="anuncio-enlace">{{ anuncio() }}</span>
            </section>

            <figure class="qr">
              <qx-qr-codigo [valor]="url()" [tamano]="136" etiqueta="Código QR con el enlace de esta verificación" />
              <figcaption>Escanea el código para abrir esta verificación.</figcaption>
            </figure>
          </article>
        } @else {
          @switch (r.estado) {
            @case ('no_encontrado') {
              <div data-testid="expediente-no-encontrado">
                <qx-estado-vacio titulo="Expediente no encontrado" frase="No encontramos un expediente con ese número. Revisa que esté completo.">
                  <a accion [routerLink]="contexto.base" class="enlace" data-testid="lnk-verificar-otro">Verificar otro número</a>
                </qx-estado-vacio>
              </div>
            }
            @case ('formato_invalido') {
              <div data-testid="expediente-formato-invalido">
                <qx-estado-vacio titulo="Número incompleto" frase="Un número de expediente tiene el formato QTP-AAAA-NNNNNN. Revisa que esté completo.">
                  <a accion [routerLink]="contexto.base" class="enlace" data-testid="lnk-verificar-otro">Escribir el número</a>
                </qx-estado-vacio>
              </div>
            }
            @case ('sin_conexion') {
              <div data-testid="verificacion-sin-conexion">
                <qx-estado-vacio titulo="Sin conexión" frase="No hay conexión a internet. Intenta de nuevo cuando vuelvas a tener señal.">
                  <qx-boton accion testid="btn-reintentar-verificacion" (pulsado)="consultar(expediente())">Intentar de nuevo</qx-boton>
                </qx-estado-vacio>
              </div>
            }
            @case ('sin_configurar') {
              <div data-testid="verificacion-sin-configurar">
                <qx-estado-vacio titulo="Verificación no disponible" frase="Esta instalación de QTPillo todavía no tiene configurado el servicio de verificación." />
              </div>
            }
            @case ('respuesta_invalida') {
              <div data-testid="verificacion-respuesta-invalida">
                <qx-estado-vacio titulo="No podemos mostrar esta verificación" [frase]="'La respuesta del servicio no tiene la forma esperada y preferimos no mostrarla. Código de soporte ' + (r.codigo ?? 'VER-FORMA') + '.'" />
              </div>
            }
            @case ('error') {
              <div data-testid="verificacion-error">
                <qx-estado-vacio titulo="No pudimos verificar ahora" [frase]="'Intenta de nuevo en un momento. Código de soporte ' + (r.codigo ?? 'VER-SRV') + '.'">
                  <qx-boton accion testid="btn-reintentar-verificacion" (pulsado)="consultar(expediente())">Intentar de nuevo</qx-boton>
                </qx-estado-vacio>
              </div>
            }
          }
        }
      } @else {
        <div class="cargando" data-testid="verificacion-cargando">
          <p class="qx-visually-hidden" role="status">Consultando la verificación del expediente</p>
          <qx-esqueleto [lineas]="1" alto="72px" />
          <qx-esqueleto [lineas]="5" alto="20px" />
          <qx-esqueleto [lineas]="4" alto="28px" />
          <qx-esqueleto [lineas]="3" />
        </div>
      }
    </qx-documento-verificacion>
  `,
  styles: `
    :host { display: block; }
    /* Encabezado: título a la izquierda y ayuda de lectura a la derecha; en angostas, la ayuda baja debajo. */
    .cabecera { display: flex; align-items: center; justify-content: space-between; gap: var(--qx-space-3); flex-wrap: wrap; margin-bottom: var(--qx-space-5); }
    .cabecera .titulo { flex: 1 1 auto; text-align: left; margin: 0; }
    .cabecera .ayuda-lectura { margin-left: auto; display: flex; justify-content: flex-end; }
    .documento { display: flex; flex-direction: column; gap: var(--qx-space-6); }
    .resultado { display: flex; align-items: flex-start; gap: var(--qx-space-3); padding: var(--qx-space-4); border-radius: var(--qx-radius); border-left: 4px solid var(--qx-success-fill); background: var(--qx-success-bg); color: var(--qx-success); }
    .resultado[data-integra='false'] { border-left-color: var(--qx-danger-fill); background: var(--qx-danger-bg); color: var(--qx-danger); }
    .texto-resultado { min-width: 0; }
    .veredicto { margin: 0; font: var(--qx-weight-bold) var(--qx-size-h2) / var(--qx-lh-h2) var(--qx-font); color: inherit; }
    .frase { margin: var(--qx-space-1) 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--qx-space-1); color: var(--qx-text-body); }
    .bloque h2 { margin: 0 0 var(--qx-space-2); }
    .referencia-texto { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .datos { margin: 0; display: grid; gap: var(--qx-space-1); }
    .datos div { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--qx-space-3); min-height: var(--qx-tap-min); }
    dt { min-width: 12ch; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    dd { margin: 0; color: var(--qx-text); }
    .lista { list-style: none; margin: 0; padding: 0; }
    .lista li, .con-hash { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--qx-space-2); margin: 0; }
    .cierre { border-top: 1px solid var(--qx-border-soft); padding-top: var(--qx-space-4); }
    .cierre p { margin: 0; }
    .sin-datos { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .verificado { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .botones { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    .enlace { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding-inline: var(--qx-space-3); font-weight: var(--qx-weight-bold); }
    .qr { margin: 0; display: flex; align-items: center; gap: var(--qx-space-3); }
    .qr figcaption { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .cargando { display: flex; flex-direction: column; gap: var(--qx-space-5); }
    @media (max-width: 40rem) {
      .cabecera { flex-direction: column; align-items: stretch; }
      .cabecera .ayuda-lectura { margin-left: 0; justify-content: flex-start; }
    }
    @media print {
      .acciones, .ayuda-lectura { display: none; }
      .documento { gap: var(--qx-space-4); }
    }
  `,
})
export class ExpedientePublicoComponent {
  private readonly servicio = inject(VerificacionService);
  private readonly documento = inject(DOCUMENT);
  private readonly dialog = inject(Dialog);
  protected readonly contexto = inject(CONTEXTO_VERIFICACION);

  /** Parámetro de ruta (withComponentInputBinding). */
  readonly expediente = input('');

  protected readonly resultado = signal<ResultadoVerificacion | null>(null);
  protected readonly detalleAbierto = signal(false);
  protected readonly anuncio = signal('');

  protected readonly datos = computed(() => {
    const r = this.resultado();
    return r?.estado === 'valido' ? r.datos : null;
  });
  protected readonly frase = computed(() => {
    const d = this.datos();
    return d ? fraseIntegridad(d.cadena) : '';
  });
  protected readonly url = computed(() =>
    urlVerificacion(this.documento.location?.origin ?? '', this.datos()?.numero_expediente ?? this.expediente()),
  );

  protected readonly zona = ETIQUETA_ZONA;
  protected readonly minuto = formatearMinuto;
  protected readonly formatoDia = formatearDia;
  protected readonly diaInstante = formatearDiaDeInstante;

  private turno = 0;

  constructor() {
    effect(() => {
      const numero = this.expediente();
      untracked(() => void this.consultar(numero));
    });
  }

  protected async consultar(numero: string): Promise<void> {
    const turno = ++this.turno;
    this.resultado.set(null);
    this.detalleAbierto.set(false);
    const resultado = await this.servicio.verificar(numero);
    if (turno === this.turno) this.resultado.set(resultado);
  }

  protected proveedor(valor: string) {
    return etiquetar(ETIQUETA_PROVEEDOR_SELLO, valor);
  }

  protected estadoSello(valor: string) {
    return etiquetar(ETIQUETA_ESTADO_SELLO, valor);
  }

  protected async copiarEnlace(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.url());
      this.anuncio.set('Enlace copiado');
    } catch {
      this.anuncio.set('No pudimos copiar el enlace. Cópialo desde la barra de direcciones');
    }
  }

  protected imprimir(): void {
    this.detalleAbierto.set(true);
    // El desplegable se pinta abierto antes de abrir el diálogo de impresión.
    setTimeout(() => this.documento.defaultView?.print(), 0);
  }

  protected abrirAyuda(): void {
    abrirAyudaVerificacion(this.dialog);
  }
}
