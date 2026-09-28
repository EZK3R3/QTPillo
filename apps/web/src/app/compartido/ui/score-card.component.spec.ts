import { TestBed } from '@angular/core/testing';
import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

import { ScoreCardComponent } from './score-card.component';

const EV = '11111111-1111-4111-8111-111111111111';

function card(parcial: Partial<ScoreCardV3> = {}): ScoreCardV3 {
  return {
    version: 3,
    score: 80,
    score_bruto: 80,
    decision_umbral: 'aceptar',
    umbral_bajo: 40,
    umbral_alto: 70,
    perfil_id: '33333333-3333-4333-8333-333333333333',
    perfil_clave: 'perfil-2026-09-v1',
    calibrado: false,
    probabilidad_plagio: null,
    probabilidad_fraude: 0.2,
    revision_sugerida: false,
    evidencia_determinante_id: EV,
    evidencias: [
      {
        evidencia_id: EV,
        orden: 1,
        score: 80,
        score_bruto: 80,
        decision_umbral: 'aceptar',
        probabilidad_plagio: null,
        senales_evaluadas: 1,
        confianza_media: 0.9,
        senales: [
          {
            clave: 'recaptura_moire',
            familia: 'recaptura',
            estado_evaluacion: 'evaluada',
            motivo_omision: null,
            valor: 0.1,
            valor_bool: null,
            puntaje: 80,
            confianza: 0.9,
            peso_nominal: 1,
            peso: 1,
            contribucion: 80,
            penalizacion: 20,
            umbral_aplicado: null,
            modelo_id: null,
            explicacion: 'Sin patrón de muaré.',
            evidencia_salida_id: null,
          },
        ],
        vetos: [],
        omitidas: [],
      },
    ],
    agregacion: { metodo: 'minimo_con_consenso', promedio: 80, divergencia: 0, revision_sugerida: false, evidencia_determinante_id: EV },
    vetos: [],
    omitidas: [],
    senales_evaluadas: 1,
    senales_catalogo: 17,
    ...parcial,
  };
}

async function pintar(valor: ScoreCardV3, evidenciaId: string | null = null): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ScoreCardComponent);
  fixture.componentRef.setInput('card', valor);
  fixture.componentRef.setInput('evidenciaId', evidenciaId);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

/** Card con una señal `moire_fft` en observación y el `detalle` realista de la corrida (D10). */
function conRecaptura(detalle: NonNullable<Senal['detalle']>): ScoreCardV3 {
  const conShadow = card();
  const ev = conShadow.evidencias[0];
  const base = ev?.senales[0];
  if (!ev || !base) throw new Error('fixture');
  conShadow.evidencias[0] = {
    ...ev,
    senales: [
      base,
      { ...base, clave: 'moire_fft', estado_evaluacion: 'shadow', puntaje: null, valor: 0.4, confianza: null, peso_nominal: 0, peso: 0, contribucion: 0, penalizacion: 0, explicacion: 'Heurística FFT en observación.', detalle },
    ],
  };
  return conShadow;
}

const observations = (raiz: HTMLElement) => [...raiz.querySelectorAll<HTMLElement>('[data-testid="observacion-recaptura"]')];

const porTestid = (raiz: HTMLElement, id: string) => raiz.querySelector(`[data-testid="${id}"]`);

