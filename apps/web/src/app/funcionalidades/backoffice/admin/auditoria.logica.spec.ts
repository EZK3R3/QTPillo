import {
  COLUMNAS_AUDITORIA,
  COLUMNAS_EXCLUIDAS_AUDITORIA,
  SELECT_AUDITORIA,
  etiquetaAccion,
  fechaBogota,
  filtroInicial,
  prefijoLike,
  rangoIso,
  validarRangoAuditoria,
} from './auditoria.logica';

describe('columnas de auditoría (E6.3)', () => {
  it('nunca pide ip, user_agent, actor_id ni detalle', () => {
    for (const prohibida of COLUMNAS_EXCLUIDAS_AUDITORIA) {
      expect(COLUMNAS_AUDITORIA).not.toContain(prohibida);
      expect(SELECT_AUDITORIA.split(/\s*,\s*/)).not.toContain(prohibida);
    }
    expect(COLUMNAS_AUDITORIA).toEqual(['id', 'ocurrido_en', 'actor_tipo', 'rol', 'accion', 'objeto_tipo', 'objeto_id', 'reporte_id', 'resultado', 'duracion_ms']);
  });
});

describe('fechas de Bogotá', () => {
  it('la fecha inicial cubre los últimos siete días en fecha de Bogotá', () => {
    // 2026-09-15 02:00Z son las 21:00 del 14 en Bogotá.
    const filtro = filtroInicial(new Date('2026-09-15T02:00:00Z'));
    expect(filtro).toEqual({ accion: '', actorTipo: '', resultado: '', desde: '2026-09-08', hasta: '2026-09-14' });
    expect(fechaBogota(new Date('2026-09-15T12:00:00Z'))).toBe('2026-09-15');
  });

  it('el rango ISO va de la medianoche de Bogotá del «desde» a la del día siguiente al «hasta»', () => {
    expect(rangoIso('2026-09-01', '2026-09-02')).toEqual({ desdeIso: '2026-09-01T05:00:00.000Z', hastaIso: '2026-09-03T05:00:00.000Z' });
  });
});

describe('validarRangoAuditoria', () => {
  it('exige dos fechas, orden y a lo sumo 31 días', () => {
    expect(validarRangoAuditoria('2026-09-01', '2026-09-30')).toBeNull();
    expect(validarRangoAuditoria('2026-09-01', '2026-10-01')).toBeNull();
    expect(validarRangoAuditoria('2026-09-01', '2026-10-02')).toMatch(/hasta 31 días; este tiene 32/);
    expect(validarRangoAuditoria('2026-09-02', '2026-09-01')).toMatch(/posterior/);
    expect(validarRangoAuditoria('', '2026-09-01')).toMatch(/dos fechas/);
    expect(validarRangoAuditoria('2026-13-40', '2026-09-01')).toMatch(/no es válida/);
  });
});

describe('prefijoLike y etiquetaAccion', () => {
  it('escapa comodines y añade el % final', () => {
    expect(prefijoLike(' perfil. ')).toBe('perfil.%');
    expect(prefijoLike('a%b_c\\')).toBe('a\\%b\\_c\\\\%');
  });

  it('traduce acciones conocidas y hace legibles las demás', () => {
    expect(etiquetaAccion('perfil.publicado')).toBe('Perfil publicado');
    expect(etiquetaAccion('analisis.reservado_simulacion')).toBe('Corrida reservada para simulación');
    expect(etiquetaAccion('evidencia.acceso_original')).toBe('Evidencia acceso original');
    expect(etiquetaAccion('')).toBe('');
  });
});
