import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { huellaSha256 } from '../../compartido/ui/documento-legal.logica';
import { AccesibilidadComponent } from './accesibilidad.component';
import { DECLARACION_ACCESIBILIDAD } from './contenido/declaracion';

/** Huella SHA-256 de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '1d80da806855bc29b7cb78b0d010be7b9c824595d975559d856adf1ae2f6e7f5',
  '1.1': 'f37054ed954ade6fb7ab38e2e84e563afb475e3c34c96baceeb3bfe65f9b2925',
  '1.2': 'ae20496ceb7d5b1bc76deadbf707e5865381b32becbc82bac12f17660f026e89',
};

const texto = `${DECLARACION_ACCESIBILIDAD.esencial.join('\n')}\n${DECLARACION_ACCESIBILIDAD.contenido}`;

describe('Declaración de accesibilidad: texto publicado', () => {
  it('tiene versión, vigencia y huella fijadas: el texto es exactamente el publicado en su versión', async () => {
    expect(DECLARACION_ACCESIBILIDAD.id).toBe('declaracion-accesibilidad');
    expect(DECLARACION_ACCESIBILIDAD.version).toBe('1.2');
    expect(DECLARACION_ACCESIBILIDAD.vigenteDesde).toBe('2026-09-29');
    expect(DECLARACION_ACCESIBILIDAD.esencial).toHaveLength(5);
    expect(await huellaSha256(DECLARACION_ACCESIBILIDAD.contenido)).toBe(PUBLICADAS[DECLARACION_ACCESIBILIDAD.version]);
  });

  it('describe la lectura en voz alta con honestidad: qué sale del equipo, qué no se guarda y qué necesita internet', () => {
    for (const obligatorio of [
      'todo el texto de la página, en orden',
      'ir a la parte anterior o a la siguiente',
      '**Voz «La de tu dispositivo»:** usa las voces instaladas en tu dispositivo. El texto no sale de tu equipo.',
      'nuestro servidor convierte el texto en voz en el momento',
      'No guardamos ni el texto ni el audio. Necesita conexión a internet.',
      '**Voz «Automática»,** la opción inicial',
      'Cuando te lee la voz de QTPillo, el texto va a nuestro servidor',
      '**Leer lo que selecciones:**',
      'con el dedo, el ratón o el teclado',
      'En el área de revisión del personal, el mismo botón está en la parte superior.',
      'todavía no hemos revisado a mano QTPillo con TalkBack ni con VoiceOver',
      'la actualizamos el 29 de septiembre de 2026',
    ]) {
      expect(texto, obligatorio).toContain(obligatorio);
    }
    expect(texto).not.toContain('sin enviar el texto a internet');
  });

  it('no nombra la voz de QTPillo, su acento ni el modelo', () => {
    expect(texto).not.toMatch(/es_[A-Z]{2}-|piper|carlfm|ald-medium|acento|Méxic/i);
    expect(texto).not.toContain('España');
  });

  it('cubre el acceso con correo y contraseña: formularios de la cuenta (WCAG 2.2, 3.3.7 y 3.3.8) y sus correos', () => {
    for (const obligatorio of [
      'el ingreso, la creación de la cuenta, la recuperación de la contraseña',
      '**Formularios de la cuenta:**',
      'cada campo tiene una etiqueta visible',
      'Puedes pegar el correo, la contraseña y el código',
      'gestor de contraseñas',
      'Bloq Mayús',
      'No te pedimos escribir la contraseña dos veces para confirmarla',
      '3.3.7 (entrada redundante)',
      '3.3.8 (autenticación accesible, mínima)',
      '**Correos de la cuenta:** están en español',
      'vencen en 1 hora',
    ]) {
      expect(texto, obligatorio).toContain(obligatorio);
    }
    expect(texto).not.toContain('llega en inglés');
    expect(texto).not.toContain('solo entrega a direcciones autorizadas');
  });

  it('publica el marco, el estándar, el estado honesto, el método, las limitaciones, las ayudas y el canal (R3.9)', () => {
    for (const obligatorio of [
      'Ley 1346 de 2009',
      '(artículo 9)',
      '(artículo 21)',
      'Ley 1618 de 2013**, artículo 16',
      'Ley 1712 de 2014**, artículo 8',
      'Ley 1680 de 2013',
      'Resolución 1519 de 2020',
      'Anexo 1',
      'WCAG 2.1, nivel AA',
      'WCAG 2.2, nivel AA',
      'parcialmente conforme',
      'autoevaluación',
      'en tema claro, tema oscuro y contraste alto',
      '## Limitaciones conocidas',
      'TalkBack',
      'VoiceOver',
      '**Con teclado:**',
      'accesibilidad@qtpillo.com',
      'Ley 1755 de 2015, artículo 14',
      '15 días hábiles',
      'Mapa del sitio',
      'Signos en Red',
      '601 665 1304',
      'ConVerTIC',
      'el 27 de septiembre de 2026',
    ]) {
      expect(texto, obligatorio).toContain(obligatorio);
    }
  });

  it('el canal de accesibilidad es el mismo de «Atención a la ciudadanía», sin datos de demostración', () => {
    expect(texto).toContain('Escribe a accesibilidad@qtpillo.com o usa los canales de «Atención a la ciudadanía».');
    expect(texto).not.toMatch(/demostraci|qtpillo\.example/i);
  });

  it('solo enlaza a https y nunca con tel: o mailto:', () => {
    const enlaces = [...DECLARACION_ACCESIBILIDAD.contenido.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    expect(enlaces).toEqual([
      'https://www.w3.org/TR/WCAG22/',
      'https://mintic.gov.co/portal/inicio/Sala-de-prensa/Noticias/405731:Signos-en-Red-ya-presta-sus-servicios-a-la-comunidad-sorda-de-Colombia',
      'https://www.convertic.gov.co/',
      'https://www.w3.org/WAI/planning/statements/',
    ]);
    expect(texto).not.toMatch(/\b(tel|mailto):/);
  });
});

describe('AccesibilidadComponent (/accesibilidad)', () => {
  function montar(): HTMLElement {
    TestBed.configureTestingModule({ imports: [AccesibilidadComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AccesibilidadComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('pinta el título del documento, los ajustes incrustados antes de la declaración y las páginas relacionadas', () => {
    const el = montar();
    const pantalla = el.querySelector('[data-testid="pantalla-accesibilidad"]')!;
    expect(pantalla.querySelector('h1')?.textContent?.trim()).toBe('Declaración de accesibilidad de QTPillo');
    const ajustes = pantalla.querySelector('[data-testid="ajustes-accesibilidad"]')!;
    const panel = ajustes.querySelector('qx-panel-accesibilidad')!;
    expect(panel.classList.contains('incrustado')).toBe(true);
    expect(panel.querySelector('[data-testid="btn-cerrar-accesibilidad"]')).toBeNull();
    const documento = pantalla.querySelector('[data-testid="documento-legal"]')!;
    expect(ajustes.compareDocumentPosition(documento) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(documento.querySelector('[data-testid="documento-version"]')?.textContent).toBe(DECLARACION_ACCESIBILIDAD.version);
    expect(documento.querySelectorAll('[data-testid="documento-esencial"] li')).toHaveLength(5);

    const relacionadas = [...documento.querySelectorAll<HTMLAnchorElement>('[data-testid="accesibilidad-relacionadas"] a')].map((a) => a.getAttribute('href'));
    expect(relacionadas).toEqual(['/como-funciona', '/mapa-del-sitio', '/contacto']);
    expect(el.querySelectorAll('a[href^="tel:"], a[href^="mailto:"], a[href^="http:"]')).toHaveLength(0);
  });

  it('los títulos no se saltan niveles: un h1 y después h2', () => {
    const niveles = [...montar().querySelectorAll('h1, h2, h3')].map((h) => Number(h.tagName[1]));
    expect(niveles[0]).toBe(1);
    expect(niveles.filter((n) => n === 1)).toHaveLength(1);
    for (let i = 1; i < niveles.length; i++) expect(niveles[i]! - niveles[i - 1]!).toBeLessThanOrEqual(1);
  });
});