describe('ScoreCardComponent', () => {
  it('omitidas y vetos vacíos siguen presentes con «Ninguna» / «Ninguno»', async () => {
    const raiz = await pintar(card());
    expect(porTestid(raiz, 'score-omitidas')?.textContent).toContain('Ninguna');
    expect(porTestid(raiz, 'score-vetos')?.textContent).toContain('Ninguno');
  });

  it('muestra número, banda de revisión, la salvedad de no probabilidad y sin contabilidad técnica', async () => {
    const raiz = await pintar(card());
    expect(porTestid(raiz, 'score-total')?.textContent?.trim()).toBe('80');
    expect(porTestid(raiz, 'score-banda')?.textContent?.trim()).toBe('Revisión alta');
    expect(porTestid(raiz, 'score-calibracion')?.textContent).toContain('No calibrado');
    expect(raiz.textContent).toContain('Este puntaje no es una probabilidad de fraude');
    expect(raiz.textContent).not.toContain('Perfil');
    expect(raiz.textContent).not.toContain('Score bruto');
    expect(raiz.textContent).not.toContain('Σ');
  });

  it('la vista de evidencia informa sin pie aritmético y no alerta cuando cuadra', async () => {
    const raiz = await pintar(card(), EV);
    expect(porTestid(raiz, 'tabla-senales')).not.toBeNull();
    expect(porTestid(raiz, 'score-pie')).toBeNull();
    expect(porTestid(raiz, 'aviso-aritmetica')).toBeNull();
  });

  it('una señal shadow se rotula «En observación», no como fallida, y no rompe la aritmética', async () => {
    const conShadow = card();
    const ev = conShadow.evidencias[0];
    const base = ev?.senales[0];
    if (!ev || !base) throw new Error('fixture');
    conShadow.evidencias[0] = {
      ...ev,
      senales: [
        base,
        {
          ...base, clave: 'moire_fft', estado_evaluacion: 'shadow', puntaje: null, valor: 0.4, confianza: 0.7,
          peso_nominal: 0, peso: 0, contribucion: 0, penalizacion: 0, explicacion: 'Heurística FFT en observación.',
        },
      ],
    };
    const raiz = await pintar(conShadow, EV);
    const texto = porTestid(raiz, 'tabla-senales')?.textContent ?? '';
    expect(texto).toContain('En observación (no cuenta en el score)');
    expect(texto).not.toContain('Fallida');
    expect(porTestid(raiz, 'aviso-aritmetica')).toBeNull();
  });

  it('la recaptura en observación con timeout dice la causa en palabras, sin valor crudo', async () => {
    const raiz = await pintar(conRecaptura({ estado_detector: 'no_evaluable', causa: 'timeout', modo: 'shadow', vistas_validas: 0 }), EV);
    const obs = observations(raiz).find((el) => el.textContent?.includes('tiempo disponible'));
    expect(obs?.textContent).toContain('No se pudo evaluar: no alcanzó el tiempo disponible.');
    expect(obs?.textContent).toContain('Esta observación no modifica el puntaje ni la decisión.');
    const fila = obs?.closest('tr');
    expect(fila?.querySelector('td.num')?.textContent?.trim()).toBe('—');
    expect(fila?.textContent).not.toContain('0,400');
    expect(fila?.textContent).not.toContain('Umbral');
    expect(porTestid(raiz, 'aviso-aritmetica')).toBeNull();
  });

  it('la recaptura evaluada con categorías lista los indicios en es-CO', async () => {
    const raiz = await pintar(conRecaptura({ estado_detector: 'evaluada', categorias: ['moire', 'reflejos'], modo: 'shadow' }), EV);
    const obs = observations(raiz).find((el) => el.textContent?.includes('fotografía de pantalla (muaré, reflejos)'));
    expect(obs?.textContent).toContain('Se evaluó: indicios compatibles con fotografía de pantalla (muaré, reflejos).');
    expect(obs?.textContent).toContain('Esta observación no modifica el puntaje ni la decisión.');
    expect(porTestid(raiz, 'aviso-aritmetica')).toBeNull();
  });

  it('la observación de recaptura no expone numéricos, umbrales ni «probabilidad»', async () => {
    const raiz = await pintar(conRecaptura({ estado_detector: 'evaluada', categorias: ['bandas_refresco'], modo: 'shadow' }), EV);
    const obs = observations(raiz).find((el) => el.textContent?.includes('bandas de refresco'));
    expect(obs?.textContent).not.toContain('probabilidad');
    expect(obs?.textContent).not.toContain('Umbral');
    expect(obs?.textContent).not.toContain('0,4');
    expect(porTestid(raiz, 'score-total')?.textContent?.trim()).toBe('80');
    expect(porTestid(raiz, 'aviso-aritmetica')).toBeNull();
  });

  it('si la suma no coincide, alerta roja de fallo del sistema', async () => {
    const roto = card();
    const ev = roto.evidencias[0];
    if (!ev) throw new Error('fixture');
    roto.evidencias[0] = { ...ev, senales: ev.senales.map((s) => ({ ...s, contribucion: 70 })) };
    const raiz = await pintar(roto, EV);
    expect(porTestid(raiz, 'aviso-aritmetica')?.textContent).toContain('No se puede usar esta evaluación para decidir');
    expect(porTestid(raiz, 'aviso-aritmetica')?.textContent).toContain('SC-SUMA');
  });
});
