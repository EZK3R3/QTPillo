import { describe, expect, it } from 'vitest';

import type { MotivoOmision } from '@contratos/generated/ts/score_card.v3';
import { ETIQUETA_MOTIVO_OMISION } from './score-card.logica';

describe('score card · estados y motivos del contrato vigente', () => {
  it('rotula el motivo observacion_visual_ausente de las señales geotemporales reservadas', () => {
    expect(ETIQUETA_MOTIVO_OMISION.observacion_visual_ausente).toBe('Requiere observación visual (aún no evaluada)');
  });

  it('tiene una etiqueta en español para cada motivo de omisión del contrato', () => {
    const motivos: MotivoOmision[] = [
      'sin_sospecha_previa', 'fuente_externa_no_disponible', 'dato_ausente', 'no_aplica', 'observacion_visual_ausente',
      'desactivada_por_configuracion', 'senal_inactiva', 'recurso_no_accesible', 'error_modelo',
    ];
    for (const motivo of motivos) expect(ETIQUETA_MOTIVO_OMISION[motivo]).toMatch(/\S/);
  });
});
