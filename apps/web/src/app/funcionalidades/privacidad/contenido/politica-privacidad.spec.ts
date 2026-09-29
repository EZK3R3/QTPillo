import { VERSION_POLITICA_PRIVACIDAD } from '../../../compartido/privacidad/privacidad.logica';
import { huellaSha256, indiceDocumento } from '../../../compartido/ui/documento-legal.logica';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { DOCUMENTO, HUELLA_SHA256 } from './politica-privacidad';

/** Huella de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '57ea1a1c847ddfa2c4c2f8dd0dca1d8af52bc904a60b4856395265937165667b',
  '1.1': 'cd172b4bd09b62f024c02507a4850811e2909da64b3d92f69753803c05f1d8d8',
};

const TODO = [...DOCUMENTO.esencial, DOCUMENTO.contenido].join('\n');

describe('Política de tratamiento de datos personales (contenido)', () => {
  it('versión, vigencia y huella: el texto es exactamente el publicado en su versión (R2.12)', async () => {
    expect(DOCUMENTO.id).toBe('politica-privacidad');
    expect(DOCUMENTO.titulo).toBe('Política de tratamiento de datos personales de QTPillo');
    expect(DOCUMENTO.version).toBe('1.1');
    expect(DOCUMENTO.vigenteDesde).toBe('2026-10-03');
    expect(HUELLA_SHA256).toBe(PUBLICADAS[DOCUMENTO.version]);
    expect(await huellaSha256(DOCUMENTO.contenido)).toBe(HUELLA_SHA256);
  });

  it('la versión es la que registra cada decisión sobre la medición anónima (R2.3)', () => {
    expect(DOCUMENTO.version).toBe(VERSION_POLITICA_PRIVACIDAD);
  });

  it('declara que la IA analiza la descripción y que el proveedor la recibe (relato del ciudadano)', () => {
    expect(TODO).toContain('la inteligencia artificial analiza también la descripción que escribes');
    expect(TODO).toContain('tratada siempre como una alegación tuya no verificada');
    expect(TODO).toContain('recibe la versión difuminada de la foto, la descripción que escribes');
    expect(TODO).not.toContain('analiza la versión difuminada de la foto y, para revisar');
  });

  it('«Lo esencial» y el texto en el subconjunto de qx-markdown, con enlaces solo https', () => {
    expect(DOCUMENTO.esencial).toHaveLength(7);
    expect(DOCUMENTO.contenido).not.toMatch(/[<>\r]/);
    const enlaces = [...DOCUMENTO.contenido.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!);
    expect(enlaces.length).toBeGreaterThan(0);
    for (const destino of enlaces) expect(esEnlaceSeguro(destino), destino).toBe(true);
  });

  describe('R2.9: los seis campos del artículo 13 del Decreto 1377 de 2013', () => {
    it('1. responsable: nombre, domicilio y dirección, correo y teléfono (de demostración)', () => {
      expect(TODO).toContain('**Responsable del tratamiento:** Organismo de tránsito del piloto (demostración).');
      expect(TODO).toContain('Carrera 00 n.º 00-00, Medellín, Antioquia, Colombia');
      expect(TODO).toContain('datos.personales@qtpillo.example');
      expect(TODO).toContain('+57 604 000 0000');
      expect(TODO).toContain('son datos de demostración del piloto');
    });

    it('2. tratamiento y finalidades', () => {
      const titulos = indiceDocumento(DOCUMENTO).map((entrada) => entrada.texto);
      expect(titulos).toEqual(expect.arrayContaining(['Qué datos tratamos', 'Para qué usamos tus datos']));
    });

    it('3. derechos del artículo 8 de la Ley 1581 de 2012', () => {
      expect(TODO).toContain('Ley 1581 de 2012 (artículo 8)');
      for (const derecho of ['Conocer, actualizar y rectificar', 'Pedir prueba de la autorización', 'Revocar tu autorización', 'Acceder gratis']) {
        expect(TODO).toContain(derecho);
      }
    });

    it('4. área que atiende las solicitudes', () => {
      expect(TODO).toContain('**Área que atiende tus solicitudes:**');
    });

    it('5. procedimiento con plazos: consultas 10 + 5 y reclamos 15 + 8 días hábiles; la SIC después del responsable', () => {
      expect(TODO).toContain('máximo 10 días hábiles');
      expect(TODO).toContain('no puede superar 5 días hábiles');
      expect(TODO).toContain('máximo 15 días hábiles');
      expect(TODO).toContain('no puede superar 8 días hábiles');
      expect(TODO).toContain('Solo puedes presentar una queja ante la SIC después de hacer tu consulta o tu reclamo ante nosotros (Ley 1581 de 2012, artículo 16)');
    });

    it('6. vigencia de la política y de la base de datos', () => {
      expect(TODO).toContain('Esta política rige desde el 3 de octubre de 2026. Versión 1.1.');
      expect(TODO).toContain('La base de datos de QTPillo estará vigente');
    });
  });

  it('encargados en Estados Unidos con nivel adecuado y transmisión con contrato (arts. 24 y 25)', () => {
    expect(TODO).toContain('Supabase');
    expect(TODO).toContain('us-east-2');
    expect(TODO).toContain('Hostinger');
    expect(TODO).toContain('Circular Externa 005 de 2017');
    expect(TODO).toContain('Decreto 1377 de 2013 (artículos 24 y 25)');
    expect(TODO).toContain('Open-Meteo y Overpass');
  });

  it('dato sensible facultativo, retención, almacenamiento en el teléfono y medición opt-in', () => {
    expect(TODO).toContain('responder sobre ellos sería opcional');
    expect(indiceDocumento(DOCUMENTO).map((e) => e.texto)).toEqual(
      expect.arrayContaining(['Cuánto tiempo guardamos tus datos', 'Almacenamiento en tu teléfono', 'Medición anónima de uso']),
    );
    expect(TODO).toContain('QTPillo no usa cookies');
    expect(TODO).toContain('el silencio nunca equivale a una autorización');
    expect(TODO).toContain('Control Global de Privacidad (GPC)');
  });

  it('veracidad: toda aprobación la revisa una persona y el cierre automático se explica', () => {
    expect(TODO).toContain('Ninguna infracción se aprueba sin que una persona la revise');
    expect(TODO).not.toMatch(/siempre decide una persona|cada decisión la toma una persona/i);
    expect(TODO).toContain('«No verificable»');
    expect(TODO).not.toMatch(/[!¡]/);
  });
});
