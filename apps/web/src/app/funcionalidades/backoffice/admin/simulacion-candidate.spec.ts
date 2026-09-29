import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Fuente de autoría del render de Simulación: el `candidate.json` que se ejecutó con el generador real de Archify
 * (`finalize architecture --quality showcase`) y cuyo export se integró en `admin-simulacion.component.ts`.
 *
 * Aquí se afirman las invariantes de contenido reproducibles en CI (tipo, cadena, fronteras, aportes, sin HEX). La
 * validación formal contra `schemas/architecture.schema.json` la da el propio `finalize`/`validate` de Archify, que
 * queda registrada en el handoff del CA; no se copia el esquema externo al repositorio.
 */
const RUTA = 'src/app/funcionalidades/backoffice/admin/simulacion-candidate.json';

interface Componente {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly sublabel?: string;
}

interface Frontera {
  readonly kind: string;
  readonly label: string;
  readonly wraps: readonly string[];
}

interface Conexion {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly variant?: string;
}

interface Candidate {
  readonly schema_version: number;
  readonly diagram_type: string;
  readonly meta: { readonly title: string; readonly output: string; readonly quality_profile?: string; readonly animation?: string };
  readonly components: readonly Componente[];
  readonly boundaries: readonly Frontera[];
  readonly connections: readonly Conexion[];
}

const leer = (): Candidate => JSON.parse(readFileSync(resolve(process.cwd(), RUTA), 'utf8')) as Candidate;

const CADENA = [
  'ciudadano-pwa',
  'api-ingesta',
  'cola-base',
  'worker',
  'integridad',
  'contexto',
  'forense',
  'escena',
  'puntaje',
  'validador',
  'decision',
  'retencion',
];

describe('simulacion-candidate.json (fuente de autoría del render de Archify)', () => {
  it('declara el tipo architecture y la calidad showcase', () => {
    const candidate = leer();
    expect(candidate.schema_version).toBe(1);
    expect(candidate.diagram_type).toBe('architecture');
    expect(candidate.meta.quality_profile).toBe('showcase');
    expect(candidate.meta.output).toMatch(/\.html$/);
  });

  it('contiene los 12 nodos de la cadena en orden y el aporte de señal PixelGuard/NeuroCNT', () => {
    const ids = leer().components.map((componente) => componente.id);
    expect(ids.filter((id) => id !== 'pixelguard-neurocnt')).toEqual(CADENA);
    expect(ids).toContain('pixelguard-neurocnt');
    for (const componente of leer().components) {
      expect(componente.label.trim(), componente.id).not.toBe('');
      expect(componente.sublabel?.trim(), componente.id).not.toBe('');
    }
  });

  it('declara las cuatro fronteras del proceso y envuelve todos los nodos en alguna', () => {
    const candidate = leer();
    expect(candidate.boundaries.map((frontera) => frontera.label)).toEqual([
      'Origen ciudadano',
      'Ingesta y cola',
      'Análisis automático',
      'Decisión y cierre',
    ]);
    const envueltos = new Set(candidate.boundaries.flatMap((frontera) => frontera.wraps));
    for (const componente of candidate.components) expect(envueltos.has(componente.id), componente.id).toBe(true);
    expect(candidate.boundaries.every((frontera) => frontera.kind === 'region')).toBe(true);
  });

  it('conecta la cadena y marca los tres aportes con trazo discontinuo, sin animación', () => {
    const candidate = leer();
    for (let i = 0; i < CADENA.length - 1; i++) {
      expect(candidate.connections.some((c) => c.from === CADENA[i] && c.to === CADENA[i + 1])).toBe(true);
    }
    const aportes = candidate.connections.filter((c) => c.from === 'pixelguard-neurocnt');
    expect(aportes.map((c) => c.to)).toEqual(['forense', 'escena', 'puntaje']);
    expect(aportes.every((c) => c.variant === 'dashed')).toBe(true);
    expect(candidate.meta.animation).toBeUndefined();
  });

  it('no trae colores literales ni vectores prohibidos (solo tokens de contenido)', () => {
    const crudo = readFileSync(resolve(process.cwd(), RUTA), 'utf8');
    expect(crudo).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(crudo).not.toMatch(/<script/i);
    expect(crudo).not.toMatch(/rgb\(|rgba\(/);
  });
});
