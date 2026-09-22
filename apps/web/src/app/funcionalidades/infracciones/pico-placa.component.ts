import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Constants } from '@contratos/generated/database.types';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideCircleCheck, lucideCircleHelp, lucideClock, lucideLock } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { BadgeVerificacionComponent } from './badge-verificacion.component';
import { CatalogoService } from './catalogo.service';
import { RecordatorioToggleComponent } from './recordatorio-toggle.component';
import { recordatorioDesdeConsulta, type RecordatorioDigito } from './recordatorio.logica';
import {
  ZONA_POR_DEFECTO,
  evaluarPicoPlaca,
  momentoEnZona,
  normalizarPlaca,
  semanaDePicoPlaca,
  type DiaDeSemana,
  type PosicionDigito,
  type ResultadoPicoPlaca,
  type TipoVehiculo,
} from './picoplaca';

const ETIQUETA_TIPO: Readonly<Record<TipoVehiculo, string>> = {
  carro: 'Carro',
  moto: 'Moto',
  taxi: 'Taxi',
  bus: 'Bus',
  camion: 'Camión',
  bicicleta: 'Bicicleta',
  otro: 'Otro',
};
const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const;
const POSICION: Readonly<Record<PosicionDigito, string>> = { ultimo: 'último dígito', primero: 'primer dígito' };
const HORA = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const FECHA_LARGA = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const FECHA_CORTA = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const LISTA = new Intl.ListFormat('es', { type: 'conjunction' });

type Tono = 'restringe' | 'libre' | 'neutral';

interface Presentacion {
  readonly tono: Tono;
  readonly icono: string;
  readonly titulo: string;
  readonly detalle: string;
}

const aFecha = (fecha: string) => new Date(`${fecha}T12:00:00Z`);

/**
 * Consulta de pico y placa calculada en el navegador con `evaluarPicoPlaca`. La placa vive solo en un
 * signal en memoria: no se escribe en localStorage/sessionStorage, ni en la URL, ni en logs, ni se envía;
 * se borra al salir de la pantalla. Opcionalmente (`qx-recordatorio-toggle`, DA-40) la persona puede guardar en el
 * teléfono UN dígito, su posición, el tipo y la ciudad para el aviso de la portada; nunca la placa.
 */
