import type { Routes } from '@angular/router';

import { rutasPorSuperficie } from '../../app.routes';
import {
  AJUSTES_ACCESIBILIDAD,
  GRUPOS_RUTAS,
  RUTAS_PIE_PERSONAL,
  RUTAS_PUBLICAS,
  entradasHoja,
  enlacesPiePersonal,
  gruposMapaSitio,
  rutaPublica,
  rutasDelPie,
  testidRuta,
} from './rutas-publicas';
import { problemasDeVocabulario } from './vocabulario.fixtures';

describe('RUTAS_PUBLICAS', () => {
  it('rutas absolutas, estáticas y sin repetir', () => {
    const rutas = RUTAS_PUBLICAS.map((r) => r.ruta);
    expect(new Set(rutas).size).toBe(rutas.length);
    for (const ruta of rutas) {
      expect(ruta.startsWith('/'), ruta).toBe(true);
      expect(ruta, ruta).not.toMatch(/:|\*|\?|#/);
    }
  });

  it.each(['todo', 'portal'] as const)('%s: cada ruta pública está registrada (y ninguna en backoffice)', async (superficie) => {
    const registradas = rutasPorSuperficie(superficie);
    const hijasDe = new Map<string, Routes>();
    for (const { ruta } of RUTAS_PUBLICAS) {
      const [primero = '', segundo] = ruta.slice(1).split('/');
      const padre = registradas.find((r) => r.path === primero && (r.loadChildren || r.loadComponent));
      expect(padre, ruta).toBeTruthy();
      if (segundo === undefined) continue;
      if (!hijasDe.has(primero)) hijasDe.set(primero, (await (padre?.loadChildren as () => Promise<Routes>)()) as Routes);
      expect(hijasDe.get(primero)?.some((h) => h.path === segundo), ruta).toBe(true);
    }
    // En backoffice solo existe la verificación pública (el QR del expediente es compartible); las demás, nunca.
    const backoffice = rutasPorSuperficie('backoffice').map((r) => r.path);
    for (const { ruta } of RUTAS_PUBLICAS.filter((r) => r.ruta !== '/' && r.ruta !== '/verificar')) {
      expect(backoffice.includes(ruta.slice(1).split('/')[0]), ruta).toBe(false);
    }
    expect(backoffice.includes('verificar')).toBe(true);
  });

  it('etiquetas y data-testid sin vocabulario del motor, jerga ni porcentajes', () => {
    const texto = RUTAS_PUBLICAS.flatMap((r) => [r.etiqueta, r.ruta, testidRuta(r.ruta)]).join('\n');
    expect(problemasDeVocabulario(texto)).toEqual([]);
    expect(problemasDeVocabulario(entradasHoja().flatMap((e) => [e.etiqueta, e.testid]).join('\n'))).toEqual([]);
  });

  it('las posiciones del pie y de la hoja son 1..n sin huecos ni repetidas', () => {
    const pie = RUTAS_PUBLICAS.flatMap((r) => (r.enPie === null ? [] : [r.enPie])).sort((a, b) => a - b);
    expect(pie).toEqual(pie.map((_, i) => i + 1));
    const hoja = [...RUTAS_PUBLICAS.flatMap((r) => (r.enHoja === null ? [] : [r.enHoja])), AJUSTES_ACCESIBILIDAD.enHoja].sort((a, b) => a - b);
    expect(hoja).toEqual(hoja.map((_, i) => i + 1));
  });

  it('testidRuta: estable y derivado de la ruta', () => {
    expect(testidRuta('/')).toBe('inicio');
    expect(testidRuta('/mi-cuenta')).toBe('mi-cuenta');
    expect(testidRuta('/privacidad/politica')).toBe('privacidad-politica');
    expect(testidRuta('/infracciones/transparencia/')).toBe('infracciones-transparencia');
  });

  it('rutaPublica encuentra por ruta y falla con una desconocida', () => {
    expect(rutaPublica('/contacto').etiqueta).toBe('Contacto y PQRSD');
    expect(() => rutaPublica('/no-existe')).toThrow(/no-existe/);
  });
});

describe('pie, hoja «Más» y mapa del sitio desde la misma lista', () => {
  it('pie ciudadano (R1.4): políticas, centro de privacidad, accesibilidad, transparencia, cómo cuidamos tu reporte, contacto y mapa', () => {
    expect(rutasDelPie().map((r) => [r.ruta, r.etiqueta])).toEqual([
      ['/terminos', 'Términos y condiciones'],
      ['/privacidad/politica', 'Política de privacidad y tratamiento de datos'],
      ['/derechos-de-autor', 'Derechos de autor'],
      ['/privacidad', 'Centro de privacidad'],
      ['/accesibilidad', 'Accesibilidad'],
      ['/transparencia', 'Transparencia'],
      ['/infracciones/transparencia', 'Así cuidamos tu reporte'],
      ['/contacto', 'Contacto y PQRSD'],
      ['/mapa-del-sitio', 'Mapa del sitio'],
    ]);
  });

  it('hoja «Más» (R1.9): Verificar, Mi cuenta, Cómo funciona, Ajustes de accesibilidad, Privacidad, Términos, Transparencia, Contacto y Mapa del sitio', () => {
    expect(entradasHoja().map((e) => [e.tipo, e.testid, e.etiqueta])).toEqual([
      ['ruta', 'mas-verificar', 'Verificar un expediente'],
      ['ruta', 'mas-mi-cuenta', 'Mi cuenta'],
      ['ruta', 'mas-como-funciona', 'Cómo funciona'],
      ['ajustes-accesibilidad', 'mas-ajustes-accesibilidad', 'Ajustes de accesibilidad'],
      ['ruta', 'mas-privacidad', 'Centro de privacidad'],
      ['ruta', 'mas-terminos', 'Términos y condiciones'],
      ['ruta', 'mas-transparencia', 'Transparencia'],
      ['ruta', 'mas-contacto', 'Contacto y PQRSD'],
      ['ruta', 'mas-mapa-del-sitio', 'Mapa del sitio'],
    ]);
    // `nav-mi-cuenta` es de la portada: la hoja usa su propio prefijo.
    expect(entradasHoja().some((e) => e.testid === 'nav-mi-cuenta')).toBe(false);
  });

  it('mapa del sitio (R1.11): cada ruta pública una sola vez, en cuatro grupos con título', () => {
    const grupos = gruposMapaSitio();
    expect(grupos.map((g) => g.titulo)).toEqual(GRUPOS_RUTAS.map((g) => g.titulo));
    const todas = grupos.flatMap((g) => g.rutas.map((r) => r.ruta));
    expect([...todas].sort()).toEqual(RUTAS_PUBLICAS.map((r) => r.ruta).sort());
    expect(new Set(todas).size).toBe(todas.length);
    expect(grupos.every((g) => g.rutas.length > 0)).toBe(true);
  });
});

describe('enlacesPiePersonal (R1.8)', () => {
  it('en todo son rutas de la app (router)', () => {
    const enlaces = enlacesPiePersonal('todo', '');
    expect(enlaces.map((e) => [e.ruta, e.testid, e.href])).toEqual([
      ['/terminos', 'pie-personal-terminos', null],
      ['/privacidad/politica', 'pie-personal-privacidad-politica', null],
      ['/derechos-de-autor', 'pie-personal-derechos-de-autor', null],
      ['/accesibilidad', 'pie-personal-accesibilidad', null],
    ]);
    expect(enlaces.map((e) => e.ruta)).toEqual(RUTAS_PIE_PERSONAL);
    expect(enlacesPiePersonal('portal', '').every((e) => e.href === null)).toBe(true);
  });

  it('en backoffice llevan al portal (PUBLIC_PORTAL_URL); sin esa URL no hay ninguno', () => {
    expect(enlacesPiePersonal('backoffice', 'https://portal.qtpillo.test').map((e) => e.href)).toEqual([
      'https://portal.qtpillo.test/terminos',
      'https://portal.qtpillo.test/privacidad/politica',
      'https://portal.qtpillo.test/derechos-de-autor',
      'https://portal.qtpillo.test/accesibilidad',
    ]);
    expect(enlacesPiePersonal('backoffice', '')).toEqual([]);
  });
});
