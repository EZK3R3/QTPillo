import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';

import { ajustarUmbrales, etiquetaCon, simular, textoDiferencia, umbralesVigentes, type BinTriage, type FilaUmbral } from './simulador.logica';

const CONTINUA = continuaValida.value as unknown as MetricasEvaluacionContinuaV1;

const bin = (score: number, banda: BinTriage['banda'], resultado: BinTriage['resultado'], n = 1, motivo: BinTriage['motivo'] = null): BinTriage => ({ score, banda, resultado, motivo, n });

const umbral = (perfil_clave: string, umbral_bajo: number, umbral_alto: number, ultimo_calculo: string): FilaUmbral => ({
  perfil_clave,
  umbral_bajo,
  umbral_alto,
  reportes: 3,
  ultimo_calculo,
});

describe('simulador.logica — umbrales de inicio', () => {
  it('toma el perfil con el cálculo más reciente, cuenta los perfiles y marca si sus umbrales son enteros', () => {
    const u = umbralesVigentes([
      umbral('perfil-2026-08-v9', 35, 65, '2026-09-10T10:00:00Z'),
      umbral('perfil-2026-09-v11', 40, 70, '2026-09-28T21:14:03Z'),
      umbral('perfil-2026-08-v9', 35, 65, '2026-09-11T10:00:00Z'),
    ]);
    expect(u).toMatchObject({ bajo: 40, alto: 70, perfil: 'perfil-2026-09-v11', exactos: true, perfiles: 2, ultimoCalculo: '2026-09-28T21:14:03Z' });
    expect(umbralesVigentes(CONTINUA.umbrales)).toMatchObject({ bajo: 40, alto: 70, perfil: 'perfil-2026-09-v11', perfiles: 1 });
  });

  it('redondea umbrales no enteros, conserva los del perfil y mantiene bajo < alto; sin filas, null', () => {
    expect(umbralesVigentes([umbral('perfil-2026-09-v2', 40.4, 70.6, '2026-09-01T00:00:00Z')])).toMatchObject({
      bajo: 40,
      alto: 71,
      bajoPerfil: 40.4,
      altoPerfil: 70.6,
      exactos: false,
    });
    expect(umbralesVigentes([umbral('perfil-2026-09-v2', 100, 100, '2026-09-01T00:00:00Z')])).toMatchObject({ bajo: 99, alto: 100 });
    expect(umbralesVigentes([umbral('perfil-2026-09-v2', 50, 50.2, '2026-09-01T00:00:00Z')])).toMatchObject({ bajo: 50, alto: 51 });
    expect(umbralesVigentes([])).toBeNull();
  });

  it('en un empate de fecha se queda con el primero', () => {
    const fecha = '2026-09-01T00:00:00Z';
    expect(umbralesVigentes([umbral('perfil-2026-09-v1', 30, 60, fecha), umbral('perfil-2026-09-v2', 45, 75, fecha)])?.perfil).toBe('perfil-2026-09-v1');
  });
});

describe('simulador.logica — deslizadores', () => {
  it('enteros, bajo por debajo del alto y alto por encima del bajo; el otro umbral no se mueve', () => {
    const u = { bajo: 40, alto: 70 };
    expect(ajustarUmbrales(u, { bajo: 55.6 })).toEqual({ bajo: 56, alto: 70 });
    expect(ajustarUmbrales(u, { bajo: 90 })).toEqual({ bajo: 69, alto: 70 });
    expect(ajustarUmbrales(u, { bajo: -5 })).toEqual({ bajo: 0, alto: 70 });
    expect(ajustarUmbrales(u, { alto: 20 })).toEqual({ bajo: 40, alto: 41 });
    expect(ajustarUmbrales(u, { alto: 140 })).toEqual({ bajo: 40, alto: 100 });
    expect(ajustarUmbrales(u, { bajo: Number.NaN, alto: Number.POSITIVE_INFINITY })).toEqual(u);
    expect(ajustarUmbrales(u, {})).toEqual(u);
  });

  it('etiqueta de un score: descartar por debajo del bajo, revisar hasta el alto, aceptar desde el alto', () => {
    const u = { bajo: 40, alto: 70 };
    expect([39, 40, 69, 70, 100].map((s) => etiquetaCon(s, u))).toEqual(['descartar', 'revisar', 'revisar', 'aceptar', 'aceptar']);
  });
});

