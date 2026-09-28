import { vi } from 'vitest';

import { fechaVigencia, huellaSha256, indiceDocumento, urlConAncla } from './documento-legal.logica';
import { anclasDeTitulos, parsearMarkdown } from './markdown-seguro.component';

const CONTENIDO = [
  '## ¿Quién es el responsable?',
  '',
  'Texto del responsable.',
  '',
  '### Datos de contacto',
  '',
  '- Correo',
  '',
  '## Tus **derechos**',
  '',
  '## ¿Quién es el responsable?',
].join('\n');

describe('indiceDocumento', () => {
  it('lista solo los títulos de nivel 2, en orden, con texto plano', () => {
    expect(indiceDocumento({ id: 'politica-privacidad', contenido: CONTENIDO })).toEqual([
      { id: 'politica-privacidad-quien-es-el-responsable', texto: '¿Quién es el responsable?' },
      { id: 'politica-privacidad-tus-derechos', texto: 'Tus derechos' },
      { id: 'politica-privacidad-quien-es-el-responsable-2', texto: '¿Quién es el responsable?' },
    ]);
  });

  it('usa exactamente los ids que qx-markdown pone con el mismo prefijo', () => {
    const idsMarkdown = anclasDeTitulos(parsearMarkdown(CONTENIDO), 'terminos').filter(Boolean);
    const idsIndice = indiceDocumento({ id: 'terminos', contenido: CONTENIDO }).map((e) => e.id);
    expect(idsMarkdown).toEqual(expect.arrayContaining(idsIndice));
    expect(idsIndice.every((id) => idsMarkdown.includes(id))).toBe(true);
  });

  it('sin títulos de nivel 2 el índice está vacío', () => {
    expect(indiceDocumento({ id: 'x', contenido: 'Solo un párrafo.\n\n### Un subtítulo' })).toEqual([]);
    expect(indiceDocumento({ id: 'x', contenido: '' })).toEqual([]);
  });
});

describe('fechaVigencia', () => {
  it('AAAA-MM-DD es una fecha civil: nunca se corre al día anterior por la zona horaria', () => {
    expect(fechaVigencia('2026-09-26')).toBe('26 de septiembre de 2026');
    expect(fechaVigencia('2026-01-01')).toBe('1 de enero de 2026');
    expect(fechaVigencia(' 2026-09-26 ')).toBe('26 de septiembre de 2026');
  });

  it('lo que no es una fecha real se devuelve tal cual', () => {
    for (const texto of ['2026-02-30', '2026-13-01', '26/09/2026', '2026-9-26', '', 'pronto']) {
      expect(fechaVigencia(texto)).toBe(texto);
    }
  });
});

describe('huellaSha256', () => {
  it('SHA-256 hexadecimal minúsculo de la codificación UTF-8 (vectores de node:crypto)', async () => {
    expect(await huellaSha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await huellaSha256('ñ')).toBe('024bb90888ca89a15a19e9bdd8c712bfb070465fce1ef25e43c170ea44fc5e5f');
    expect(await huellaSha256('## Uno\n\nTexto con tilde: canción.\n')).toBe('7a7bd36a08c4debfad6153f3b6870e0a092f179e123d44b9819f3ed8d59bfdac');
  });

  it('entrega a WebCrypto los bytes UTF-8 exactos, sin normalizar el texto', async () => {
    const digest = vi.fn(async () => new Uint8Array([0, 15, 255]).buffer);
    expect(await huellaSha256('a\r\nñ', { digest })).toBe('000fff');
    const [algoritmo, datos] = digest.mock.calls[0] as unknown as [string, Uint8Array];
    expect(algoritmo).toBe('SHA-256');
    expect([...datos]).toEqual([0x61, 0x0d, 0x0a, 0xc3, 0xb1]);
  });

  it('sin WebCrypto (contexto no seguro) no hay huella', async () => {
    expect(await huellaSha256('abc', null)).toBeNull();
    // Sin segundo argumento usa el WebCrypto del navegador.
    expect(await huellaSha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('urlConAncla', () => {
  it('ruta actual sin su fragmento más #id; nunca un #id suelto', () => {
    expect(urlConAncla('/privacidad/politica', 'politica-uno')).toBe('/privacidad/politica#politica-uno');
    expect(urlConAncla('/terminos#otra', 'terminos-dos')).toBe('/terminos#terminos-dos');
    expect(urlConAncla('/terminos?vista=corta#x', 'y')).toBe('/terminos?vista=corta#y');
    expect(urlConAncla('terminos', 'y')).toBe('/terminos#y');
    expect(urlConAncla('', 'y')).toBe('/#y');
  });
});
