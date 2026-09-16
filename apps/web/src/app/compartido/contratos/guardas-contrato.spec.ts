import { Validator, type Schema } from '@cfworker/json-schema';

import decisionRegistradaInvalida from '@contratos/examples/decision_registrada.v1.invalido.json';
import decisionRegistradaValida from '@contratos/examples/decision_registrada.v1.valido.json';
import reciboOriginalInvalido from '@contratos/examples/recibo_original.v1.invalido.json';
import reciboOriginalValido from '@contratos/examples/recibo_original.v1.valido.json';
import reporteCreadoInvalido from '@contratos/examples/reporte_creado.v1.invalido.json';
import reporteCreadoValido from '@contratos/examples/reporte_creado.v1.valido.json';
import urlEvidenciaInvalida from '@contratos/examples/url_evidencia.v1.invalido.json';
import urlEvidenciaValida from '@contratos/examples/url_evidencia.v1.valido.json';
import esquemaDecisionRegistrada from '@contratos/schemas/decision_registrada.v1.json';
import esquemaReciboOriginal from '@contratos/schemas/recibo_original.v1.json';
import esquemaReporteCreado from '@contratos/schemas/reporte_creado.v1.json';
import esquemaUrlEvidencia from '@contratos/schemas/url_evidencia.v1.json';

import { esReciboOriginalV1, esReporteCreadoV1 } from '../../funcionalidades/captura/ingesta/ingesta-api.logica';
import { esDecisionRegistradaV1, esUrlEvidenciaV1 } from '../clientes/api-custodia.logica';

/**
 * DA-26 — las guardas síncronas de las respuestas de la API copian a mano partes del contrato (requeridos, enumerados,
 * TTL, MIME, límites). Estas pruebas las atan a `packages/contracts`: aceptan el ejemplo válido, rechazan el inválido
 * y, sobre variantes del ejemplo válido generadas desde el propio JSON Schema (requerido ausente, cada valor de cada
 * `enum` y uno fuera, tipo cambiado, `minimum`/`maximum`, `null` admitido), responden igual que el validador del
 * esquema. Un enumerado o un requerido que cambie en el contrato hace fallar la guarda que no lo siga. Los `pattern` y
 * `format` de texto no se comparan: la guarda comprueba forma y enumerados, y el HMAC del recibo lo valida la API.
 */

interface Propiedad {
  readonly type?: string;
  readonly enum?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly anyOf?: readonly Propiedad[];
  readonly properties?: Readonly<Record<string, Propiedad>>;
  readonly required?: readonly string[];
}

interface Variante {
  readonly descripcion: string;
  readonly valor: unknown;
}

type Objeto = Record<string, unknown>;

function conCambio(base: unknown, camino: readonly string[], cambio: (padre: Objeto, clave: string) => void): unknown {
  const copia = structuredClone(base) as Objeto;
  let padre = copia;
  for (const segmento of camino.slice(0, -1)) padre = padre[segmento] as Objeto;
  cambio(padre, camino.at(-1) ?? '');
  return copia;
}

const poner = (base: unknown, camino: readonly string[], valor: unknown) => conCambio(base, camino, (padre, clave) => (padre[clave] = valor));
const quitar = (base: unknown, camino: readonly string[]) => conCambio(base, camino, (padre, clave) => delete padre[clave]);

