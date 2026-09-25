import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { HashComponent } from '../../../compartido/ui/hash.component';
import { AdminIntegracionService, type ClaveFirma } from '../servicios/admin-integracion.service';
import { huellaSha256, normalizarClavePublica, validarClaveFirma, type DatosClaveFirma } from './claves-firma.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

const FORMULARIO_VACIO: DatosClaveFirma = { nombre: '', clavePublica: '', reemplazaId: '' };

/**
 * Claves de firma Ed25519 (E6.1): lista con huella y vigencias, y registro de una clave PÚBLICA (32
 * bytes en base64, o su SPKI). Una clave privada se rechaza en el navegador y nunca se envía; la
 * huella SHA-256 se calcula localmente para cotejarla con la que guardará la base.
 */
@Component({
  selector: 'qx-admin-claves',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent, HashComponent],
  template: `
    <qx-seccion-admin
      ruta="claves"
      titulo="Claves de firma"
      descripcion="Claves públicas Ed25519 con las que se verifican las firmas de la custodia. Aquí solo entra la clave pública; la privada vive en la API y nunca pasa por esta pantalla."
      frase="Muestra las claves públicas de firma con su huella y vigencia; la clave privada nunca pasa por esta pantalla."
      [cargando]="cargando()"
      [vacio]="!cargando() && claves().length === 0"
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
        @if (!cargando()) {
          <form class="formulario" data-testid="form-clave-firma" (submit)="registrar($event)">
            <h3>Registrar clave pública</h3>
            <qx-aviso tono="info" titulo="Solo la clave pública" testid="aviso-solo-publica">
              La privada nunca se escribe aquí. Si pegas una privada, se rechaza en el navegador sin enviarla; rótala, porque ya salió de su lugar seguro.
            </qx-aviso>
            <div class="campos">
              <div class="campo">
                <label for="nombre-clave">Nombre</label>
                <input id="nombre-clave" type="text" minlength="3" maxlength="80" autocomplete="off" data-testid="input-nombre-clave" [value]="formulario().nombre" (input)="editar({ nombre: valor($event) })" />
              </div>
              <div class="campo">
                <label for="reemplaza-clave">Reemplaza a (opcional)</label>
                <select id="reemplaza-clave" data-testid="select-reemplaza-clave" (change)="editar({ reemplazaId: valor($event) })">
                  <option value="" [selected]="!formulario().reemplazaId">Ninguna: convive con las vigentes</option>
                  @for (k of vigentes(); track k.id) {
                    <option [value]="k.id" [selected]="formulario().reemplazaId === k.id">{{ k.nombre }} · {{ k.huella.slice(0, 12) }}…</option>
                  }
                </select>
                <p class="ayuda">La clave reemplazada se cierra en la misma operación.</p>
              </div>
            </div>
            <div class="campo">
              <label for="clave-publica">Clave pública (base64)</label>
              <textarea id="clave-publica" class="codigo" rows="4" spellcheck="false" autocomplete="off" data-testid="input-clave-publica" [value]="formulario().clavePublica" (input)="editarClave(valor($event))"></textarea>
              <p class="ayuda">32 bytes crudos en base64 o su SPKI (44 bytes, con o sin PEM «PUBLIC KEY»).</p>
            </div>
            @if (huella(); as h) {
              <p class="huella" data-testid="huella-clave">Huella SHA-256: <qx-hash [valor]="h" etiqueta="huella" /></p>
            }
            @if (erroresVisibles().length) {
              <ul class="errores" data-testid="errores-clave">
                @for (e of erroresVisibles(); track e.campo + e.mensaje) {
                  <li>{{ e.mensaje }}@if (e.codigo) { <span class="mono"> ({{ e.codigo }})</span> }</li>
                }
              </ul>
            }
            <div class="botones">
              <qx-boton tipo="submit" testid="btn-registrar-clave" [ocupado]="ocupado()">Registrar clave pública</qx-boton>
            </div>
          </form>
        }
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-claves">
          <thead>
            <tr><th scope="col">Nombre</th><th scope="col">Algoritmo</th><th scope="col">Huella</th><th scope="col">Vigente desde</th><th scope="col">Vigente hasta</th></tr>
          </thead>
          <tbody>
            @for (k of claves(); track k.id) {
              <tr [class.vigente]="k.vigenteHasta === null" [class.inactivo]="k.vigenteHasta !== null">
                <td>{{ k.nombre }}</td>
                <td class="mono">{{ k.algoritmo }}</td>
                <td><qx-hash [valor]="k.huella" etiqueta="huella" /></td>
                <td>{{ fecha(k.vigenteDesde) }}</td>
                <td>{{ k.vigenteHasta ? fecha(k.vigenteHasta) : 'vigente' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .huella { margin: 0; display: flex; align-items: center; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
  `,
})
export class AdminClavesComponent {
  private readonly servicio = inject(AdminIntegracionService);
  private readonly escritura = inject(EscrituraAdminService);
  /**
   * La huella se calcula con `crypto.subtle` (asíncrona de verdad): si la pantalla se cierra mientras tanto, nada
   * de lo que venía después (confirmación, RPC, aviso anunciado, recarga) debe ocurrir sobre una vista ya destruida.
   */
  private readonly destroyRef = inject(DestroyRef);

