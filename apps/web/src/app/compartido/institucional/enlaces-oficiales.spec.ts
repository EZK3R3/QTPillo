import { ENLACES_OFICIALES, FECHA_VERIFICACION_ENLACES, GRUPOS_ENLACES, enlaceOficial } from './enlaces-oficiales';
import { problemasDeVocabulario } from './vocabulario.fixtures';

/** Direcciones exactas de `contenido/enlaces-oficiales.md` (auditado, comprobado el 26 de septiembre de 2026). */
const VERIFICADAS: Readonly<Record<string, string>> = {
  'linea-123': 'https://www.policia.gov.co/index.php/directorio/oficina-del-nuse',
  mintransporte: 'https://mintransporte.gov.co/',
  runt: 'https://www.runt.gov.co/',
  simit: 'https://www.fcm.org.co/simit/',
  ansv: 'https://www.ansv.gov.co/',
  'movilidad-medellin': 'https://www.medellin.gov.co/es/secretaria-de-movilidad/',
  sic: 'https://www.sic.gov.co/',
  'sic-proteccion-datos': 'https://sedeelectronica.sic.gov.co/temas/proteccion-de-datos-personales',
  'sic-denuncias-habeas-data':
    'https://sedeelectronica.sic.gov.co/atencion-y-servicios-a-la-ciudadania/servicios/denuncias-de-habeas-data-y-proteccion-de-datos-personales',
  convertic: 'https://www.convertic.gov.co/',
  'signos-en-red':
    'https://mintic.gov.co/portal/inicio/Sala-de-prensa/Noticias/405731:Signos-en-Red-ya-presta-sus-servicios-a-la-comunidad-sorda-de-Colombia',
  'gov-co': 'https://www.gov.co/',
  quipux: 'https://www.quipux.com/',
};

describe('ENLACES_OFICIALES', () => {
  it('son exactamente las direcciones verificadas, sin repetir ids', () => {
    expect(Object.fromEntries(ENLACES_OFICIALES.map((e) => [e.id, e.url]))).toEqual(VERIFICADAS);
    expect(new Set(ENLACES_OFICIALES.map((e) => e.id)).size).toBe(ENLACES_OFICIALES.length);
    expect(FECHA_VERIFICACION_ENLACES).toBe('2026-09-26');
  });

  it('solo https:// con host; Signos en Red va a la noticia del MinTIC, nunca a dominios no verificados', () => {
    for (const { id, url } of ENLACES_OFICIALES) {
      const destino = new URL(url);
      expect(destino.protocol, id).toBe('https:');
      expect(destino.hostname.length, id).toBeGreaterThan(0);
    }
    const todas = ENLACES_OFICIALES.map((e) => e.url).join(' ');
    expect(todas).not.toMatch(/signosenred\.gov\.co|centroderelevo\.gov\.co/);
    expect(enlaceOficial('signos-en-red').url.startsWith('https://mintic.gov.co/')).toBe(true);
  });

  it('nombre, descripción, etiqueta, texto del pie y dirección sin vocabulario del motor, jerga ni porcentajes', () => {
    for (const enlace of ENLACES_OFICIALES) {
      const texto = [enlace.nombre, enlace.descripcion, enlace.etiqueta, enlace.enPie ?? '', enlace.url].join('\n');
      expect(problemasDeVocabulario(texto), enlace.id).toEqual([]);
    }
  });

  it('«Enlaces de interés» del pie: diez sitios, emergencias primero, con texto corto', () => {
    expect(ENLACES_OFICIALES.filter((e) => e.enPie !== null).map((e) => e.enPie)).toEqual([
      'Línea 123 de la Policía Nacional',
      'Ministerio de Transporte',
      'RUNT',
      'SIMIT',
      'Agencia Nacional de Seguridad Vial',
      'Secretaría de Movilidad de Medellín',
      'Superintendencia de Industria y Comercio',
      'ConVerTIC',
      'Signos en Red',
      'GOV.CO',
    ]);
  });

  it('cada enlace pertenece a un grupo con título; enlaceOficial falla con un id desconocido', () => {
    for (const enlace of ENLACES_OFICIALES) expect(GRUPOS_ENLACES[enlace.grupo], enlace.id).toBeTruthy();
    expect(enlaceOficial('quipux').nombre).toBe('Quipux');
    expect(() => enlaceOficial('no-existe')).toThrow(/no-existe/);
  });
});
