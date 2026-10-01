import { huellaSha256, indiceDocumento } from '../../../compartido/ui/documento-legal.logica';
import { esEnlaceSeguro } from '../../../compartido/ui/markdown-seguro.component';
import { DOCUMENTO, HUELLA_SHA256 } from './derechos-autor';

/** Huella de cada versión publicada: un texto nuevo exige una versión nueva, nunca reescribir una publicada. */
const PUBLICADAS: Readonly<Record<string, string>> = {
  '1.0': '9636842a4d26f05fc50c7586f21215affa86e94ec6ce75b55b1ca43e6a3cfdc1',
  '1.1': 'b6468b0ba1719b56e2ceea3aa6f3b04dd83869baa0accfe776a20381a51bd8ee',
  '1.2': 'c4fc3a8f3e9c6f1246544b70244f2228f6eead3a05f57c44f05ba924aeaa16ed',
};

const TODO = [...DOCUMENTO.esencial, DOCUMENTO.contenido].join('\n');

describe('Política de derechos de autor y autorización de uso (contenido)', () => {
  it('versión, vigencia y huella: el texto es exactamente el publicado en su versión (R2.12)', async () => {
    expect(DOCUMENTO.id).toBe('derechos-autor');
    expect(DOCUMENTO.titulo).toBe('Política de derechos de autor y autorización de uso');
    expect(DOCUMENTO.version).toBe('1.2');
    expect(DOCUMENTO.vigenteDesde).toBe('2026-10-01');
    expect(HUELLA_SHA256).toBe(PUBLICADAS[DOCUMENTO.version]);
    expect(await huellaSha256(DOCUMENTO.contenido)).toBe(HUELLA_SHA256);
  });

  it('«Lo esencial» y el texto en el subconjunto de qx-markdown', () => {
    expect(DOCUMENTO.esencial).toHaveLength(5);
    expect(DOCUMENTO.contenido).not.toMatch(/[<>\r]/);
    for (const [, destino] of DOCUMENTO.contenido.matchAll(/\]\(([^)]+)\)/g)) expect(esEnlaceSeguro(destino!), destino).toBe(true);
  });

  it('R2.11: titularidad y licencias del código, la marca, los íconos y las fuentes', () => {
    const titulos = indiceDocumento(DOCUMENTO).map((entrada) => entrada.texto);
    expect(titulos).toEqual(['A quién pertenece QTPillo', 'Licencias de terceros', 'Qué puedes reutilizar', 'Tu evidencia', 'Cómo reportar un uso indebido']);
    expect(TODO).toContain('pertenece a Quipux S.A.S.');
    expect(TODO).toContain('Tipografías Lato y JetBrains Mono:** SIL Open Font License 1.1');
    expect(TODO).toContain('La aplicación las sirve desde su propio servidor');
    expect(TODO).toContain('Íconos Lucide:** licencia ISC');
    expect(TODO).toContain('AGPL');
  });

  it('R2.11: las fotos siguen siendo de quien las toma y solo se autorizan para su finalidad', () => {
    expect(TODO).toContain('Sigues siendo autor de tus fotos');
    expect(TODO).toContain('solo para:');
    expect(TODO).toContain('Puedes excluir tus fotos del entrenamiento.');
    expect(TODO).toContain('Entrenar y mejorar el sistema con las versiones difuminadas, nunca con la foto original, salvo que excluyas tus fotos.');
    expect(TODO).not.toContain('No usamos tus fotos para entrenar');
  });

  it('R2.11: reutilización de las cifras públicas citando la fuente', () => {
    expect(TODO).toContain('Datos abiertos de «QTPillo en cifras»');
    expect(TODO).toContain('«Fuente: QTPillo, piloto operado por Quipux»');
  });

  it('canales de atención @qtpillo.com, sin datos de demostración ni admiraciones', () => {
    expect(TODO).toContain('- **Correo:** atencion@qtpillo.com.');
    expect(TODO).toContain('escribe a datos.personales@qtpillo.com.');
    expect(TODO).not.toMatch(/demostraci|\.example/i);
    expect(TODO).not.toMatch(/[!¡]/);
  });
});
