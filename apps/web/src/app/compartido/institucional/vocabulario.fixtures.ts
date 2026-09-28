/**
 * Guardas de vocabulario para las specs de lo que se pinta en `/` y `/mis-reportes` (pie, hoja «Más», portada). Copia
 * de las reglas de los e2e (`e2e/fixtures/portal-ciudadano.ts` y `e2e/inicio.spec.ts`), que las specs de `src` no
 * pueden importar: vocabulario del motor, jerga técnica y porcentajes o notas sobre cien.
 */

/** Vocabulario del motor que el DOM ciudadano nunca muestra (texto ni atributos). */
export const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;

/** Jerga técnica prohibida en la portada, como palabra completa. */
export const JERGA = ['hash', 'SHA', 'RLS', 'JWT', 'score', 'PixelGuard', 'pgTAP', 'Supabase', 'API', 'uuid', 'umbral'] as const;

/** Un porcentaje o una nota sobre cien. */
export const PORCENTAJE = /\b\d{1,3}([.,]\d+)?\s*(\/\s*100|%)/u;

/** Jerga encontrada en un texto (palabra completa, sin distinguir mayúsculas). */
export function jergaEn(texto: string): string[] {
  return JERGA.filter((termino) => new RegExp(`(?<![\\p{L}\\p{N}])${termino}(?![\\p{L}\\p{N}])`, 'iu').test(texto));
}

/** Texto visible y valores de atributos (href, `data-testid`, `aria-*`, `title`…) de un subárbol, como en los e2e. */
export function volcarTextoYAtributos(raiz: Element): string {
  const partes: string[] = [raiz.textContent ?? ''];
  for (const el of [raiz, ...Array.from(raiz.querySelectorAll('*'))]) {
    for (const atributo of Array.from(el.attributes)) {
      if (atributo.name === 'class' || atributo.name === 'style' || atributo.name.startsWith('_ng') || atributo.name.startsWith('ng-')) continue;
      partes.push(atributo.value);
    }
  }
  return partes.join('\n');
}

/** Hallazgos de las tres guardas sobre un texto; vacío = limpio. */
export function problemasDeVocabulario(texto: string): string[] {
  const hallazgos: string[] = [];
  const motor = VOCABULARIO_MOTOR.exec(texto);
  if (motor) hallazgos.push(`motor: ${motor[0]}`);
  for (const termino of jergaEn(texto)) hallazgos.push(`jerga: ${termino}`);
  const porcentaje = PORCENTAJE.exec(texto);
  if (porcentaje) hallazgos.push(`porcentaje: ${porcentaje[0]}`);
  return hallazgos;
}
