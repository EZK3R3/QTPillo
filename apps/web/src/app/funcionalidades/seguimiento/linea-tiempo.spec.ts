import { ACCIONES_VISIBLES, construirLineaTiempo, explicarEstado } from './linea-tiempo';
import { elegirDerivada } from './reportes.service';

describe('construirLineaTiempo (lista blanca, sin payload)', () => {
  const eventos = [
    { secuencia: 3, accion: 'score_calculado', ocurrido_en: '2026-09-14T13:43:00Z', payload: { score: 52, banda: 'revision' } },
    { secuencia: 1, accion: 'reporte_creado', ocurrido_en: '2026-09-14T13:42:09Z', payload: { aviso_legal_id: 'x', ciudad_id: '05001' } },
    { secuencia: 2, accion: 'evidencia_recibida', ocurrido_en: '2026-09-14T13:42:09Z', payload: { sha256: 'e3b0c442' } },
    { secuencia: 4, accion: 'estado_cambiado', ocurrido_en: '2026-09-14T13:44:00Z', payload: { de: 'en_analisis', a: 'en_revision', score: 52 } },
    { secuencia: 5, accion: 'evidencia_accedida', ocurrido_en: '2026-09-14T13:45:00Z', payload: { motivo: 'consulta' } },
    { secuencia: 6, accion: 'clasificacion_generada', ocurrido_en: '2026-09-14T13:45:00Z', payload: { codigo: 'C.02', confianza: 0.84 } },
    { secuencia: 7, accion: 'estado_cambiado', ocurrido_en: '2026-09-14T13:46:00Z', payload: { de: '<img src=x>', a: 'score 99' } },
  ];

  it('solo deja pasar las siete acciones permitidas, en orden de secuencia', () => {
    const hitos = construirLineaTiempo(eventos);
    expect(hitos.map((h) => h.accion)).toEqual(['reporte_creado', 'evidencia_recibida', 'estado_cambiado', 'estado_cambiado']);
    expect(hitos.every((h) => (ACCIONES_VISIBLES as readonly string[]).includes(h.accion))).toBe(true);
  });

  it('el payload nunca llega a la vista: ni claves ni valores', () => {
    const hitos = construirLineaTiempo(eventos);
    for (const h of hitos) expect(Object.keys(h).sort()).toEqual(['accion', 'ocurrido_en', 'secuencia', 'texto']);
    const serializado = JSON.stringify(hitos);
    for (const prohibido of ['score', '52', 'banda', 'sha256', 'e3b0c442', '05001', 'C.02', '0.84', 'consulta', '<img', 'payload']) {
      expect(serializado).not.toContain(prohibido);
    }
  });

  it('estado_cambiado usa de/a traducidos por el enum; lo desconocido se presenta neutro', () => {
    const [, , cambio, raro] = construirLineaTiempo(eventos);
    expect(cambio?.texto).toBe('Cambió de «Analizando» a «En revisión»');
    expect(raro?.texto).toBe('Cambió de «Sin estado» a «Sin estado»');
    expect(construirLineaTiempo([{ secuencia: 1, accion: 'estado_cambiado', ocurrido_en: 'x', payload: null }])[0]?.texto).toBe(
      'Cambió el estado de tu reporte',
    );
  });
});

describe('explicarEstado', () => {
  it('descartado no acusa y ningún texto habla de puntajes ni usa admiración', () => {
    expect(explicarEstado('descartado')).toBe('No pudimos verificar esta evidencia, así que el reporte no continúa.');
    for (const e of ['recibido', 'en_analisis', 'en_revision', 'aprobado', 'rechazado', 'descartado', 'duplicado', 'devuelto', 'error_analisis', 'purgado', null]) {
      expect(explicarEstado(e)).not.toMatch(/score|puntaje|fraude|falsa|[!¡]/i);
    }
  });
});

describe('elegirDerivada', () => {
  it('prefiere la redactada; si no, la miniatura; nunca el original', () => {
    expect(
      elegirDerivada([
        { id: 'e-miniatura', tipo: 'miniatura', orden: 1, ruta_storage: 'u/r/e_miniatura.jpg' },
        { id: 'e-redactada', tipo: 'redactada', orden: 2, ruta_storage: 'u/r/e_redactada.jpg' },
        { id: 'e-original', tipo: 'original', orden: 1, ruta_storage: 'u/r/e.jpg' },
      ]),
    ).toEqual({ evidencia_id: 'e-redactada', tipo: 'redactada', ruta_storage: 'u/r/e_redactada.jpg' });
    expect(elegirDerivada([{ id: 'e-original', tipo: 'original', orden: 1, ruta_storage: 'u/r/e.jpg' }])).toBeNull();
  });
});
