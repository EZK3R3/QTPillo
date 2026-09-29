import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxCumple, qxMostrar, qxNoCumple, qxOcultar, qxSinComprobar } from '../../compartido/ui/iconos-credenciales';
import {
  ETIQUETAS_ESTADO_COMPROBACION,
  cargarContrasenasComunes,
  comprobacionesContrasena,
  type EstadoComprobacion,
} from './credenciales.logica';

/** `actual`: la contraseña que la persona ya tiene; `nueva`: la que crea (muestra las comprobaciones). */
export type ModoCampoContrasena = 'actual' | 'nueva';

/** Error que el campo pinta bajo el control (el de `validarContrasenaNueva` o uno traducido de Auth). */
export interface ErrorCampoContrasena {
  readonly codigo: string;
  readonly mensaje: string;
}

/** Carga de la lista de contraseñas comunes que usa el campo; por defecto `cargarContrasenasComunes`. Inyectable para las pruebas. */
export const CARGADOR_CONTRASENAS_COMUNES = new InjectionToken<() => Promise<ReadonlySet<string> | null>>('CargadorContrasenasComunes', {
  providedIn: 'root',
  factory: () => cargarContrasenasComunes,
});

/** Ícono de cada estado de una comprobación (trazados locales de `compartido/ui/iconos-credenciales.ts`, web.md §2). */
const ICONOS_ESTADO: Readonly<Record<EstadoComprobacion, string>> = {
  cumple: 'qxCumple',
  no_cumple: 'qxNoCumple',
  pendiente: 'qxSinComprobar',
};

/**
 * Campo de contraseña accesible (DA-76, AC-11, WCAG 2.2 3.3.7 y 3.3.8): etiqueta visible, `autocomplete`
 * `current-password` o `new-password` para el gestor de contraseñas, pegar permitido, sin corrector ni mayúscula
 * automática, sin `maxlength` (nunca recorta). «Mostrar» es un conmutador con `aria-pressed` y nombre accesible
 * «Mostrar <etiqueta>»; la contraseña vuelve a ocultarse al enviar el formulario que la contiene (así el navegador no la
 * guarda como texto). El aviso de Bloq Mayús vive en una región `aria-live="polite"` y se apaga al salir del campo.
 *
 * En el modo `nueva` muestra las comprobaciones de `comprobacionesContrasena` con texto («Cumple»/«No cumple»), no
 * solo con color, y carga la lista de contraseñas comunes con `import()` en la primera escritura. `aria-describedby`
 * apunta al error (si lo hay), al aviso de Bloq Mayús y a las comprobaciones; `aria-invalid` sigue a `error`.
 *
 * La validación al enviar es de la página (`validarContrasenaNueva` tras `await cargarContrasenasComunes()`); para
 * anunciar el error, la página le pasa `error` y llama a `enfocar()`.
 */
@Component({
  selector: 'qx-campo-contrasena',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxCumple, qxMostrar, qxNoCumple, qxOcultar, qxSinComprobar })],
  host: { '[attr.id]': 'null', '[attr.data-modo]': 'modo()' },
  template: `
    <label class="etiqueta" [for]="idInput()">{{ etiqueta() }}</label>
    <div class="control">
      <input
        #campo
        class="entrada"
        [id]="idInput()"
        [attr.name]="idInput()"
        [type]="visible() ? 'text' : 'password'"
        [attr.autocomplete]="modo() === 'nueva' ? 'new-password' : 'current-password'"
        spellcheck="false"
        autocapitalize="off"
        autocorrect="off"
        [value]="valor()"
        [attr.aria-invalid]="error() ? 'true' : null"
        [attr.aria-describedby]="descritoPor()"
        [attr.data-testid]="'input-contrasena-' + id()"
        (input)="escribir($event)"
        (keydown)="leerBloqMayus($event)"
        (keyup)="leerBloqMayus($event)"
        (blur)="bloqMayus.set(false)"
      />
      <button
        type="button"
        class="alternar"
        [attr.aria-pressed]="visible()"
        [attr.aria-controls]="idInput()"
        [attr.aria-label]="nombreAlternar()"
        [attr.data-testid]="'btn-mostrar-contrasena-' + id()"
        (click)="alternar()"
      >
        <ng-icon [name]="visible() ? 'qxOcultar' : 'qxMostrar'" size="20" strokeWidth="1.5" aria-hidden="true" />
        <span>Mostrar</span>
      </button>
    </div>
    <div class="bloq-mayus" [id]="idBloqMayus()" aria-live="polite">
      @if (bloqMayus()) {
        <p [attr.data-testid]="'aviso-bloq-mayus-' + id()">Bloq Mayús está activado.</p>
      }
    </div>
    @if (error(); as e) {
      <p class="error" [id]="idError()" [attr.data-testid]="'error-contrasena-' + id()">
        {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
      </p>
    }
    @if (modo() === 'nueva') {
      <div class="comprobaciones" [id]="idComprobaciones()" [attr.data-testid]="'comprobaciones-contrasena-' + id()">
        <p class="intro">Para que sea segura:</p>
        <ul>
          @for (c of comprobaciones(); track c.id) {
            <li [attr.data-comprobacion]="c.id" [attr.data-estado]="c.estado">
              <ng-icon [name]="icono(c.estado)" size="20" strokeWidth="1.5" aria-hidden="true" />
              <span>
                @if (etiquetaEstado(c.estado); as palabra) {
                  <strong class="estado">{{ palabra }}:</strong>
                }
                {{ c.texto }}
              </span>
            </li>
          }
        </ul>
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    .etiqueta { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .control { display: flex; gap: var(--qx-space-2); }
    .entrada {
      flex: 1; min-width: 0; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
      font: var(--qx-size-body) var(--qx-font);
    }
    .entrada[aria-invalid='true'] { border-color: var(--qx-danger); }
    .alternar {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); min-width: var(--qx-tap-min);
      padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .alternar[aria-pressed='true'] { background: var(--qx-bg-sunken); border-color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); }
    .entrada:focus-visible, .alternar:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .bloq-mayus p { margin: 0; color: var(--qx-warning); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    .error { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .comprobaciones { color: var(--qx-text-body); font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    .intro { margin: 0 0 var(--qx-space-1); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--qx-space-1); }
    li { display: flex; align-items: flex-start; gap: var(--qx-space-2); }
    li ng-icon { flex: none; color: var(--qx-text-muted); }
    li[data-estado='cumple'] ng-icon, li[data-estado='cumple'] .estado { color: var(--qx-success); }
    li[data-estado='no_cumple'] ng-icon, li[data-estado='no_cumple'] .estado { color: var(--qx-danger); }
  `,
})
export class CampoContrasenaComponent {
  /** Sufijo de los ids y `data-testid` (`input-contrasena-<id>`…); el `<input>` lleva `id="contrasena-<id>"`. */
  readonly id = input.required<string>();
  /** Etiqueta visible (p. ej. «Contraseña nueva»); también arma el nombre del botón «Mostrar <etiqueta>». */
  readonly etiqueta = input.required<string>();
  readonly modo = input.required<ModoCampoContrasena>();
  /** Correo de la cuenta, para la comprobación «Que no sea tu correo» del modo `nueva`. */
  readonly correo = input<string | null>('');
  /** Error del campo; con él, `aria-invalid="true"`. */
  readonly error = input<ErrorCampoContrasena | null>(null);
  /** La contraseña, en memoria de la página (nunca en almacenamiento). */
  readonly valor = model('');

