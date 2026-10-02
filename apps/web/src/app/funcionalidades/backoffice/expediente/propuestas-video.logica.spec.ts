import { fraseProppuesta, ETIQUETA_FUENTE } from '../propuestas.logica';
import { describirSustento, leerPropuestasVideo } from './propuestas-video.logica';

/**
 * CA-motor-propuesta-video · T5: la ficha presenta cada candidata de video como «propuesta para
 * revisión humana», con su sustento temporal (hechos + instante/intervalo + fotogramas) y su
 * identidad de clip; jamás una sanción. La lectura es tolerante: una fila con forma inesperada se
 * descarta y no produce una propuesta fantasma.
 */

const PROPUESTA = {
  id: 'p-1',
  reporte_id: 'r-1',
  analisis_id: 'a-1',
  traza_id: 'tr-1',
  backend: 'gemini-3-flash-preview',
  modelo_id: 'm-1',
  codigo: 'D.04',
  literal: null,
  confianza: 0.8,
  hechos_ids: ['h-1'],
  explicacion: 'No se detiene ante la luz roja.',
  creado_en: '2026-10-02T00:00:00Z',
};

const HECHO = {
  id: 'h-1',
  clave: 'senal.detencion_secuencia',
  valor: 'roja',
  indeterminado: false,
  instante_ms: null,
  inicio_ms: 1200,
  fin_ms: 2500,
  fotogramas: [{ evidencia_id: 'e-1', t_ms: 1200 }, { evidencia_id: 'e-2', t_ms: 2300 }],
  descripcion: 'semaforo en rojo sin detencion observable',
};

describe('propuestas-video.logica', () => {
  it('mapea una propuesta de video con su sustento e identidad', () => {
    const propuestas = leerPropuestasVideo([PROPUESTA], [HECHO]);
    expect(propuestas.length).toBe(1);
    const p = propuestas[0];
    expect(p.fuente).toBe('motor_video');
    expect(p.codigo).toBe('D.04');
    expect(p.sustentoVideo?.hechos.length).toBe(1);
    expect(p.sustentoVideo?.hechos[0].inicioMs).toBe(1200);
    expect(p.sustentoVideo?.hechos[0].fotogramas.length).toBe(2);
    expect(p.sustentoVideo?.identidad.reporteId).toBe('r-1');
    expect(p.sustentoVideo?.identidad.backend).toBe('gemini-3-flash-preview');
  });

  it('presenta la etiqueta literal de revisión humana y nunca lenguaje sancionatorio', () => {
    const p = leerPropuestasVideo([PROPUESTA], [HECHO])[0];
    const texto = `${ETIQUETA_FUENTE[p.fuente]} ${fraseProppuesta(p)}`;
    expect(texto).toContain('Propuesta para revisión humana');
    expect(texto).toMatch(/revisi[oó]n humana/i);
    expect(texto).not.toMatch(/\b(multa|comparendo|sanci[oó]n|culpab|infracci[oó]n confirmada)\b/i);
  });

  it('no inventa propuestas cuando no hay filas', () => {
    expect(leerPropuestasVideo([], [])).toEqual([]);
  });

  it('descarta filas sin id y hechos citados ausentes sin romper', () => {
    const propuestas = leerPropuestasVideo([{ codigo: 'D.04' }, PROPUESTA], []);
    expect(propuestas.length).toBe(1);
    expect(propuestas[0].sustentoVideo?.hechos).toEqual([]);
  });

  it('describe el sustento como instante o intervalo', () => {
    expect(describirSustento({ clave: 'k', descripcion: '', indeterminado: false, instanteMs: 4500, inicioMs: null, finMs: null, fotogramas: [] }))
      .toBe('instante 4500 ms');
    expect(describirSustento({ clave: 'k', descripcion: '', indeterminado: false, instanteMs: null, inicioMs: 1200, finMs: 2500, fotogramas: [] }))
      .toBe('intervalo 1200–2500 ms');
  });
});
