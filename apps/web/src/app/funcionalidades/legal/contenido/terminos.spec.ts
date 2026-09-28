import { huellaSha256, indiceDocumento } from '../../../compartido/ui/documento-legal.logica';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { DOCUMENTO, HUELLA_SHA256 } from './terminos';

/** Huella de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '01069996a153cb6c7a59b71c9f0645ea73ec1a3ca8a133a053caf4fc7981f1eb',
};

const TODO = [...DOCUMENTO.esencial, DOCUMENTO.contenido].join('\n');

describe('Términos y condiciones de uso (contenido)', () => {
  it('versión, vigencia y huella: el texto es exactamente el publicado en su versión (R2.12)', async () => {
    expect(DOCUMENTO.id).toBe('terminos');
    expect(DOCUMENTO.titulo).toBe('Términos y condiciones de uso de QTPillo');
    expect(DOCUMENTO.version).toBe('1.0');
    expect(DOCUMENTO.vigenteDesde).toBe('2026-09-27');
    expect(HUELLA_SHA256).toBe(PUBLICADAS[DOCUMENTO.version]);
    expect(await huellaSha256(DOCUMENTO.contenido)).toBe(HUELLA_SHA256);
  });

  it('«Lo esencial» en lectura fácil y el texto en el subconjunto de qx-markdown', () => {
    expect(DOCUMENTO.esencial).toHaveLength(7);
    expect(DOCUMENTO.contenido.startsWith('## ')).toBe(true);
    expect(DOCUMENTO.contenido).not.toMatch(/[<>\r]/);
    for (const [, destino] of DOCUMENTO.contenido.matchAll(/\]\(([^)]+)\)/g)) expect(esEnlaceSeguro(destino!), destino).toBe(true);
  });

  it('R2.10: condiciones, alcances y límites, derechos y deberes, responsabilidad, contacto y documentos relacionados', () => {
    const titulos = indiceDocumento(DOCUMENTO).map((entrada) => entrada.texto);
    expect(titulos).toEqual(
      expect.arrayContaining([
        'Qué es QTPillo y quién lo opera',
        'Aceptación de estos términos',
        'Quién puede usar QTPillo',
        'Cómo reportar de forma segura y responsable',
        'Lo que QTPillo no es',
        'Uso indebido',
        'Responsabilidad',
        'Datos personales',
        'Propiedad intelectual',
        'Contacto',
      ]),
    );
    expect(TODO).toContain('Política de tratamiento de datos personales');
    expect(TODO).toContain('Política de derechos de autor y autorización de uso');
    expect(TODO).toContain('Ley 527 de 1999');
    expect(TODO).toContain('Tu reporte es información que la autoridad de tránsito valora');
  });

  it('veracidad: una persona revisa toda aprobación, la IA no sanciona y la autoridad decide', () => {
    expect(TODO).toContain('Ninguna infracción se aprueba sin que una persona la revise');
    expect(TODO).not.toMatch(/siempre decide una persona|cada decisión la toma una persona/i);
    expect(TODO).toContain('La inteligencia artificial no sanciona.');
  });

  it('uso responsable sin tono acusatorio: fraude procesal (art. 453) y nunca el 435 como regla; sin admiraciones', () => {
    expect(TODO).toContain('artículo 453');
    expect(TODO).toContain('Ley 2502 de 2025');
    expect(TODO).not.toMatch(/\b435\b/);
    expect(TODO).not.toMatch(/[!¡]/);
  });

  it('contacto de demostración declarado como tal', () => {
    expect(TODO).toContain('atencion@qtpillo.example');
    expect(TODO).toContain('son de demostración del piloto');
  });
});
