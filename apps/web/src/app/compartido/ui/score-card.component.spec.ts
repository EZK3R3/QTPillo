import { TestBed } from '@angular/core/testing';
import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

import { ScoreCardComponent } from './score-card.component';

const EV = '11111111-1111-4111-8111-111111111111';
const EV2 = '22222222-2222-4222-8222-222222222222';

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

/** Señal no evaluada mínima (forma del contrato): clave + estado + motivo, sin cálculo. */
function senalNoEvaluada(clave: string, estado: 'omitida' | 'fallida', motivo: Senal['motivo_omision']): Senal {
  return {
    clave,
    familia: 'captura',
    estado_evaluacion: estado,
    motivo_omision: motivo,
    valor: null,
    valor_bool: null,
    puntaje: null,
    confianza: null,
    peso_nominal: 0,
    peso: 0,
    contribucion: 0,
    penalizacion: 0,
    umbral_aplicado: null,
    modelo_id: null,
    explicacion: '',
    evidencia_salida_id: null,
  };
}

/**
 * Caso de la captura 92/100: 4 comprobaciones con «Dato ausente» (no colapsan) + 1 desactivada en la
 * evidencia 1, y una fallida + una clave desconocida en la evidencia 2. `omitidas` global es la unión.
 */
function cardConNoEvaluadas(): ScoreCardV3 {
  const base = card();
  const plantilla = base.evidencias[0];
  if (!plantilla) throw new Error('fixture');
  const omitidas1: ScoreCardV3['omitidas'] = [
    { clave: 'moire_fft', motivo: 'dato_ausente' },
    { clave: 'trufor_prob', motivo: 'dato_ausente' },
    { clave: 'phash_dup', motivo: 'dato_ausente' },
    { clave: 'hash_coincide', motivo: 'dato_ausente' },
    { clave: 'gps_en_ciudad', motivo: 'desactivada_por_configuracion' },
  ];
  const omitidas2: ScoreCardV3['omitidas'] = [
    { clave: 'calidad_imagen', motivo: 'recurso_no_accesible' },
    { clave: 'zz_desconocida', motivo: 'dato_ausente' },
  ];
  return {
    ...base,
    evidencia_determinante_id: EV,
    evidencias: [
      { ...plantilla, omitidas: omitidas1, senales: omitidas1.map((o) => senalNoEvaluada(o.clave, 'omitida', o.motivo)) },
      {
        ...plantilla,
        evidencia_id: EV2,
        orden: 2,
        score: 60,
        score_bruto: 60,
        omitidas: omitidas2,
        senales: [
          senalNoEvaluada('calidad_imagen', 'fallida', 'recurso_no_accesible'),
          senalNoEvaluada('zz_desconocida', 'omitida', 'dato_ausente'),
        ],
      },
    ],
    omitidas: [...omitidas1, ...omitidas2],
  };
}