/** Variantes del ejemplo válido a partir del esquema, recorriendo también los objetos anidados. */
function variantes(esquema: Propiedad, base: unknown, ruta: readonly string[] = []): Variante[] {
  const salida: Variante[] = [];
  for (const [clave, propiedad] of Object.entries(esquema.properties ?? {})) {
    const camino = [...ruta, clave];
    const nombre = camino.join('.');
    const agregar = (descripcion: string, valor: unknown) => salida.push({ descripcion: `${nombre}: ${descripcion}`, valor: poner(base, camino, valor) });

    if (esquema.required?.includes(clave)) salida.push({ descripcion: `${nombre}: ausente`, valor: quitar(base, camino) });
    if (propiedad.enum) {
      for (const valor of propiedad.enum) agregar(`enum ${JSON.stringify(valor)}`, valor);
      const numerico = propiedad.enum.some((v) => typeof v === 'number');
      agregar('fuera del enum', numerico ? Math.max(...propiedad.enum.filter((v): v is number => typeof v === 'number')) + 1 : 'zz_fuera_de_contrato');
    }
    if (propiedad.anyOf?.some((opcion) => opcion.type === 'null')) agregar('null admitido', null);
    switch (propiedad.type) {
      case 'string':
        agregar('número en lugar de texto', 12345);
        break;
      case 'integer':
        agregar('texto en lugar de entero', '1');
        agregar('no entero', 1.5);
        if (propiedad.minimum !== undefined) {
          agregar('en el mínimo', propiedad.minimum);
          agregar('bajo el mínimo', propiedad.minimum - 1);
        }
        if (propiedad.maximum !== undefined) {
          agregar('en el máximo', propiedad.maximum);
          agregar('sobre el máximo', propiedad.maximum + 1);
        }
        break;
      case 'boolean':
        agregar('texto en lugar de booleano', 'true');
        break;
      case 'object':
        agregar('texto en lugar de objeto', 'x');
        salida.push(...variantes(propiedad, base, camino));
        break;
    }
  }
  return salida;
}

interface CasoContrato {
  readonly nombre: string;
  readonly esquema: unknown;
  readonly valido: { readonly value: unknown };
  readonly invalido: { readonly value: unknown };
  readonly guarda: (valor: unknown) => boolean;
}

const CASOS: readonly CasoContrato[] = [
  { nombre: 'url_evidencia.v1', esquema: esquemaUrlEvidencia, valido: urlEvidenciaValida, invalido: urlEvidenciaInvalida, guarda: esUrlEvidenciaV1 },
  { nombre: 'decision_registrada.v1', esquema: esquemaDecisionRegistrada, valido: decisionRegistradaValida, invalido: decisionRegistradaInvalida, guarda: esDecisionRegistradaV1 },
  { nombre: 'recibo_original.v1', esquema: esquemaReciboOriginal, valido: reciboOriginalValido, invalido: reciboOriginalInvalido, guarda: esReciboOriginalV1 },
  { nombre: 'reporte_creado.v1', esquema: esquemaReporteCreado, valido: reporteCreadoValido, invalido: reporteCreadoInvalido, guarda: esReporteCreadoV1 },
];

describe('guardas síncronas atadas a packages/contracts (DA-26)', () => {
  for (const caso of CASOS) {
    describe(caso.nombre, () => {
      const validador = new Validator(caso.esquema as Schema, '2020-12', false);

      it('acepta el ejemplo válido y rechaza el inválido, igual que el esquema', () => {
        expect(validador.validate(caso.valido.value).valid).toBe(true);
        expect(caso.guarda(caso.valido.value)).toBe(true);
        expect(validador.validate(caso.invalido.value).valid).toBe(false);
        expect(caso.guarda(caso.invalido.value)).toBe(false);
      });

      it('rechaza lo que no es un objeto', () => {
        for (const valor of [null, undefined, 'x', 1, [], [caso.valido.value]]) expect(caso.guarda(valor)).toBe(false);
      });

      it('responde igual que el JSON Schema en cada variante del ejemplo válido (requeridos, enumerados, tipos, límites y null)', () => {
        const lista = variantes(caso.esquema as Propiedad, caso.valido.value);
        expect(lista.length).toBeGreaterThan(5);
        const discrepancias = lista
          .map((v) => ({ ...v, esquema: validador.validate(v.valor).valid, guarda: caso.guarda(v.valor) }))
          .filter((v) => v.esquema !== v.guarda)
          .map((v) => `${v.descripcion} → esquema ${v.esquema}, guarda ${v.guarda}`);
        expect(discrepancias).toEqual([]);
      });
    });
  }
});