  protected readonly fecha = formatearFechaHora;

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly claves = signal<ClaveFirma[]>([]);
  protected readonly formulario = signal<DatosClaveFirma>(FORMULARIO_VACIO);
  protected readonly intentado = signal(false);
  protected readonly huella = signal<string | null>(null);
  protected readonly vigentes = computed(() => this.claves().filter((k) => k.vigenteHasta === null));
  /** Los errores de la clave se ven al escribirla (una privada se avisa al instante); los del nombre, al intentar. */
  protected readonly erroresVisibles = computed(() => {
    const f = this.formulario();
    return validarClaveFirma(f).filter((e) => (e.campo === 'clavePublica' ? f.clavePublica.trim() !== '' || this.intentado() : this.intentado()));
  });

  private secuenciaHuella = 0;

  constructor() {
    void this.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected editar(cambio: Partial<DatosClaveFirma>): void {
    this.formulario.update((f) => ({ ...f, ...cambio }));
  }

  protected editarClave(texto: string): void {
    this.editar({ clavePublica: texto });
    void this.actualizarHuella(texto);
  }

  protected async registrar(evento: Event): Promise<void> {
    evento.preventDefault();
    this.intentado.set(true);
    const datos = this.formulario();
    const normalizada = normalizarClavePublica(datos.clavePublica);
    if (validarClaveFirma(datos).length || !normalizada) return;
    const nombre = datos.nombre.trim();
    const huella = await huellaSha256(normalizada.bytes);
    if (this.destroyRef.destroyed) return;
    const reemplaza = this.vigentes().find((k) => k.id === datos.reemplazaId) ?? null;
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Registrar la clave ${nombre}`,
        filas: [
          { etiqueta: 'Huella SHA-256', valor: huella },
          { etiqueta: 'Reemplaza a', valor: reemplaza ? `${reemplaza.nombre} (se cierra)` : 'ninguna' },
        ],
        aviso: 'Solo viaja la clave pública. La API firmará con la privada correspondiente; verifica que coincidan antes de publicar decisiones.',
        textoConfirmar: 'Registrar',
      },
      () => this.servicio.registrarClave(nombre, normalizada.base64, reemplaza?.id ?? null),
      `Clave ${nombre} registrada con huella ${huella.slice(0, 12)}…`,
      this.aviso,
      this.ocupado,
      'No se registró la clave',
    );
    if (resultado.hecho && !this.destroyRef.destroyed) {
      this.formulario.set(FORMULARIO_VACIO);
      this.huella.set(null);
      this.intentado.set(false);
      await this.cargar();
    }
  }

  private async actualizarHuella(texto: string): Promise<void> {
    const secuencia = ++this.secuenciaHuella;
    const normalizada = normalizarClavePublica(texto);
    const huella = normalizada ? await huellaSha256(normalizada.bytes) : null;
    if (secuencia === this.secuenciaHuella && !this.destroyRef.destroyed) this.huella.set(huella);
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const claves = await this.servicio.claves();
      if (!this.destroyRef.destroyed) this.claves.set(claves);
    } catch (e) {
      if (!this.destroyRef.destroyed) this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar las claves'));
    } finally {
      this.cargando.set(false);
    }
  }
}