const textosDeItems = (bloque: Element | null): (string | undefined)[] =>
  [...(bloque?.querySelectorAll('li') ?? [])].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());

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

  it('la ayuda de la puntuación global es un botón nativo que anuncia qué es y qué no es', async () => {
    const raiz = await pintar(card());
    const boton = porTestid(raiz, 'score-ayuda-boton');
    expect(boton?.tagName).toBe('BUTTON');
    expect(boton?.getAttribute('aria-label')).toBe('Qué significa la puntuación global');
    const id = boton?.getAttribute('aria-describedby') ?? '';
    expect(id).toBe('sc-ayuda-global');
    const tooltip = raiz.querySelector<HTMLElement>(`#${id}`);
    expect(tooltip).toBe(porTestid(raiz, 'score-ayuda-tooltip'));
    expect(tooltip?.getAttribute('role')).toBe('tooltip');
    const texto = tooltip?.textContent ?? '';
    expect(texto).toContain('Puntuación global de la evaluación');
    expect(texto).toContain('Índice heurístico de 0 a 100');
    expect(texto).toContain('ponderado por el perfil de análisis');
    expect(texto).toContain('No es un porcentaje de acierto del análisis');
    expect(texto).toContain('un porcentaje de autenticidad de la imagen');
    expect(texto).toContain('una probabilidad de fraude');
  });

  it('la ayuda no vuelca el cálculo y conserva número, banda y salvedad', async () => {
    const raiz = await pintar(card());
    const texto = (porTestid(raiz, 'score-ayuda-tooltip')?.textContent ?? '').toLowerCase();
    for (const tecnico of ['peso', 'umbral', 'fórmula', 'agregación', 'mínimo', 'σ']) {
      expect(texto).not.toContain(tecnico);
    }
    expect(porTestid(raiz, 'score-total')?.textContent?.trim()).toBe('80');
    expect(porTestid(raiz, 'score-banda')?.textContent?.trim()).toBe('Revisión alta');
    expect(raiz.textContent).toContain('Este puntaje no es una probabilidad de fraude');
  });

  it('la ayuda vive junto al número y el botón admite foco por teclado', async () => {
    const raiz = await pintar(card());
    const boton = porTestid(raiz, 'score-ayuda-boton');
    expect(porTestid(raiz, 'score-total')?.closest('.total')).toBe(boton?.closest('.total'));
    (boton as HTMLButtonElement | null)?.focus();
    expect(document.activeElement).toBe(boton);
    expect(boton?.getAttribute('aria-describedby')).toBe(porTestid(raiz, 'score-ayuda-tooltip')?.id);
  });

  it('global: cada comprobación no evaluada muestra nombre — motivo · estado, sin colapsar el motivo', async () => {
    const raiz = await pintar(cardConNoEvaluadas());
    const bloque = porTestid(raiz, 'score-omitidas');
    const items = textosDeItems(bloque);
    expect(items).toHaveLength(7);
    expect(bloque?.textContent).toContain('Comprobaciones no evaluadas');
    expect(bloque?.textContent).toContain('Recaptura de pantalla — Dato ausente · Omitida');
    expect(bloque?.textContent).toContain('Integridad en tránsito — Dato ausente · Omitida');
    expect(bloque?.textContent).toContain('Calidad de imagen — Recurso no accesible · Fallida');
    expect(bloque?.textContent).toContain('Comprobación sin nombre disponible — Dato ausente · Omitida');
    // 4 claves con el mismo motivo no colapsan en una sola línea con «Dato ausente» repetido.
    expect(items.filter((t) => t?.includes('Dato ausente · Omitida'))).toHaveLength(5);
  });

  it('vista por evidencia: lista solo las de esa evidencia, con su estado real', async () => {
    const raiz = await pintar(cardConNoEvaluadas(), EV);
    const bloque = porTestid(raiz, 'score-omitidas');
    const items = textosDeItems(bloque);
    expect(items).toHaveLength(5);
    expect(items.every((t) => t?.includes('· evidencia 1'))).toBe(true);
    expect(bloque?.textContent).toContain('Recaptura de pantalla — Dato ausente · Omitida');
    expect(bloque?.textContent).not.toContain('Calidad de imagen');
  });

  it('global (GAP 1): una clave omitida en una evidencia y fallida en otra se rotula Fallida', async () => {
    const base = cardConNoEvaluadas();
    const segunda = base.evidencias[1];
    if (!segunda) throw new Error('fixture');
    segunda.senales.push(senalNoEvaluada('hash_coincide', 'fallida', 'recurso_no_accesible'));
    const raiz = await pintar(base);
    const item = [...(porTestid(raiz, 'score-omitidas')?.querySelectorAll('li') ?? [])].find((li) =>
      li.textContent?.includes('Integridad en tránsito'),
    );
    expect(item?.textContent).toContain('· Fallida');
  });

  it('no expone la clave técnica de ninguna comprobación no evaluada', async () => {
    const raiz = await pintar(cardConNoEvaluadas());
    const texto = porTestid(raiz, 'score-omitidas')?.textContent ?? '';
    for (const clave of ['moire_fft', 'trufor_prob', 'phash_dup', 'hash_coincide', 'gps_en_ciudad', 'calidad_imagen', 'zz_desconocida']) {
      expect(texto).not.toContain(clave);
    }
  });
});