describe('simulador.logica — simular', () => {
  it('EV-07: con el bajo en 50, el aprobado del bin 45 se habría descartado y el rechazo por fraude del 48 se ahorra', () => {
    const bins = [bin(45, 'revisar', 'aprobado'), bin(48, 'revisar', 'rechazado', 1, 'fraude_sospechado'), bin(80, 'aceptar', 'aprobado', 2)];
    const vigente = simular(bins, { bajo: 40, alto: 70 });
    expect(vigente).toMatchObject({ aprobacionesPerdidas: 0, trabajoAhorrado: 0, carga: 4, cambioEtiqueta: 0 });
    const sim = simular(bins, { bajo: 50, alto: 70 });
    expect(sim).toMatchObject({ aprobacionesPerdidas: 1, aprobados: 3, trabajoAhorrado: 1, trabajoAhorradoFraude: 1, rechazados: 1, carga: 2, sinVerificar: 0 });
    // Mover el alto solo cambia la etiqueta: ninguna otra cifra cambia.
    const alto = simular(bins, { bajo: 40, alto: 85 });
    expect(alto).toMatchObject({ aprobacionesPerdidas: 0, trabajoAhorrado: 0, carga: 4, sinVerificar: 0, cambioEtiqueta: 2, aRevisar: 4, aAceptar: 0 });
  });

  it('sobre el ejemplo del contrato: con los umbrales vigentes nada se pierde; bajar el bajo pasa descartes a revisión', () => {
    const vigente = simular(CONTINUA.triage, { bajo: 40, alto: 70 });
    // 18 reportes: 3 descartados por la IA (bins 12 ×2 y 31), 1 duplicado automático (38) y el resto llega a una persona.
    expect(vigente).toMatchObject({
      aprobacionesPerdidas: 0,
      aprobados: 6,
      trabajoAhorrado: 0,
      rechazados: 3,
      carga: 14,
      aRevisar: 8,
      aAceptar: 6,
      sinVerificar: 0,
      descartadosIa: 3,
      cambioEtiqueta: 0,
    });
    const bajo = simular(CONTINUA.triage, { bajo: 30, alto: 70 });
    expect(bajo).toMatchObject({ sinVerificar: 1, carga: 15 });
    const alto = simular(CONTINUA.triage, { bajo: 50, alto: 70 });
    expect(alto).toMatchObject({ trabajoAhorrado: 2, trabajoAhorradoFraude: 2, aprobacionesPerdidas: 0, carga: 12 });
  });

  it('los duplicados automáticos y los que siguen en proceso nunca cuentan como carga humana', () => {
    const bins = [bin(60, 'revisar', 'duplicado_ia', 4), bin(60, 'revisar', 'en_proceso', 2), bin(60, 'revisar', 'en_espera', 1), bin(60, 'revisar', 'devuelto', 1, 'evidencia_insuficiente')];
    expect(simular(bins, { bajo: 40, alto: 70 })).toMatchObject({ carga: 2, cambioEtiqueta: 0 });
    expect(simular(bins, { bajo: 40, alto: 55 })).toMatchObject({ carga: 2, aAceptar: 2, cambioEtiqueta: 2 });
    expect(simular([], { bajo: 40, alto: 70 })).toMatchObject({ carga: 0, aprobados: 0 });
  });

  it('diferencia firmada en texto', () => {
    expect(textoDiferencia(16, 14)).toBe('+2');
    expect(textoDiferencia(11, 14)).toBe('−3');
    expect(textoDiferencia(14, 14)).toBe('sin cambio');
  });
});
