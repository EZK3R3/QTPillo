import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { problemasDeVocabulario, volcarTextoYAtributos } from '../../compartido/institucional/vocabulario.fixtures';
import { ContactoComponent } from './contacto.component';
import { AMPLIACION_PQRSD, PLAZOS_DATOS, PLAZOS_PQRSD, QUE_INCLUIR, textoPlazo, textoPlazoDatos } from './contacto.contenido';

async function montar() {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ContactoComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const normalizar = (texto: string | null | undefined) => (texto ?? '').replace(/\s+/g, ' ').trim();
const texto = (el: HTMLElement, testid: string) => normalizar(el.querySelector(`[data-testid="${testid}"]`)?.textContent);

describe('plazos de /contacto (R1.10)', () => {
  it('Ley 1755 de 2015, art. 14: 15, 10 y 30 días hábiles, y la ampliación no pasa del doble', () => {
    expect(PLAZOS_PQRSD.map((p) => p.diasHabiles)).toEqual([15, 10, 30]);
    expect(PLAZOS_PQRSD.map(textoPlazo)).toEqual([
      'Petición general, queja, reclamo, sugerencia o denuncia: 15 días hábiles.',
      'Petición de documentos o de información: 10 días hábiles.',
      'Consulta sobre temas a nuestro cargo: 30 días hábiles.',
    ]);
    expect(AMPLIACION_PQRSD).toContain('no puede ser mayor al doble del plazo inicial');
  });

  it('Ley 1581 de 2012: consultas en 10 días hábiles más 5, reclamos en 15 más 8', () => {
    expect(PLAZOS_DATOS).toEqual({ consultas: { diasHabiles: 10, ampliacion: 5 }, reclamos: { diasHabiles: 15, ampliacion: 8 } });
    expect(textoPlazoDatos(PLAZOS_DATOS.consultas)).toBe('te respondemos en 10 días hábiles, ampliables hasta 5 días hábiles más.');
    expect(textoPlazoDatos(PLAZOS_DATOS.reclamos)).toBe('te respondemos en 15 días hábiles, ampliables hasta 8 días hábiles más.');
  });

  it('pide no incluir el enlace ni el código de acceso que llegan por correo', () => {
    expect(QUE_INCLUIR.at(-1)).toBe('Nunca incluyas el enlace ni el código de acceso que recibas por correo.');
  });
});

describe('ContactoComponent', () => {
  it('pantalla con h1, sin insignia ni avisos de demostración, y «Lo esencial» que empieza por cómo escribirnos', async () => {
    const el = await montar();
    expect(el.querySelector('[data-testid="pantalla-contacto"] h1')?.textContent?.trim()).toBe('Contacto y PQRSD');
    expect(el.querySelector('[data-testid="contacto-demostracion"]')).toBeNull();
    expect(el.querySelector('[data-testid="contacto-datos-demostracion"]')).toBeNull();
    expect(el.textContent).not.toMatch(/demostraci|no reciben mensajes|\.example|01 8000|000 0000|Carrera 00|@QTPilloCO|código postal/i);
    const esencial = [...el.querySelectorAll('[data-testid="contacto-esencial"] li')].map((li) => normalizar(li.textContent));
    expect(esencial).toEqual([
      'Escríbenos por correo para presentar peticiones, quejas, reclamos, sugerencias y denuncias.',
      'La ley fija el plazo para responder: 15 días hábiles para una petición general.',
      'Para temas de tus datos personales, usa el canal de protección de datos.',
      'QTPillo no atiende emergencias: llama al 123.',
    ]);
  });

  it('canales de atención: entidad, correo, horario, domicilio y responsable; sin teléfonos propios', async () => {
    const el = await montar();
    expect(texto(el, 'contacto-entidad')).toBe('Centro de Atención QTPillo');
    expect(texto(el, 'contacto-correo-atencion')).toBe('atencion@qtpillo.com');
    expect(texto(el, 'contacto-horario')).toBe(
      'Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos. Los plazos se cuentan en días hábiles.',
    );
    expect(texto(el, 'contacto-domicilio')).toBe('Medellín, Antioquia, Colombia');
    expect(texto(el, 'contacto-responsable')).toBe('Organismo de tránsito del piloto');
    for (const retirado of ['contacto-linea-gratuita', 'contacto-conmutador']) {
      expect(el.querySelector(`[data-testid="${retirado}"]`), retirado).toBeNull();
    }
    // Ningún data-testid se repite en la página.
    const testids = [...el.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid'));
    expect(new Set(testids).size).toBe(testids.length);
  });

  it('los cuatro correos @qtpillo.com son mailto: con objetivo táctil de 44 px', async () => {
    const el = await montar();
    const correos = [...el.querySelectorAll('[data-testid^="contacto-correo-"] a')].map((a) => [
      a.closest('[data-testid]')?.getAttribute('data-testid'),
      a.getAttribute('href'),
      a.className,
    ]);
    expect(correos).toEqual([
      ['contacto-correo-atencion', 'mailto:atencion@qtpillo.com', 'tactil'],
      ['contacto-correo-datos', 'mailto:datos.personales@qtpillo.com', 'tactil'],
      ['contacto-correo-accesibilidad', 'mailto:accesibilidad@qtpillo.com', 'tactil'],
      ['contacto-correo-notificaciones', 'mailto:notificaciones.judiciales@qtpillo.com', 'tactil'],
    ]);
  });

  it('redes oficiales de Quipux con íconos, nombradas como tales y con testids propios de la página', async () => {
    const el = await montar();
    const redes = el.querySelector('[data-testid="contacto-canales"] [data-testid="contacto-redes"]');
    expect(redes?.getAttribute('aria-label')).toBe('Redes sociales de Quipux');
    expect([...(redes?.querySelectorAll('a') ?? [])].map((a) => [a.getAttribute('data-testid'), normalizar(a.textContent)])).toEqual([
      ['contacto-red-linkedin', 'Quipux en LinkedIn (abre en otra pestaña)'],
      ['contacto-red-instagram', 'Quipux en Instagram (abre en otra pestaña)'],
      ['contacto-red-facebook', 'Quipux en Facebook (abre en otra pestaña)'],
      ['contacto-red-x', 'Quipux en X (abre en otra pestaña)'],
    ]);
    expect(normalizar(el.querySelector('[data-testid="contacto-canales"]')?.textContent)).toContain(
      'Redes sociales de Quipux, operador tecnológico de QTPillo',
    );
  });

  it('solo se pueden marcar la Línea 123 y Signos en Red', async () => {
    const el = await montar();
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(hrefs.filter((h) => h.startsWith('tel:'))).toEqual(['tel:123', 'tel:+576016651304']);
    expect(el.querySelector('[data-testid="contacto-tel-123"]')?.textContent?.trim()).toBe('Llamar al 123');
    expect(el.querySelector('[data-testid="contacto-tel-signos"]')?.textContent?.trim()).toBe('601 665 1304');
    // Los enlaces que no van dentro de una frase llevan objetivo táctil de 44 px (`.marcar` o `.tactil`).
    const emergencias = [...el.querySelectorAll('[data-testid="contacto-emergencias"] p:last-child a')];
    expect(emergencias.map((a) => a.getAttribute('data-testid'))).toEqual(['contacto-tel-123', 'contacto-enlace-nuse']);
    expect(emergencias.map((a) => a.className)).toEqual(['marcar', 'tactil']);
  });

  it('PQRSD con plazos, datos personales con SIC tras el responsable, emergencias y operador', async () => {
    const el = await montar();
    const plazos = [...el.querySelectorAll('[data-testid="contacto-plazos"] li')].map((li) => normalizar(li.textContent));
    expect(plazos).toEqual([...PLAZOS_PQRSD.map(textoPlazo), AMPLIACION_PQRSD]);
    expect(normalizar(el.querySelector('[data-testid="contacto-pqrsd"]')?.textContent)).toContain('(Ley 1755 de 2015, artículo 14)');
    expect(texto(el, 'contacto-plazo-consultas')).toBe('Consultas: te respondemos en 10 días hábiles, ampliables hasta 5 días hábiles más.');
    expect(texto(el, 'contacto-plazo-reclamos')).toBe('Reclamos: te respondemos en 15 días hábiles, ampliables hasta 8 días hábiles más.');
    expect(texto(el, 'contacto-sic')).toBe(
      'Después de hacer tu consulta o tu reclamo ante nosotros, puedes acudir a la Superintendencia de Industria y Comercio (abre en otra pestaña).',
    );
    expect(el.querySelector('[data-testid="contacto-politica"]')?.getAttribute('href')).toBe('/privacidad/politica');
    expect(normalizar(el.querySelector('[data-testid="contacto-emergencias"]')?.textContent)).toContain(
      'QTPillo no es un canal de emergencias.',
    );
    expect(normalizar(el.querySelector('[data-testid="contacto-operador"]')?.textContent)).toContain(
      'Quipux S.A.S. desarrolla y opera la tecnología de QTPillo.',
    );
  });

  it('enlaces externos solo https:// verificados, en otra pestaña y con rel seguro', async () => {
    const el = await montar();
    const externos = [...el.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')];
    expect(externos.map((a) => a.getAttribute('href'))).toEqual([
      'https://www.linkedin.com/company/quipux/',
      'https://www.instagram.com/quipux/',
      'https://www.facebook.com/Quipux.co/',
      'https://x.com/quipux_co',
      'https://www.policia.gov.co/index.php/directorio/oficina-del-nuse',
      'https://sedeelectronica.sic.gov.co/temas/proteccion-de-datos-personales',
      'https://mintic.gov.co/portal/inicio/Sala-de-prensa/Noticias/405731:Signos-en-Red-ya-presta-sus-servicios-a-la-comunidad-sorda-de-Colombia',
      'https://www.convertic.gov.co/',
      'https://www.quipux.com/',
    ]);
    for (const a of externos) expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('sin vocabulario del motor, jerga técnica ni porcentajes', async () => {
    const el = await montar();
    expect(problemasDeVocabulario(volcarTextoYAtributos(el))).toEqual([]);
  });
});
