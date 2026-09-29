import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { leerVigencia, validarBorrador, type BorradorPerfil } from '../admin.logica';
import { AdminConfiguracionService, type VersionConfiguracion } from '../servicios/admin-configuracion.service';
import { AdminService, type PerfilEjecucionAdmin } from '../servicios/admin.service';
import { ETIQUETA_CLAVE, type ClaveConfiguracion } from './configuraciones.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

type CampoConfiguracion = 'pipelineId' | 'pesosId' | 'umbralesId' | 'bandasId';

interface SelectorConfiguracion {
  readonly campo: CampoConfiguracion;
  readonly clave: ClaveConfiguracion;
  readonly testid: string;
}

const SELECTORES: readonly SelectorConfiguracion[] = [
  { campo: 'pipelineId', clave: 'pipeline', testid: 'select-config-pipeline' },
  { campo: 'pesosId', clave: 'pesos_senales', testid: 'select-config-pesos' },
  { campo: 'umbralesId', clave: 'umbrales_senales', testid: 'select-config-umbrales' },
  { campo: 'bandasId', clave: 'umbrales_score', testid: 'select-config-bandas' },
];

const BORRADOR_VACIO: BorradorPerfil = { clave: '', pipelineId: null, pesosId: null, umbralesId: null, bandasId: null, notas: null };

/** Máximo de perfiles visibles al abrir; el resto se alcanza con el control «Mostrar todos». */
const MAX_PERFILES_VISIBLES = 5;

/**
 * Perfiles de ejecución (E5.1, A-03). Un perfil publicado nunca se edita: se crea un borrador copiado
 * del vigente (`antifraude.crear_borrador_perfil`) eligiendo qué versiones de configuración
 * sustituir, y se publica con `antifraude.publicar_perfil`, una sola llamada que retira el vigente en
 * la misma transacción. Sin RPC para retirar un borrador, los borradores no publicados se conservan.
 */