@Component({
  selector: 'qx-pico-placa',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, BotonComponent, EsqueletoComponent, EstadoVacioComponent, BadgeVerificacionComponent, RecordatorioToggleComponent],
  viewProviders: [provideIcons({ lucideCircleAlert, lucideCircleCheck, lucideCircleHelp, lucideClock, lucideLock })],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-pico-placa" aria-labelledby="titulo-pp">
      <a class="volver" routerLink="/infracciones">Infracciones</a>
      <h1 id="titulo-pp">¿Tienes pico y placa?</h1>
      <p class="privado" data-testid="aviso-privacidad-placa">
        <ng-icon name="lucideLock" size="20" strokeWidth="1.5" aria-hidden="true" />
        El cálculo se hace en tu teléfono. La placa no se guarda ni se envía.
      </p>

      @switch (catalogo.estadoPicoPlaca()) {
        @case ('listo') {
          @if (ciudad(); as c) {
            <form class="consulta" (submit)="$event.preventDefault()">
              <p class="ciudad">Ciudad: <strong>{{ c.nombre }}</strong></p>
              <div class="campo-placa">
                <label for="placa">Placa</label>
                <input
                  id="placa"
                  name="placa-consulta"
                  type="text"
                  inputmode="text"
                  autocomplete="off"
                  autocapitalize="characters"
                  autocorrect="off"
                  spellcheck="false"
                  maxlength="8"
                  placeholder="ABC123"
                  aria-describedby="ayuda-placa"
                  data-testid="input-placa"
                  [value]="placa()"
                  (input)="alEscribirPlaca($event)"
                />
                <p id="ayuda-placa" class="ayuda">Carro: tres letras y tres números (ABC123). Moto: tres letras, dos números y una letra (ABC12D).</p>
              </div>

              <fieldset>
                <legend>Tipo de vehículo</legend>
                <div class="chips">
                  @for (t of tipos; track t) {
                    <label class="chip" [class.elegido]="tipo() === t">
                      <input type="radio" name="tipo-vehiculo" [value]="t" [checked]="tipo() === t" [attr.data-testid]="'tipo-' + t" (change)="tipo.set(t)" />
                      {{ etiquetaTipo(t) }}
                    </label>
                  }
                </div>
              </fieldset>

              <div class="momento">
                <div>
                  <label for="fecha-pp">Fecha</label>
                  <input id="fecha-pp" type="date" data-testid="input-fecha" [value]="fecha()" (input)="fecha.set(valorDe($event))" />
                </div>
                <div>
                  <label for="hora-pp">Hora</label>
                  <input id="hora-pp" type="time" step="60" data-testid="input-hora" [value]="hora()" (input)="hora.set(valorDe($event))" />
                </div>
                <qx-boton variante="fantasma" testid="btn-ahora" (pulsado)="ponerAhora()">
                  <ng-icon name="lucideClock" size="20" strokeWidth="1.5" aria-hidden="true" />Ahora
                </qx-boton>
              </div>
              <p class="ayuda">Fecha y hora de {{ c.nombre }}, sin importar la zona horaria de tu dispositivo.</p>
            </form>

            <div class="resultado" [attr.data-tono]="presentacion().tono" [attr.data-motivo]="resultado()?.motivo ?? null" data-testid="picoplaca-resultado" aria-live="polite">
              <ng-icon [name]="presentacion().icono" size="32" strokeWidth="1.5" aria-hidden="true" />
              <div>
                <h2>{{ presentacion().titulo }}</h2>
                <p>{{ presentacion().detalle }}</p>
              </div>
            </div>

            @if (resultado(); as r) {
              @if (r.regla; as regla) {
                <dl class="detalle" data-testid="picoplaca-detalle">
                  <div><dt>Día consultado</dt><dd>{{ fechaLarga(r.momento.fecha) }}, {{ horaLegible(r.momento.hora) }}</dd></div>
                  <div><dt>Horario de la restricción</dt><dd>{{ horaLegible(regla.hora_inicio) }} a {{ horaLegible(regla.hora_fin) }}</dd></div>
                  <div><dt>Restringe</dt><dd><span class="mono">{{ lista(regla.digitos) }}</span> por {{ posicion(regla.posicion_digito) }}</dd></div>
                  @if (r.exenciones.length) {
                    <div><dt>Exenciones registradas</dt><dd>{{ exenciones(r.exenciones) }}</dd></div>
                  }
                  @if (r.diaNoHabil; as festivo) {
                    <div><dt>Día no hábil</dt><dd>{{ festivo.descripcion }} · {{ festivo.fuente_normativa }} <qx-badge-verificacion [verificado]="festivo.verificado" describe="que-es-pendiente-pp" /></dd></div>
                  }
                  <div><dt>Fuente</dt><dd>{{ regla.fuente_normativa }} <qx-badge-verificacion [verificado]="regla.verificado" describe="que-es-pendiente-pp" /></dd></div>
                </dl>
              }
            }

            <qx-recordatorio-toggle [candidato]="candidato()" />

            <section class="semana" aria-labelledby="titulo-semana" data-testid="picoplaca-semana">
              <h2 id="titulo-semana">La semana en {{ c.nombre }}</h2>
              <p class="ayuda">{{ etiquetaTipo(tipo()) }}. Toca un día para consultarlo.</p>
              <ul class="dias">
                @for (d of semana(); track d.diaSemana) {
                  <li>
                    <button
                      type="button"
                      class="dia"
                      [class.consultado]="d.fecha === fecha()"
                      [class.tuyo]="esTuDia(d)"
                      [attr.aria-pressed]="d.fecha === fecha()"
                      [attr.data-testid]="'semana-dia-' + d.diaSemana"
                      (click)="fecha.set(d.fecha)"
                    >
                      <span class="nombre">{{ nombreDia(d.diaSemana) }}</span>
                      <span class="fecha">{{ fechaCorta(d.fecha) }}</span>
                      @if (d.regla && d.diaNoHabil && !d.regla.aplica_dias_no_habiles) {
                        <span class="libre">Festivo</span>
                      } @else if (d.regla) {
                        <span class="digitos mono">{{ d.regla.digitos.join(' · ') }}</span>
                      } @else {
                        <span class="libre">Sin restricción</span>
                      }
                      @if (esTuDia(d)) {
                        <span class="marca">Tu placa</span>
                      }
                    </button>
                  </li>
                }
              </ul>
              @if (fuenteSemana(); as fuente) {
                <p class="ayuda">Fuente: {{ fuente.texto }} <qx-badge-verificacion [verificado]="fuente.verificado" describe="que-es-pendiente-pp" /></p>
              }
              <p id="que-es-pendiente-pp" class="ayuda">
                «Pendiente de verificación»: el dato está registrado pero aún no se cotejó con el decreto oficial.
                Esta consulta es informativa y no reemplaza la norma ni las señales de tránsito.
              </p>
            </section>
          } @else {
            <qx-estado-vacio titulo="Sin ciudades activas" frase="Todavía no hay una ciudad con reglas de pico y placa habilitada." />
          }
        }
        @case ('sin_configurar') {
          <qx-estado-vacio titulo="Consulta no disponible en este entorno" frase="Esta instalación no está conectada a la base de datos. No calculamos con reglas inventadas." />
        }
        @case ('sin_conexion') {
          <qx-estado-vacio titulo="Sin conexión" frase="Necesitas conexión para descargar las reglas vigentes. Inténtalo de nuevo cuando tengas señal.">
            <qx-boton accion variante="secundaria" testid="btn-reintentar-pp" (pulsado)="reintentar()">Intentar de nuevo</qx-boton>
          </qx-estado-vacio>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos cargar las reglas" frase="Intenta de nuevo en un momento.">
            <qx-boton accion variante="secundaria" testid="btn-reintentar-pp" (pulsado)="reintentar()">Intentar de nuevo</qx-boton>
          </qx-estado-vacio>
        }
        @default {
          <div aria-busy="true" class="cargando"><qx-esqueleto [lineas]="5" /><span class="qx-visually-hidden" role="status">Cargando reglas</span></div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    h1, h2, p { margin: 0; }
    .volver { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .privado { display: flex; gap: var(--qx-space-2); align-items: center; margin-block: var(--qx-space-2) var(--qx-space-5); color: var(--qx-text-muted); }
    .consulta { display: grid; gap: var(--qx-space-4); }
    label, legend { display: block; font-weight: var(--qx-weight-bold); color: var(--qx-text); margin-bottom: var(--qx-space-1); }
    fieldset { border: 0; margin: 0; padding: 0; }
    input[type='text'], input[type='date'], input[type='time'] {
      width: 100%; box-sizing: border-box; min-height: var(--qx-tap-min); padding-inline: var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
    }
    #placa { font-family: var(--qx-font-mono); font-size: 24px; letter-spacing: 0.12em; text-transform: uppercase; max-width: 14ch; }
    .ayuda { font-size: var(--qx-size-sm); color: var(--qx-text-muted); margin-top: var(--qx-space-1); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .chip {
      position: relative; display: inline-flex; align-items: center; min-height: var(--qx-tap-min); margin: 0; padding-inline: var(--qx-space-4);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); cursor: pointer; font-weight: var(--qx-weight-regular);
    }
    .chip input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
    .chip.elegido { background: var(--qx-btn-bg); color: var(--qx-btn-fg); border-color: var(--qx-btn-bg); font-weight: var(--qx-weight-bold); }
    .chip:has(input:focus-visible) { box-shadow: var(--qx-focus-ring); }
    .momento { display: grid; grid-template-columns: 1fr 1fr; gap: var(--qx-space-3); align-items: end; }
    .momento qx-boton { grid-column: 1 / -1; }
    .resultado {
      display: flex; gap: var(--qx-space-3); align-items: flex-start; margin-top: var(--qx-space-5); padding: var(--qx-space-4);
      border-radius: var(--qx-radius); border-left: 4px solid var(--qx-neutral-fill); background: var(--qx-neutral-bg); color: var(--qx-neutral);
    }
    .resultado h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .resultado[data-tono='restringe'] { background: var(--qx-warning-bg); border-color: var(--qx-warning-fill); color: var(--qx-warning); }
    .resultado[data-tono='libre'] { background: var(--qx-success-bg); border-color: var(--qx-success-fill); color: var(--qx-success); }
    .resultado ng-icon { flex: none; }
    .detalle { display: grid; gap: var(--qx-space-2); margin: var(--qx-space-4) 0 0; }
    .detalle div { display: grid; gap: 2px; }
    dt { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    dd { margin: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-2); align-items: center; }
    .mono { font-family: var(--qx-font-mono); }
    .semana { margin-top: var(--qx-space-7); }
    .dias { list-style: none; margin: var(--qx-space-4) 0 var(--qx-space-3); padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: var(--qx-space-2); }
    .dia {
      display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; min-height: 96px; padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; text-align: left;
      transition: border-color 150ms, background-color 150ms;
    }
    .dia:hover { border-color: var(--qx-text-link); }
    .nombre { font-weight: var(--qx-weight-bold); color: var(--qx-text); text-transform: capitalize; }
    .fecha, .libre { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .digitos { font-size: var(--qx-size-body); color: var(--qx-text); }
    .dia.consultado { border: 2px solid var(--qx-text-link); background: var(--qx-bg-subtle); }
    .marca { margin-top: auto; padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-text-body); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    @media (min-width: 640px) {
      .momento { grid-template-columns: 1fr 1fr auto; }
      .momento qx-boton { grid-column: auto; }
      .detalle div { grid-template-columns: 12rem 1fr; }
    }
  `,
})
export class PicoPlacaComponent {
  protected readonly catalogo = inject(CatalogoService);

  protected readonly tipos = Constants.public.Enums.tipo_vehiculo;
  protected readonly placa = signal('');
  protected readonly tipo = signal<TipoVehiculo>('carro');
  protected readonly fecha = signal('');
  protected readonly hora = signal('');

  protected readonly ciudad = computed(() => this.catalogo.ciudades()[0] ?? null);

  protected readonly resultado = computed<ResultadoPicoPlaca | null>(() => {
    const ciudad = this.ciudad();
    if (!ciudad || this.catalogo.estadoPicoPlaca() !== 'listo') return null;
    if (this.tipo() !== 'bicicleta' && this.placa().length < 6) return null;
    try {
      return evaluarPicoPlaca({
        placa: this.placa(),
        tipoVehiculo: this.tipo(),
        fechaHora: `${this.fecha()}T${this.hora()}`,
        ciudad,
        reglas: this.catalogo.reglas(),
        diasNoHabiles: this.catalogo.diasNoHabiles(),
      });
    } catch {
      return null;
    }
  });

  protected readonly presentacion = computed<Presentacion>(() => this.presentar(this.resultado()));

  /** Lo que se ofrecería recordar (sin placa) cuando la consulta en curso es válida. */
  protected readonly candidato = computed<RecordatorioDigito | null>(() => {
    const ciudad = this.ciudad();
    const r = this.resultado();
    if (!ciudad || !r || r.motivo === 'placa_invalida' || r.motivo === 'tipo_no_regulado') return null;
    return recordatorioDesdeConsulta({ placa: this.placa(), tipoVehiculo: this.tipo(), ciudad, reglas: this.catalogo.reglas(), fecha: r.momento.fecha });
  });

  protected readonly semana = computed<readonly DiaDeSemana[]>(() => {
    const ciudad = this.ciudad();
    const fecha = momentoEnZona(`${this.fecha()}T00:00`)?.fecha;
    if (!ciudad || !fecha) return [];
    return semanaDePicoPlaca(fecha, ciudad.codigo_dane, this.tipo(), this.catalogo.reglas(), this.catalogo.diasNoHabiles());
  });

  protected readonly fuenteSemana = computed(() => {
    const reglas = this.semana().flatMap((d) => (d.regla ? [d.regla] : []));
    const primera = reglas[0];
    return primera ? { texto: primera.fuente_normativa, verificado: reglas.every((r) => r.verificado) } : null;
  });

  constructor() {
    this.ponerAhora();
    void this.catalogo.cargarPicoPlaca();
    inject(DestroyRef).onDestroy(() => this.placa.set(''));
  }

  protected ponerAhora(): void {
    const ahora = momentoEnZona(new Date(), this.ciudad()?.timezone || ZONA_POR_DEFECTO);
    if (!ahora) return;
    this.fecha.set(ahora.fecha);
    this.hora.set(ahora.hora);
  }

  protected alEscribirPlaca(evento: Event): void {
    const campo = evento.target as HTMLInputElement;
    const limpia = normalizarPlaca(campo.value).slice(0, 6);
    campo.value = limpia;
    this.placa.set(limpia);
  }

  protected valorDe(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected reintentar(): void {
    void this.catalogo.cargarPicoPlaca(true);
  }

  protected esTuDia(dia: DiaDeSemana): boolean {
    const r = this.resultado();
    if (!dia.regla || !r || r.motivo === 'placa_invalida' || r.motivo === 'tipo_no_regulado') return false;
    const digitos = this.placa().replace(/\D/g, '');
    const digito = Number(dia.regla.posicion_digito === 'primero' ? digitos[0] : digitos[digitos.length - 1]);
    return dia.regla.digitos.includes(digito);
  }

  protected etiquetaTipo(tipo: TipoVehiculo): string {
    return ETIQUETA_TIPO[tipo];
  }

  protected nombreDia(diaSemana: number): string {
    return DIAS[diaSemana - 1] ?? '';
  }

  protected fechaCorta(fecha: string): string {
    return FECHA_CORTA.format(aFecha(fecha));
  }

  protected fechaLarga(fecha: string): string {
    return FECHA_LARGA.format(aFecha(fecha));
  }

  protected horaLegible(hora: string): string {
    const [h = '0', m = '0'] = hora.split(':');
    return HORA.format(new Date(Date.UTC(1970, 0, 1, Number(h), Number(m))));
  }

  protected lista(digitos: readonly number[]): string {
    return LISTA.format(digitos.map(String));
  }

  protected posicion(posicion: PosicionDigito): string {
    return POSICION[posicion];
  }

  protected exenciones(lista: readonly string[]): string {
    const legibles: Readonly<Record<string, string>> = { electrico: 'eléctricos', hibrido: 'híbridos' };
    return LISTA.format(lista.map((e) => legibles[e] ?? e.replace(/_/g, ' ')));
  }

  private presentar(r: ResultadoPicoPlaca | null): Presentacion {
    const neutral = (titulo: string, detalle: string): Presentacion => ({ tono: 'neutral', icono: 'lucideCircleHelp', titulo, detalle });
    const libre = (titulo: string, detalle: string): Presentacion => ({ tono: 'libre', icono: 'lucideCircleCheck', titulo, detalle });
    const ciudad = this.ciudad()?.nombre ?? '';
    if (!r) {
      if (!this.fecha() || !this.hora()) return neutral('Elige fecha y hora', 'Usa «Ahora» para consultar el momento actual.');
      return neutral('Escribe la placa', 'Con la placa completa te decimos al instante si tiene restricción.');
    }
    const dia = DIAS[r.momento.diaSemana - 1] ?? '';
    const regla = r.regla;
    const tipo = ETIQUETA_TIPO[this.tipo()].toLowerCase();
    switch (r.motivo) {
      case 'aplica':
        return {
          tono: 'restringe',
          icono: 'lucideCircleAlert',
          titulo: 'Tiene pico y placa',
          detalle: `El ${dia} en ${ciudad} no pueden circular placas con ${this.posicion(regla!.posicion_digito)} ${this.lista(regla!.digitos)}, de ${this.horaLegible(regla!.hora_inicio)} a ${this.horaLegible(regla!.hora_fin)}. Tu placa tiene ${this.posicion(regla!.posicion_digito)} ${r.digito}.`,
        };
      case 'digito_no_restringido':
        return libre('No tiene pico y placa', `El ${dia} la restricción es para ${this.posicion(regla!.posicion_digito)} ${this.lista(regla!.digitos)}. Tu placa tiene ${this.posicion(regla!.posicion_digito)} ${r.digito}.`);
      case 'fuera_de_horario':
        return libre('No tiene pico y placa a esa hora', `Tu placa sí tiene restricción el ${dia}, pero solo de ${this.horaLegible(regla!.hora_inicio)} a ${this.horaLegible(regla!.hora_fin)}.`);
      case 'dia_sin_restriccion':
        return libre('No hay pico y placa ese día', `Los ${dia} no hay restricción registrada para ${tipo} en ${ciudad}.`);
      case 'dia_no_habil':
        return libre('No hay pico y placa: es día festivo', `${r.diaNoHabil?.descripcion ?? 'Día no hábil'}. Ese día la restricción no aplica.`);
      case 'sin_regla_vigente':
        return neutral('Sin regla vigente para esa fecha', `No hay una rotación de pico y placa registrada para el ${this.fechaLarga(r.momento.fecha)} en ${ciudad}.`);
      case 'placa_invalida':
        return neutral('Revisa la placa', this.tipo() === 'moto' ? 'Una placa de moto tiene tres letras, dos números y una letra, como ABC12D.' : 'Una placa de carro tiene tres letras y tres números, como ABC123.');
      case 'tipo_no_regulado':
        return neutral('Sin pico y placa para este tipo de vehículo', `No hay reglas registradas para ${tipo} en ${ciudad}.`);
      case 'digito_desconocido':
        return neutral('Revisa la placa', 'No pudimos leer el dígito que decide la restricción.');
    }
  }
}
