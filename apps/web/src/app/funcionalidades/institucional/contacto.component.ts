import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { CONTACTO_INSTITUCIONAL, LINEA_EMERGENCIAS, TELEFONO_SIGNOS_EN_RED } from '../../compartido/institucional/contacto-institucional';
import {
  canalesDeAtencion,
  direccionCompleta,
  enlaceCanal,
  textoRedes,
} from '../../compartido/institucional/contacto-institucional.logica';
import { enlaceOficial } from '../../compartido/institucional/enlaces-oficiales';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import {
  AMPLIACION_PQRSD,
  ESENCIAL_CONTACTO,
  PLAZO_ACCESIBILIDAD,
  PLAZOS_DATOS,
  PLAZOS_PQRSD,
  QUE_INCLUIR,
  TIPOS_PQRSD,
  textoPlazo,
  textoPlazoDatos,
} from './contacto.contenido';

/**
 * `/contacto`: canales de atención, horario y sede, PQRSD con los plazos de la Ley 1755 de 2015 (art. 14), protección de
 * datos con los de la Ley 1581 de 2012 (arts. 14 a 16), emergencias, accesibilidad, notificaciones judiciales y el
 * operador tecnológico. Los canales son de demostración y se muestran como texto: solo la Línea 123 y Signos en Red,
 * que son reales, se pueden marcar. Enlaces externos a sitios oficiales verificados, en otra pestaña.
 */
