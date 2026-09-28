import { LiveAnnouncer } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { CentroPrivacidadService, type ResultadoBorrado } from './centro-privacidad.service';
import { EleccionMedicionComponent } from './eleccion-medicion.component';
import { InventarioDispositivoComponent } from './inventario-dispositivo.component';
import { TercerosPrivacidadComponent } from './terceros-privacidad.component';

type Accion = 'copia' | 'preferencias' | 'todo';

/** Cuando una acción falla por algo inesperado del navegador. */
export const MENSAJE_FALLO = 'No pudimos completar la acción en este navegador. Inténtalo de nuevo.';

/** Qué se le dice a la persona tras «Borrar todo». */
export const MENSAJES_BORRADO: Readonly<Record<ResultadoBorrado, string>> = {
  borrado: 'Borramos todo lo de QTPillo en este dispositivo.',
  cancelada: '',
  ocupada: 'Se está enviando un reporte desde otra pestaña. No borramos nada: intenta de nuevo en un momento.',
  cambio:
    'Mientras confirmabas se guardó otro reporte sin enviar en este dispositivo. No borramos nada: vuelve a intentarlo para ver cuántos se perderían.',
  incompleto:
    'Borramos los reportes sin enviar que había en este dispositivo, pero tu sesión sigue abierta y lo demás sigue guardado. Si quieres borrar todo, inténtalo de nuevo.',
  error: 'No pudimos borrar los reportes guardados, así que no borramos nada más. Inténtalo de nuevo.',
};

/**
 * `/privacidad`, Centro de privacidad (R2.6-R2.8, DA-64): tu elección sobre la medición anónima, lo que QTPillo guarda
 * en este dispositivo en vivo, «¿Y las cookies?», quién más recibe datos, «Descargar una copia», «Borrar mis
 * preferencias» y «Borrar todo lo de QTPillo en este dispositivo», y los documentos legales. Sin guardas ni sesión: no
 * crea una sesión anónima.
 */
@Component({
  selector: 'qx-centro-privacidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AvisoComponent,
    BotonComponent,
    EncabezadoPaginaComponent,
    EleccionMedicionComponent,
    InventarioDispositivoComponent,
    TercerosPrivacidadComponent,
  ],
  providers: [CentroPrivacidadService],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-privacidad">
      <qx-encabezado-pagina
        titulo="Centro de privacidad"
        bajada="Qué guarda QTPillo en este dispositivo, quién más recibe datos y cómo decides sobre la medición anónima."
      />
      <div class="secciones">
        <qx-eleccion-medicion (decidido)="releer()" />

        <div class="estado" data-testid="privacidad-estado" [attr.data-estado]="centro.estado()">
          @switch (centro.estado()) {
            @case ('cargando') {
              <p role="status">Revisando lo que guarda este dispositivo…</p>
            }
            @case ('no_disponible') {
              <qx-aviso tono="info" testid="privacidad-no-disponible" titulo="Este navegador no deja revisar lo guardado">
                Tu navegador no permite que QTPillo guarde ni lea datos en este dispositivo, por ejemplo en modo privado. No hay nada
                guardado que mostrar ni que borrar.
              </qx-aviso>
            }
            @default {
              @if (centro.resumen(); as resumen) {
                <qx-inventario-dispositivo [resumen]="resumen" />
              }
            }
          }
        </div>

        <qx-terceros-privacidad />

        @if (centro.estado() === 'listo') {
          <section class="bloque" aria-labelledby="privacidad-acciones-titulo" data-testid="privacidad-acciones">
            <h2 id="privacidad-acciones-titulo">Tus datos en este dispositivo</h2>
            <p>Descarga una copia legible de lo que QTPillo guarda aquí, o bórralo. Nada de esto borra los reportes que ya enviaste.</p>
            <div class="acciones">
              <qx-boton variante="secundaria" testid="btn-descargar-copia" [ocupado]="ocupado() === 'copia'" (pulsado)="descargar()">
                Descargar una copia
              </qx-boton>
              <qx-boton
                variante="secundaria"
                testid="btn-borrar-preferencias"
                [ocupado]="ocupado() === 'preferencias'"
                (pulsado)="borrarPreferencias()"
              >
                Borrar mis preferencias
              </qx-boton>
              <qx-boton variante="peligro" testid="btn-borrar-todo" [ocupado]="ocupado() === 'todo'" (pulsado)="borrarTodo()">
                Borrar todo lo de QTPillo en este dispositivo
              </qx-boton>
            </div>
            <!-- El resultado se anuncia con LiveAnnouncer; aquí queda visible -->
            <p class="mensaje" data-testid="privacidad-mensaje">{{ mensaje() }}</p>
          </section>
        }

        <section class="bloque" aria-labelledby="privacidad-documentos-titulo" data-testid="privacidad-documentos">
          <h2 id="privacidad-documentos-titulo">Documentos</h2>
          <ul class="enlaces">
            <li><a routerLink="/privacidad/politica" data-testid="enlace-politica">Política de tratamiento de datos personales</a></li>
            <li><a routerLink="/terminos" data-testid="enlace-terminos">Términos y condiciones de uso</a></li>
            <li><a routerLink="/derechos-de-autor" data-testid="enlace-derechos-autor">Derechos de autor y autorización de uso</a></li>
          </ul>
        </section>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .secciones { display: grid; gap: var(--qx-space-6); }
    .bloque { display: grid; gap: var(--qx-space-3); }
    h2, p { margin: 0; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .mensaje:empty { display: none; }
    .enlaces { display: grid; margin: 0; padding: 0; list-style: none; }
    .enlaces a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); }
    @media print { .acciones, .mensaje { display: none; } }
  `,
})
export class CentroPrivacidadComponent {
  protected readonly centro = inject(CentroPrivacidadService);
  private readonly anunciador = inject(LiveAnnouncer);

  protected readonly mensaje = signal('');
  protected readonly ocupado = signal<Accion | null>(null);

  constructor() {
    void this.centro.cargar();
  }

  protected releer(): void {
    void this.centro.cargar();
  }

  protected async descargar(): Promise<void> {
    await this.ejecutar('copia', async () => {
      const nombre = await this.centro.descargarCopia();
      return nombre ? `Descargamos la copia en este dispositivo: ${nombre}.` : '';
    });
  }

  protected async borrarPreferencias(): Promise<void> {
    await this.ejecutar('preferencias', async () =>
      (await this.centro.borrarPreferencias()) === 'borradas' ? 'Borramos tus preferencias. La página se recarga para aplicarlo.' : '',
    );
  }

  protected async borrarTodo(): Promise<void> {
    await this.ejecutar('todo', async () => MENSAJES_BORRADO[await this.centro.borrarTodo()]);
  }

  private async ejecutar(accion: Accion, tarea: () => Promise<string>): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(accion);
    this.mensaje.set('');
    let texto: string;
    try {
      texto = await tarea();
    } catch {
      texto = MENSAJE_FALLO;
    } finally {
      this.ocupado.set(null);
    }
    this.mensaje.set(texto);
    if (texto) void this.anunciador.announce(texto, 'polite');
  }
}