@Component({
  selector: 'qx-admin-perfiles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent],
  template: `
    <qx-seccion-admin
      ruta="perfiles"
      titulo="Perfiles de ejecución"
      descripcion="Un perfil publicado no se edita: se crea un borrador copiado del vigente con las versiones de configuración que cambian y se publica en una sola operación."
      frase="Muestra los perfiles de ejecución con su estado, vigencia, calibración y aprobación; un perfil publicado nunca se edita."
      [cargando]="cargando()"
      [vacio]="!cargando() && perfiles().length === 0"
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
        @if (!cargando()) {
          <form class="formulario" data-testid="form-borrador-perfil" (submit)="crear($event)">
            <h3>Nuevo borrador</h3>
            @if (vigente(); as v) {
              <p class="nota">Copia de {{ v.clave }} (vigente). Lo que dejes «igual que el vigente» se copia tal cual, incluidos los modelos por etapa y la regla de agregación.</p>
            } @else {
              <qx-aviso tono="warning" titulo="No hay perfil vigente" testid="aviso-sin-vigente">La base copia el borrador del perfil vigente: sin uno, no puede crearse.</qx-aviso>
            }
            <div class="campos">
              <div class="campo">
                <label for="clave-perfil">Clave</label>
                <input
                  id="clave-perfil"
                  class="codigo"
                  type="text"
                  autocomplete="off"
                  placeholder="perfil-2026-10-v1"
                  pattern="^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$"
                  [value]="borrador().clave"
                  (input)="editar('clave', valor($event))"
                  data-testid="input-clave-perfil"
                />
                <p class="ayuda">Forma perfil-AAAA-MM-vN.</p>
              </div>
              @for (s of selectores; track s.campo) {
                <div class="campo">
                  <label [for]="'cfg-' + s.campo">{{ etiquetaClave[s.clave] }}</label>
                  <select [id]="'cfg-' + s.campo" [attr.data-testid]="s.testid" (change)="editar(s.campo, valor($event))">
                    <option value="" [selected]="!borrador()[s.campo]">Igual que el vigente{{ versionVigente(s) }}</option>
                    @for (v of versiones()[s.clave]; track v.id) {
                      <option [value]="v.id" [selected]="borrador()[s.campo] === v.id">v{{ v.version }} · {{ v.vigenteHasta ? 'cerrada' : 'vigente' }}{{ v.descripcion ? ' · ' + v.descripcion : '' }}</option>
                    }
                  </select>
                </div>
              }
            </div>
            <div class="campo">
              <label for="notas-perfil">Notas (opcional)</label>
              <textarea id="notas-perfil" maxlength="2000" [value]="borrador().notas ?? ''" (input)="editar('notas', valor($event))" data-testid="input-notas-perfil"></textarea>
            </div>
            @if (erroresBorrador().length) {
              <ul class="errores" data-testid="errores-borrador">
                @for (e of erroresBorrador(); track e) {
                  <li>{{ e }}</li>
                }
              </ul>
            }
            <div class="botones">
              <qx-boton tipo="submit" testid="btn-crear-borrador" [deshabilitado]="!vigente() || erroresBorrador().length > 0 || !borrador().clave" [ocupado]="ocupado()" [motivo]="motivoBloqueo()">Crear borrador</qx-boton>
            </div>
          </form>
        }
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-perfiles-ejecucion">
          <thead>
            <tr>
              <th scope="col">Clave</th><th scope="col">Estado</th><th scope="col">Vigencia</th><th scope="col">Calibración</th><th scope="col">Aprobación</th><th scope="col">Notas</th>
              <th scope="col"><span class="qx-visually-hidden">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            @for (p of perfilesVisibles(); track p.id) {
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
            }
          </tbody>
        </table>
      </div>
      @if (perfiles().length > maxPerfilesVisibles) {
        <div class="paginacion">
          <button type="button" data-testid="btn-expandir-perfiles" (click)="perfilesExpandidos.set(!perfilesExpandidos())">
            {{ perfilesExpandidos() ? 'Mostrar menos' : 'Mostrar todos (' + perfiles().length + ')' }}
          </button>
        </div>
      }
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
  `,
})
export class AdminPerfilesComponent {
  private readonly servicio = inject(AdminService);
  private readonly configuraciones = inject(AdminConfiguracionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly selectores = SELECTORES;
  protected readonly etiquetaClave = ETIQUETA_CLAVE;
  protected readonly fecha = formatearFechaHora;
  protected readonly maxPerfilesVisibles = MAX_PERFILES_VISIBLES;

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly perfiles = signal<PerfilEjecucionAdmin[]>([]);
  protected readonly perfilesExpandidos = signal(false);
  /** Ventana visible de perfiles: los cinco primeros, o todos al expandir. No filtra el array fuente. */
  protected readonly perfilesVisibles = computed(() => (this.perfilesExpandidos() ? this.perfiles() : this.perfiles().slice(0, MAX_PERFILES_VISIBLES)));
  protected readonly versiones = signal<Readonly<Partial<Record<ClaveConfiguracion, VersionConfiguracion[]>>>>({});
  protected readonly borrador = signal<BorradorPerfil>(BORRADOR_VACIO);
  protected readonly vigente = computed(() => this.perfiles().find((p) => p.estado === 'vigente') ?? null);
  protected readonly erroresBorrador = computed(() =>
    this.borrador().clave
      ? validarBorrador(
          this.borrador(),
          this.perfiles().map((p) => p.clave),
        )
      : [],
  );
  /** «Faltan campos obligatorios» solo cuando el bloqueo es por la clave del borrador vacía. */
  protected readonly motivoBloqueo = computed(() => (!this.borrador().clave ? MENSAJE_FALTAN_OBLIGATORIOS : null));

  constructor() {
    void this.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected vigencia(p: PerfilEjecucionAdmin): string {
    const v = leerVigencia(p.vigencia);
    return `${v.desde ? formatearFechaHora(v.desde) : '—'} → ${v.hasta ? formatearFechaHora(v.hasta) : 'abierta'}`;
  }

  /** « (v3)» de la configuración que usa el perfil vigente, para que «igual que el vigente» diga cuál es. */
  protected versionVigente(s: SelectorConfiguracion): string {
    const vigente = this.vigente();
    if (!vigente) return '';
    const id = { pipelineId: vigente.pipelineId, pesosId: vigente.pesosId, umbralesId: vigente.umbralesId, bandasId: vigente.bandasId }[s.campo];
    const version = this.versiones()[s.clave]?.find((v) => v.id === id);
    return version ? ` (v${version.version})` : '';
  }

  protected editar(campo: keyof BorradorPerfil, valor: string): void {
    this.borrador.update((b) => ({ ...b, [campo]: campo === 'clave' ? valor : valor || null }));
  }

  protected async crear(evento: Event): Promise<void> {
    evento.preventDefault();
    const b = this.borrador();
    const vigente = this.vigente();
    if (!vigente || !b.clave || this.erroresBorrador().length) return;
    const sustituciones = SELECTORES.filter((s) => b[s.campo]).map((s) => ETIQUETA_CLAVE[s.clave]);
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Crear el borrador ${b.clave.trim()}`,
        filas: [
          { etiqueta: 'Copia de', valor: vigente.clave },
          { etiqueta: 'Sustituye', valor: sustituciones.length ? sustituciones.join(', ') : 'nada: copia exacta del vigente' },
        ],
        aviso: 'El borrador no afecta al motor hasta que lo publiques.',
        textoConfirmar: 'Crear borrador',
      },
      () => this.servicio.crearBorradorPerfil(b),
      `Borrador ${b.clave.trim()} creado. Revísalo y publícalo cuando corresponda.`,
      this.aviso,
      this.ocupado,
      'No se creó el borrador',
    );
    if (resultado.hecho) {
      this.borrador.set(BORRADOR_VACIO);
      await this.cargar();
    }
  }

  protected async publicar(borrador: PerfilEjecucionAdmin): Promise<void> {
    const vigente = this.vigente();
    const resultado = await this.escritura.ejecutar(
      {
        titulo: `Publicar ${borrador.clave}`,
        filas: [
          { etiqueta: 'Se retira', valor: vigente?.clave ?? 'ningún perfil vigente' },
          { etiqueta: 'Queda vigente', valor: borrador.clave },
        ],
        aviso: 'Una sola operación en la base: retira el vigente y publica el borrador en la misma transacción. Si algo falla, el perfil vigente sigue vigente. El worker usará el perfil nuevo en las corridas que tome después.',
        textoConfirmar: 'Publicar',
        peligro: true,
      },
      () => this.servicio.publicarPerfil(borrador.id),
      `${borrador.clave} es ahora el perfil vigente.`,
      this.aviso,
      this.ocupado,
      'No se publicó el perfil',
    );
    if (resultado.hecho) await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const [perfiles, ...listas] = await Promise.all([this.servicio.perfilesEjecucion(), ...SELECTORES.map((s) => this.configuraciones.versiones(s.clave))]);
      this.perfiles.set(perfiles);
      this.versiones.set(Object.fromEntries(SELECTORES.map((s, i) => [s.clave, listas[i] ?? []])));
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar los perfiles'));
    } finally {
      this.cargando.set(false);
    }
  }
}