@Component({
  selector: 'qx-contacto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, EncabezadoPaginaComponent],
  template: `
    <div class="qx-container-narrow contacto" data-testid="pantalla-contacto">
      <qx-encabezado-pagina
        titulo="Contacto y PQRSD"
        bajada="Canales de atención, horarios y cómo presentar peticiones, quejas, reclamos, sugerencias y denuncias."
      >
        <span class="insignia" data-testid="contacto-demostracion">Datos de demostración</span>
      </qx-encabezado-pagina>

      <section class="esencial" aria-labelledby="contacto-esencial" data-testid="contacto-esencial">
        <h2 id="contacto-esencial">Lo esencial</h2>
        <ul>
          @for (frase of esencial; track $index) {
            <li>{{ frase }}</li>
          }
        </ul>
      </section>

      <section aria-labelledby="contacto-canales" data-testid="contacto-canales">
        <h2 id="contacto-canales">Canales de atención</h2>
        <dl>
          <dt>Correo</dt>
          <dd data-testid="contacto-correo-atencion">{{ contacto.correos.atencion }}</dd>
          <dt>Línea gratuita nacional</dt>
          <dd data-testid="contacto-linea-gratuita">{{ contacto.telefonos.lineaGratuita }}</dd>
          <dt>Conmutador</dt>
          <dd data-testid="contacto-conmutador">{{ contacto.telefonos.conmutador }}</dd>
          <dt>Atención presencial</dt>
          <dd>{{ direccion }}.</dd>
          <dt>Horario</dt>
          <dd data-testid="contacto-horario">{{ contacto.horario }}. Los plazos se cuentan en días hábiles.</dd>
          <dt>Redes sociales</dt>
          <dd data-testid="contacto-redes">{{ redes }}.</dd>
        </dl>
        <p>Son datos de demostración del piloto: todavía no reciben mensajes ni llamadas.</p>
      </section>

      <section aria-labelledby="contacto-pqrsd" data-testid="contacto-pqrsd">
        <h2 id="contacto-pqrsd">Peticiones, quejas, reclamos, sugerencias y denuncias</h2>
        <ul>
          @for (t of tipos; track t.tipo) {
            <li><strong>{{ t.tipo }}:</strong> {{ t.significado }}</li>
          }
        </ul>
        <p>
          Puedes presentarla por cualquiera de los canales. El derecho de petición también se puede ejercer ante
          organizaciones privadas (Ley 1755 de 2015, artículo 32).
        </p>
        <h3 id="contacto-plazos">Plazos para responder</h3>
        <p>Se cuentan en días hábiles desde que recibimos tu petición (Ley 1755 de 2015, artículo 14).</p>
        <ul aria-labelledby="contacto-plazos" data-testid="contacto-plazos">
          @for (p of plazos; track p.caso) {
            <li>{{ textoPlazo(p) }}</li>
          }
          <li>{{ ampliacion }}</li>
        </ul>
      </section>

      <section aria-labelledby="contacto-incluir">
        <h2 id="contacto-incluir">Qué incluir en tu petición</h2>
        <ul>
          @for (frase of queIncluir; track $index) {
            <li>{{ frase }}</li>
          }
        </ul>
        <p>Si a tu petición le falta algo, te lo pedimos. No la rechazamos por eso.</p>
      </section>

      <section class="emergencias" aria-labelledby="contacto-emergencias" data-testid="contacto-emergencias">
        <h2 id="contacto-emergencias">Emergencias</h2>
        <p>
          QTPillo no es un canal de emergencias. Si hay un accidente, una persona herida o un peligro inmediato, llama a la
          Línea 123.
        </p>
        <p>
          <a class="marcar" [href]="enlace123" data-testid="contacto-tel-123">Llamar al 123</a>
          <a class="tactil" [href]="nuse.url" target="_blank" rel="noopener noreferrer" data-testid="contacto-enlace-nuse"
            >{{ nuse.etiqueta }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
          >
        </p>
      </section>

      <section aria-labelledby="contacto-datos" data-testid="contacto-datos">
        <h2 id="contacto-datos">Protección de datos personales</h2>
        <ul>
          <li><strong>Canal:</strong> {{ contacto.correos.datosPersonales }}</li>
          <li data-testid="contacto-plazo-consultas"><strong>Consultas:</strong> {{ plazoConsultas }}</li>
          <li data-testid="contacto-plazo-reclamos"><strong>Reclamos:</strong> {{ plazoReclamos }}</li>
        </ul>
        <p data-testid="contacto-sic">
          Después de hacer tu consulta o tu reclamo ante nosotros, puedes acudir a la
          <a [href]="sic.url" target="_blank" rel="noopener noreferrer"
            >Superintendencia de Industria y Comercio<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
          >.
        </p>
        <p>
          Encuentras más información en la
          <a routerLink="/privacidad/politica" data-testid="contacto-politica">Política de privacidad y tratamiento de datos</a>,
          dentro del <a routerLink="/privacidad">Centro de privacidad</a>.
        </p>
      </section>

      <section aria-labelledby="contacto-accesibilidad" data-testid="contacto-accesibilidad">
        <h2 id="contacto-accesibilidad">Accesibilidad</h2>
        <ul>
          <li><strong>Canal:</strong> {{ contacto.correos.accesibilidad }}</li>
          <li>Cuéntanos qué barrera encontraste. Te respondemos en máximo {{ plazoAccesibilidad }} días hábiles.</li>
        </ul>
        <p>
          Si eres una persona sorda, puedes usar Signos en Red, servicio gratuito de interpretación en Lengua de Señas
          Colombiana del MinTIC. Teléfono:
          <a class="marcar" [href]="enlaceSignos" data-testid="contacto-tel-signos">{{ telefonoSignos }}</a>.
          <a [href]="signos.url" target="_blank" rel="noopener noreferrer"
            >{{ signos.etiqueta }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
          >
        </p>
        <p>
          Si necesitas un lector de pantalla o un magnificador, puedes descargarlos gratis en
          <a [href]="convertic.url" target="_blank" rel="noopener noreferrer"
            >ConVerTIC<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
          >.
        </p>
      </section>

      <section aria-labelledby="contacto-notificaciones">
        <h2 id="contacto-notificaciones">Notificaciones judiciales</h2>
        <p><strong>Correo:</strong> {{ contacto.correos.notificacionesJudiciales }}</p>
      </section>

      <section aria-labelledby="contacto-operador" data-testid="contacto-operador">
        <h2 id="contacto-operador">Operador tecnológico</h2>
        <p>
          {{ contacto.operador.nombre }} {{ contacto.operador.papel }}. {{ contacto.operador.direccion }}.
          <a [href]="contacto.operador.sitio" target="_blank" rel="noopener noreferrer"
            >{{ contacto.operador.etiquetaSitio }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
          >
        </p>
        <p>Para peticiones sobre QTPillo, usa los canales de esta página.</p>
      </section>

      <section aria-labelledby="contacto-demostracion-datos" data-testid="contacto-datos-demostracion">
        <h2 id="contacto-demostracion-datos">Datos de contacto de demostración</h2>
        <p>Estos son datos de demostración del piloto: no corresponden a una entidad real y no reciben mensajes ni llamadas.</p>
        <dl>
          <dt>Entidad</dt>
          <dd>{{ contacto.entidad }}</dd>
          <dt>Responsable del tratamiento de datos</dt>
          <dd data-testid="contacto-responsable">{{ contacto.responsable }}</dd>
          <dt>Dirección</dt>
          <dd>{{ direccion }}</dd>
          <dt>Código postal</dt>
          <dd>{{ contacto.sede.codigoPostal }}</dd>
          <dt>Horario de atención presencial y telefónica</dt>
          <dd>{{ contacto.horario }}</dd>
          @for (canal of canales; track canal.id) {
            <dt>{{ canal.etiqueta }}</dt>
            <dd [attr.data-testid]="'contacto-demo-' + canal.id">{{ canal.valor }}</dd>
          }
          <dt>Línea anticorrupción</dt>
          <dd>{{ contacto.lineaAnticorrupcion }}</dd>
          <dt>Redes sociales</dt>
          <dd>{{ redes }}</dd>
        </dl>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .contacto { display: grid; gap: var(--qx-space-6); }
    .insignia {
      display: inline-flex; align-items: center; padding: var(--qx-space-1) var(--qx-space-3); border-radius: var(--qx-radius-pill);
      background: var(--qx-warning-bg); color: var(--qx-warning); font-weight: var(--qx-weight-bold);
    }
    h2 { margin: 0 0 var(--qx-space-3); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    h3 { margin: var(--qx-space-4) 0 var(--qx-space-2); font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    p { margin: var(--qx-space-2) 0 0; }
    ul { margin: 0; padding-left: var(--qx-space-5); }
    li + li { margin-top: var(--qx-space-1); }
    dl { display: grid; gap: var(--qx-space-1); margin: 0; }
    dt { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    dd { margin: 0 0 var(--qx-space-2); overflow-wrap: anywhere; }
    .esencial { padding: var(--qx-space-4) var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    /* Objetivo táctil de 44 px para los enlaces que no van dentro de una frase; el texto puede envolver. */
    .marcar, .tactil { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); }
    .marcar { min-width: var(--qx-tap-min); margin-right: var(--qx-space-3); font-weight: var(--qx-weight-bold); }
    .emergencias { padding: var(--qx-space-4) var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-danger-bg); }
    .emergencias h2, .emergencias p { color: var(--qx-danger); }
    .emergencias a { color: var(--qx-danger); }
  `,
})
export class ContactoComponent {
  protected readonly contacto = CONTACTO_INSTITUCIONAL;
  protected readonly direccion = direccionCompleta(CONTACTO_INSTITUCIONAL.sede);
  protected readonly redes = textoRedes(CONTACTO_INSTITUCIONAL.redes, CONTACTO_INSTITUCIONAL.demostracion);
  protected readonly canales = canalesDeAtencion(CONTACTO_INSTITUCIONAL);
  protected readonly esencial = ESENCIAL_CONTACTO;
  protected readonly tipos = TIPOS_PQRSD;
  protected readonly plazos = PLAZOS_PQRSD;
  protected readonly ampliacion = AMPLIACION_PQRSD;
  protected readonly queIncluir = QUE_INCLUIR;
  protected readonly plazoConsultas = textoPlazoDatos(PLAZOS_DATOS.consultas);
  protected readonly plazoReclamos = textoPlazoDatos(PLAZOS_DATOS.reclamos);
  protected readonly plazoAccesibilidad = PLAZO_ACCESIBILIDAD;
  protected readonly textoPlazo = textoPlazo;

  protected readonly enlace123 = enlaceCanal({ tipo: 'telefono', numero: LINEA_EMERGENCIAS }, CONTACTO_INSTITUCIONAL.demostracion);
  protected readonly telefonoSignos = TELEFONO_SIGNOS_EN_RED;
  protected readonly enlaceSignos = enlaceCanal({ tipo: 'telefono', numero: TELEFONO_SIGNOS_EN_RED }, CONTACTO_INSTITUCIONAL.demostracion);
  protected readonly nuse = enlaceOficial('linea-123');
  protected readonly sic = enlaceOficial('sic-proteccion-datos');
  protected readonly signos = enlaceOficial('signos-en-red');
  protected readonly convertic = enlaceOficial('convertic');
}
