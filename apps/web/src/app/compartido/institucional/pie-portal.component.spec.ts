import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PiePortalComponent } from './pie-portal.component';
import { problemasDeVocabulario, volcarTextoYAtributos } from './vocabulario.fixtures';

/** `matchMedia` falso (jsdom no lo trae) con el que se simula el ancho de escritorio y sus cambios. */
function simularAncho(escritorio: boolean) {
  const oyentes = new Set<(e: { matches: boolean }) => void>();
  const consulta = {
    matches: escritorio,
    addEventListener: (_tipo: string, oyente: (e: { matches: boolean }) => void) => oyentes.add(oyente),
    removeEventListener: (_tipo: string, oyente: (e: { matches: boolean }) => void) => oyentes.delete(oyente),
  };
  const matchMedia = vi.fn(() => consulta);
  Object.defineProperty(window, 'matchMedia', { value: matchMedia, configurable: true, writable: true });
  return {
    matchMedia,
    cambiar: (matches: boolean) => {
      consulta.matches = matches;
      for (const oyente of oyentes) oyente({ matches });
    },
    oyentes,
  };
}

async function montar() {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(PiePortalComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

const normalizar = (texto: string | null | undefined) => (texto ?? '').replace(/\s+/g, ' ').trim();

describe('PiePortalComponent (pie ciudadano, R1.4 a R1.6)', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('franja de emergencias con la Línea 123 marcable y la aclaración de que QTPillo no es un canal de emergencias', async () => {
    const { el } = await montar();
    const franja = el.querySelector('[data-testid="pie-emergencia"]');
    expect(normalizar(franja?.textContent)).toBe('¿Emergencia? Llama al 123. QTPillo no es un canal de emergencias.');
    expect(franja?.querySelector('[data-testid="pie-tel-123"]')?.getAttribute('href')).toBe('tel:123');
  });

  it('insignia «Datos de demostración» y aviso de que los canales no reciben mensajes ni llamadas', async () => {
    const { el } = await montar();
    expect(normalizar(el.querySelector('[data-testid="pie-demostracion"]')?.textContent)).toBe('Datos de demostración');
    expect(el.textContent).toContain('no reciben mensajes ni llamadas');
  });

  it('responsable, sede con municipio, departamento y código postal, horario, teléfonos con +57, correos y redes como texto', async () => {
    const { el } = await montar();
    const texto = (id: string) => normalizar(el.querySelector(`[data-testid="${id}"]`)?.textContent);
    expect(texto('pie-responsable')).toBe('Organismo de tránsito del piloto (demostración)');
    expect(texto('pie-sede')).toBe('Carrera 00 n.º 00-00, Medellín, Antioquia, Colombia');
    expect(el.textContent).toContain('000000');
    expect(texto('pie-horario')).toBe('Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos');
    expect(texto('pie-conmutador')).toBe('+57 604 000 0000');
    expect(texto('pie-linea-gratuita')).toBe('01 8000 000 000');
    expect(texto('pie-correo-atencion')).toBe('atencion@qtpillo.example');
    expect(texto('pie-correo-notificaciones')).toBe('notificaciones.judiciales@qtpillo.example');
    expect(texto('pie-correo-datos')).toBe('datos.personales@qtpillo.example');
    expect(texto('pie-redes')).toBe('@QTPilloCO en X, Instagram, Facebook, YouTube y LinkedIn (cuentas de demostración)');
  });

  it('ningún canal ficticio es enlace: el único tel: es el 123 y no hay mailto: ni enlaces a redes', async () => {
    const { el } = await montar();
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(hrefs.filter((h) => h.startsWith('tel:'))).toEqual(['tel:123']);
    expect(hrefs.some((h) => h.startsWith('mailto:'))).toBe(false);
    const redes = /(^|\.)(x|twitter|instagram|facebook|youtube|linkedin)\.com$/i;
    expect([...el.querySelectorAll('a')].filter((a) => redes.test(a.hostname))).toEqual([]);
    const correos = [...el.querySelectorAll('[data-testid^="pie-correo-"]')].map((dd) => normalizar(dd.textContent));
    expect(correos).toHaveLength(4);
    for (const correo of correos) expect(correo, correo).toMatch(/^[\w.-]+@qtpillo\.example$/);
  });

  it('políticas y ayuda en orden, con las rutas de la app', async () => {
    const { el } = await montar();
    const enlaces = [...el.querySelectorAll('[data-testid="pie-seccion-politicas"] a')].map((a) => [
      a.getAttribute('data-testid'),
      a.getAttribute('href'),
      normalizar(a.textContent),
    ]);
    expect(enlaces).toEqual([
      ['pie-terminos', '/terminos', 'Términos y condiciones'],
      ['pie-privacidad-politica', '/privacidad/politica', 'Política de privacidad y tratamiento de datos'],
      ['pie-derechos-de-autor', '/derechos-de-autor', 'Derechos de autor'],
      ['pie-privacidad', '/privacidad', 'Centro de privacidad'],
      ['pie-accesibilidad', '/accesibilidad', 'Accesibilidad'],
      ['pie-transparencia', '/transparencia', 'Transparencia'],
      ['pie-infracciones-transparencia', '/infracciones/transparencia', 'Así cuidamos tu reporte'],
      ['pie-contacto', '/contacto', 'Contacto y PQRSD'],
      ['pie-mapa-del-sitio', '/mapa-del-sitio', 'Mapa del sitio'],
    ]);
  });

  it('enlaces externos solo https://, en otra pestaña, con rel="noopener noreferrer" y el aviso para lectores de pantalla', async () => {
    const { el } = await montar();
    const externos = [...el.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')];
    expect(externos.length).toBe(11); // diez enlaces de interés y el operador tecnológico
    for (const a of externos) {
      expect(a.getAttribute('href')?.startsWith('https://'), a.textContent ?? '').toBe(true);
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.querySelector('.qx-visually-hidden')?.textContent).toBe(' (abre en otra pestaña)');
    }
    expect(el.querySelector('[data-testid="pie-operador"]')?.getAttribute('href')).toBe('https://www.quipux.com/');
  });

  it('versión y año, operador tecnológico; sin barra GOV.CO, marca país ni escudo (solo el enlace de interés a GOV.CO)', async () => {
    const { el } = await montar();
    expect(normalizar(el.querySelector('[data-testid="pie-version"]')?.textContent)).toMatch(
      /^QTPillo · Versión \d+\.\d+\.\d+\S* · \d{4} · Operador tecnológico: Quipux S\.A\.S\. \(abre en otra pestaña\)$/,
    );
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).not.toMatch(/escudo|marca país/i);
    expect([...el.querySelectorAll('a')].filter((a) => a.hostname === 'www.gov.co')).toHaveLength(1);
  });

  it('móvil: cada sección es un <details> con summary y h2; sin <nav>', async () => {
    const { el } = await montar();
    expect(el.querySelector('[data-testid="pie-portal"]')?.getAttribute('data-disposicion')).toBe('plegable');
    const secciones = [...el.querySelectorAll('details')];
    expect(secciones.map((d) => normalizar(d.querySelector('summary h2')?.textContent))).toEqual([
      'Responsable y sede',
      'Canales de atención',
      'Políticas y ayuda',
      'Enlaces de interés',
    ]);
    expect(el.querySelector('nav')).toBeNull();
  });

  it('escritorio: columnas con h2 que titulan cada sección y siguen los cambios de ancho', async () => {
    const ancho = simularAncho(true);
    const { fixture, el } = await montar();
    expect(ancho.matchMedia).toHaveBeenCalledWith('(min-width: 768px)');
    expect(el.querySelector('[data-testid="pie-portal"]')?.getAttribute('data-disposicion')).toBe('columnas');
    expect(el.querySelector('details')).toBeNull();
    const secciones = [...el.querySelectorAll('section')];
    expect(secciones).toHaveLength(4);
    for (const s of secciones) expect(s.getAttribute('aria-labelledby')).toBe(s.querySelector('h2')?.id);

    ancho.cambiar(false);
    fixture.detectChanges();
    expect(el.querySelectorAll('details')).toHaveLength(4);
    fixture.destroy();
    expect(ancho.oyentes.size).toBe(0);
  });

  it('texto y atributos sin vocabulario del motor, jerga técnica ni porcentajes (se pinta en / y /mis-reportes)', async () => {
    const { el } = await montar();
    expect(problemasDeVocabulario(volcarTextoYAtributos(el))).toEqual([]);
    const testids = [...el.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid'));
    expect(new Set(testids).size).toBe(testids.length);
    const ancho = simularAncho(true);
    TestBed.resetTestingModule();
    const escritorio = await montar();
    expect(problemasDeVocabulario(volcarTextoYAtributos(escritorio.el))).toEqual([]);
    expect(ancho.matchMedia).toHaveBeenCalled();
  });
});