  protected readonly visible = signal(false);
  protected readonly bloqMayus = signal(false);
  private readonly comunes = signal<ReadonlySet<string> | null>(null);

  protected readonly idInput = computed(() => `contrasena-${this.id()}`);
  protected readonly idError = computed(() => `error-contrasena-${this.id()}`);
  protected readonly idBloqMayus = computed(() => `bloq-mayus-${this.id()}`);
  protected readonly idComprobaciones = computed(() => `comprobaciones-contrasena-${this.id()}`);
  protected readonly nombreAlternar = computed(() => {
    const etiqueta = this.etiqueta().trim();
    return etiqueta ? `Mostrar ${etiqueta.charAt(0).toLocaleLowerCase('es-CO')}${etiqueta.slice(1)}` : 'Mostrar contraseña';
  });
  protected readonly descritoPor = computed(() =>
    [this.error() ? this.idError() : '', this.idBloqMayus(), this.modo() === 'nueva' ? this.idComprobaciones() : ''].filter(Boolean).join(' '),
  );
  protected readonly comprobaciones = computed(() => comprobacionesContrasena(this.valor(), this.correo(), this.comunes()));

  private readonly campo = viewChild.required<ElementRef<HTMLInputElement>>('campo');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cargarLista = inject(CARGADOR_CONTRASENAS_COMUNES);
  private cargandoComunes = false;

  constructor() {
    // La lista de comunes se pide con la primera escritura del modo `nueva` (o si la página trae un valor).
    effect(() => {
      if (this.modo() === 'nueva' && this.valor() !== '' && this.comunes() === null) untracked(() => this.cargarComunes());
    });
    afterNextRender(() => {
      const formulario = this.host.nativeElement.closest('form');
      if (!formulario) return;
      const ocultar = (): void => this.visible.set(false);
      formulario.addEventListener('submit', ocultar);
      this.destroyRef.onDestroy(() => formulario.removeEventListener('submit', ocultar));
    });
  }

  /** Lleva el foco al `<input>` (la página lo usa para anunciar un error del campo). */
  enfocar(): void {
    this.campo().nativeElement.focus();
  }

  protected escribir(evento: Event): void {
    this.valor.set((evento.target as HTMLInputElement).value);
  }

  protected leerBloqMayus(evento: KeyboardEvent): void {
    if (typeof evento.getModifierState === 'function') this.bloqMayus.set(evento.getModifierState('CapsLock'));
  }

  protected alternar(): void {
    this.visible.update((visible) => !visible);
  }

  protected icono(estado: EstadoComprobacion): string {
    return ICONOS_ESTADO[estado];
  }

  protected etiquetaEstado(estado: EstadoComprobacion): string {
    return ETIQUETAS_ESTADO_COMPROBACION[estado];
  }

  /** Una sola carga a la vez; si falla (`null`), la siguiente escritura lo vuelve a intentar. */
  private cargarComunes(): void {
    if (this.cargandoComunes) return;
    this.cargandoComunes = true;
    void this.cargarLista().then((lista) => {
      this.cargandoComunes = false;
      if (lista) this.comunes.set(lista);
    });
  }
}
