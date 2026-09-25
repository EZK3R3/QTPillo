import { Validator, type Schema } from '@cfworker/json-schema';
import esquema from '@contratos/schemas/metadatos_captura.v1.json';

import { espejoExif } from '../servicios/exif-escritura';
import { construirMetadatosGaleria } from '../servicios/metadatos-captura';
import { CIUDADES_CATALOGO, ESCENARIOS_DEMO, type CiudadCatalogo } from './escenarios-demo';
import { aLocalBogota, datosExifFinales, diaSemanaBogota, resolverMomento, ubicacionDeEscenario } from './galeria.logica';

/**
 * T13 — escenarios de demostración: datos del catálogo del lote 21. Cada punto cae dentro del polígono de la ciudad
 * que espera (la caja envolvente de Medellín) o fuera de toda ciudad activa (Bogotá, sin polígono); el momento se
 * resuelve siempre en el pasado y en el día que el escenario promete; cada escenario produce metadatos válidos.
 */

const validador = new Validator(esquema as unknown as Schema, '2020-12', false);

/** Réplica pura del geofence de `reportes_antes_insert`: la primera ciudad activa con polígono que contiene el punto. */
function ciudadDe(lat: number, lon: number, ciudades: readonly CiudadCatalogo[] = CIUDADES_CATALOGO): string | null {
  const c = ciudades.find((x) => x.activa && x.limite && lon >= x.limite.oeste && lon <= x.limite.este && lat >= x.limite.sur && lat <= x.limite.norte);
  return c?.codigo_dane ?? null;
}

describe('escenarios de demostración (datos del catálogo)', () => {
  it('claves únicas con el patrón de escenario_demo; precisión ≤ 100 m (el contexto geotemporal la acepta)', () => {
    const claves = ESCENARIOS_DEMO.map((e) => e.clave);
    expect(new Set(claves).size).toBe(claves.length);
    expect(ESCENARIOS_DEMO.length).toBeGreaterThanOrEqual(4);
    expect(ESCENARIOS_DEMO.length).toBeLessThanOrEqual(6);
    for (const e of ESCENARIOS_DEMO) {
      expect(e.clave).toMatch(/^[a-z0-9_]{3,40}$/);
      expect(e.precision_m).toBeGreaterThan(0);
      expect(e.precision_m).toBeLessThanOrEqual(100);
      expect(e.espera.length).toBeGreaterThan(20);
    }
  });

  it('cada punto cae en la ciudad que el escenario espera según el geofence del catálogo', () => {
    for (const e of ESCENARIOS_DEMO) expect(ciudadDe(e.ubicacion.lat, e.ubicacion.lon), e.clave).toBe(e.ciudad_esperada);
    // Solo Medellín está activa y con polígono (lote 21); Bogotá y Cali, inactivas y sin polígono.
    expect(CIUDADES_CATALOGO.filter((c) => c.activa && c.limite).map((c) => c.codigo_dane)).toEqual(['05001']);
    expect(ESCENARIOS_DEMO.some((e) => e.ciudad_esperada === null)).toBe(true);
    // El centro de cada ciudad cae en su polígono si lo tiene.
    for (const c of CIUDADES_CATALOGO.filter((x) => x.limite)) expect(ciudadDe(c.centro.lat, c.centro.lon)).toBe(c.codigo_dane);
  });

  it('el momento se resuelve en el pasado y en el día prometido para distintos «ahora»', () => {
    const ahoras = [
      new Date(Date.UTC(2026, 8, 24, 15, 15)), // jueves 10:15 en Bogotá
      new Date(Date.UTC(2026, 8, 27, 4, 0)), // sábado 26, 23:00 en Bogotá
      new Date(Date.UTC(2026, 8, 29, 13, 0)), // martes 29 (día de la entrega), 08:00
    ];
    for (const ahora of ahoras) {
      for (const e of ESCENARIOS_DEMO) {
        const instante = resolverMomento(e.momento, ahora);
        expect(instante.getTime(), e.clave).toBeLessThanOrEqual(ahora.getTime());
        if (e.momento.tipo === 'ultimo_dia_semana') {
          expect(diaSemanaBogota(instante), e.clave).toBe(e.momento.dia);
          expect(aLocalBogota(instante).slice(11, 16)).toBe(e.momento.hora);
          expect(ahora.getTime() - instante.getTime()).toBeLessThan(7 * 86_400_000);
        }
      }
    }
    const pico = ESCENARIOS_DEMO.find((e) => e.clave === 'mde_centro_habil_pico')!;
    expect(diaSemanaBogota(resolverMomento(pico.momento, ahoras[0]!))).toBe(3);
    const festivo = ESCENARIOS_DEMO.find((e) => e.clave === 'mde_festivo_asuncion')!;
    const f = resolverMomento(festivo.momento, ahoras[0]!);
    expect(aLocalBogota(f)).toBe('2026-08-17T10:00:00');
    expect(diaSemanaBogota(f)).toBe(1);
  });

  it('cada escenario produce metadatos_captura.v1 válidos (vía galería, generados, con escenario_demo)', () => {
    const ahora = new Date(Date.UTC(2026, 8, 24, 15, 15));
    for (const e of ESCENARIOS_DEMO) {
      const ubicacion = ubicacionDeEscenario(e);
      const m = construirMetadatosGaleria({
        dispositivo: {},
        archivo: { mime_origen: 'image/jpeg', exif_presente: false, convertido: false },
        exif: espejoExif(datosExifFinales({ presente: false }, resolverMomento(e.momento, ahora), ubicacion)),
        procedencia: { capturado_en: 'generado', ubicacion: 'generado', orientacion: 'generado' },
        escenario_demo: e.clave,
      });
      expect(validador.validate(m).errors, e.clave).toEqual([]);
      expect(m.escenario_demo).toBe(e.clave);
    }
  });
});
