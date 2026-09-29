import { ETIQUETA_ETAPA } from '../expediente/trazabilidad.logica';
import { NOTA_VIGENCIA_PIPELINE, PASOS_PIPELINE } from './simulacion-pipeline.logica';

const IDS_ESPERADOS = ['recepcion', 'integridad', 'contexto', 'forense', 'escena', 'puntaje', 'decision'] as const;
const MAX_TEXTO = 280;

describe('PASOS_PIPELINE', () => {
  it('agrupa el proceso en los siete pasos, en el orden del pipeline vigente', () => {
    expect(PASOS_PIPELINE.map((p) => p.id)).toEqual([...IDS_ESPERADOS]);
  });

  it('cada paso explica qué hace y qué no hace, con títulos y textos acotados', () => {
    for (const paso of PASOS_PIPELINE) {
      expect(paso.titulo.trim(), paso.id).not.toBe('');
      expect(paso.queHace.trim(), paso.id).not.toBe('');
      expect(paso.queNoHace.trim(), paso.id).not.toBe('');
      expect(paso.titulo.length, `${paso.id}: título`).toBeLessThanOrEqual(MAX_TEXTO);
      expect(paso.queHace.length, `${paso.id}: qué hace`).toBeLessThanOrEqual(MAX_TEXTO);
      expect(paso.queNoHace.length, `${paso.id}: qué no hace`).toBeLessThanOrEqual(MAX_TEXTO);
    }
  });

  it('cada fase técnica lista sus comprobaciones; el cierre humano no tiene etapa técnica', () => {
    for (const paso of PASOS_PIPELINE) {
      if (paso.id === 'decision') {
        expect(paso.comprobaciones, 'decision').toEqual([]);
      } else {
        expect(paso.comprobaciones.length, paso.id).toBeGreaterThan(0);
      }
    }
  });

  it('las comprobaciones técnicas se nombran con las etiquetas de ETIQUETA_ETAPA: nunca strings libres', () => {
    const etiquetas = new Set(Object.values(ETIQUETA_ETAPA));
    for (const paso of PASOS_PIPELINE) {
      // `recepcion` ocurre antes del pipeline de etapas: sus comprobaciones son pasos de ingreso, no etapas del motor.
      if (paso.id === 'recepcion') continue;
      for (const comprobacion of paso.comprobaciones) {
        expect(etiquetas, `${paso.id}: ${comprobacion}`).toContain(comprobacion);
      }
    }
  });

  it('la recepción describe el ingreso del aviso sin inventar etapas del motor', () => {
    const recepcion = PASOS_PIPELINE.find((p) => p.id === 'recepcion');
    expect(recepcion?.comprobaciones).toEqual(['Registro del aviso', 'Número de expediente', 'Primer análisis en cola']);
  });

  it('publica la nota de vigencia para no presentar el proceso como eterno', () => {
    expect(NOTA_VIGENCIA_PIPELINE.trim()).not.toBe('');
    expect(NOTA_VIGENCIA_PIPELINE).toMatch(/guia-estados\.md/);
  });
});
