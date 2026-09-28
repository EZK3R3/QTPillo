#!/usr/bin/env node
/**
 * Registro de almacenamiento (R2.2, DA-64): todo lo que apps/web guarda o usa en el navegador está declarado en
 * `src/app/compartido/privacidad/registro-almacenamiento.json`, la fuente que muestra el centro de privacidad. Recorre
 * `src/**` (archivos `.ts` sin `.spec.ts`) con el analizador de TypeScript, así que solo cuenta el código y nunca los
 * comentarios, y termina con exit 1, con una línea por causa, si:
 *   - el registro no tiene la forma esperada: `version` 1; cada entrada con exactamente clave, patron, almacen,
 *     categoria, finalidad, conservacion, superficie y valor_visible; almacén, categoría y superficie de su lista
 *     cerrada; textos de 10 a 400 caracteres sin signos de admiración; un patrón lleva `<nombre>` o `*` y una clave
 *     exacta no; sin repetir clave y almacén;
 *   - un literal con forma de clave propia (`qtpillo.` o `qtpillo-` y después `[a-z0-9.-]`, terminado en letra o
 *     dígito) no está declarado. Los que llevan `/`, como el nombre del cliente `qtpillo-pwa/<versión>`, no son claves, y
 *     un prefijo como `'qtpillo.'` (para filtrar con `startsWith`) tampoco;
 *   - una clave armada en tiempo de ejecución que empieza por `qtpillo.` o `qtpillo-` (plantilla o concatenación) no
 *     casa con ningún patrón declarado;
 *   - `openDB(…)` de `idb` (también con alias) o `indexedDB.open(…)` abre una base que no está declarada en `indexedDB`
 *     o cuyo nombre no se reduce a un literal (el literal mismo o una constante de módulo con literal, propia o importada);
 *   - `caches.open(…)`, `localStorage.setItem(…)` o `sessionStorage.setItem(…)` usan un nombre literal (o constante)
 *     que no está declarado en su almacén; lo mismo una escritura por propiedad o índice (`localStorage.x = …`,
 *     `sessionStorage['x'] ??= …`, `localStorage.x++`), que guarda igual que `setItem`. Un nombre que llega por
 *     parámetro no se puede comprobar aquí: lo cubre la regla de los literales, porque toda clave propia nace de un
 *     literal `qtpillo.*`/`qtpillo-*`;
 *   - hay una escritura en `document.cookie` (asignación, `+=`…), en `['cookie']` o con `cookieStore.set`/`delete`:
 *     QTPillo no usa cookies. Leer `document.cookie` (el centro de privacidad cuenta las que haya) sí está permitido.
 * Informa, sin fallar, las entradas exactas `qtpillo*` que ningún archivo usa todavía.
 *
 * Uso: node scripts/verificar-almacenamiento.mjs [--src <carpeta>] [--registro <archivo.json>]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const RAIZ_WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const RUTA_REGISTRO = 'src/app/compartido/privacidad/registro-almacenamiento.json';
export const ALMACENES = ['localStorage', 'sessionStorage', 'indexedDB', 'cacheStorage', 'webLocks', 'broadcastChannel'];
export const CATEGORIAS = ['necesaria', 'preferencia', 'medicion', 'coordinacion'];
export const SUPERFICIES = ['portal', 'backoffice'];
export const CAMPOS_ENTRADA = ['clave', 'patron', 'almacen', 'categoria', 'finalidad', 'conservacion', 'superficie', 'valor_visible'];

/** Literal con forma de clave propia de QTPillo (`^qtpillo[.-][a-z0-9.-]+$` que no termina en separador). */
export const CLAVE_PROPIA = /^qtpillo[.-][a-z0-9.-]*[a-z0-9]$/;
/** Comienzo de una clave armada en tiempo de ejecución (`qtpillo.` o `qtpillo-` más un tramo opcional). */
const INICIO_CLAVE_PROPIA = /^qtpillo[.-][a-z0-9.-]*$/;
/** Tramo literal que puede continuar una clave armada. */
const TRAMO_CLAVE = /^[a-z0-9.-]*$/;
/** Marca que ocupa, en la forma de una clave armada, cada valor que solo se conoce en tiempo de ejecución. */
export const MARCA_VALOR = '<valor>';
const LARGO_TEXTO = { minimo: 10, maximo: 400 };

/** RegExp anclada de una clave del registro: `<nombre>` = uno o más caracteres, `*` = cualquier resto; lo demás, literal. */
export function expresionDeClave(clave) {
  const fuente = clave
    .split(/(<[^<>]+>|\*)/)
    .map((parte) => (parte === '*' ? '.*' : /^<[^<>]+>$/.test(parte) ? '.+' : parte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${fuente}$`);
}

/** true si `valor` está declarado (exacto o por patrón), en cualquier almacén o solo en `almacen`. */
export function claveDeclarada(registro, valor, almacen = null) {
  return registro.entradas.some(
    (e) => (!almacen || e.almacen === almacen) && (e.patron ? expresionDeClave(e.clave).test(valor) : e.clave === valor),
  );
}

/** Errores de forma del registro; vacío = cumple el esquema del design (versión 1). */
export function validarRegistro(registro) {
  if (!registro || typeof registro !== 'object' || Array.isArray(registro)) return ['el registro no es un objeto JSON'];
  const errores = [];
  const sobrantes = Object.keys(registro).filter((k) => !['version', 'entradas'].includes(k));
  if (sobrantes.length) errores.push(`el registro tiene campos no admitidos: ${sobrantes.join(', ')}`);
  if (registro.version !== 1) errores.push(`version = ${JSON.stringify(registro.version)}; se esperaba 1`);
  if (!Array.isArray(registro.entradas) || !registro.entradas.length) {
    errores.push('entradas debe ser una lista con al menos una entrada');
    return errores;
  }
  const vistas = new Set();
  registro.entradas.forEach((e, i) => {
    const donde = `entrada ${i + 1}${typeof e?.clave === 'string' ? ` (${e.clave})` : ''}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      errores.push(`${donde}: no es un objeto`);
      return;
    }
    const faltan = CAMPOS_ENTRADA.filter((c) => !Object.hasOwn(e, c));
    const sobran = Object.keys(e).filter((c) => !CAMPOS_ENTRADA.includes(c));
    if (faltan.length) errores.push(`${donde}: faltan ${faltan.join(', ')}`);
    if (sobran.length) errores.push(`${donde}: campos no admitidos ${sobran.join(', ')}`);
    if (typeof e.clave !== 'string' || !e.clave || /\s/.test(e.clave)) errores.push(`${donde}: la clave debe ser un texto sin espacios`);
    if (typeof e.patron !== 'boolean') {
      errores.push(`${donde}: patron debe ser true o false`);
    } else if (typeof e.clave === 'string') {
      if (e.patron && !/<[^<>]+>|\*/.test(e.clave)) errores.push(`${donde}: un patrón necesita <nombre> o *`);
      if (!e.patron && /[<>*]/.test(e.clave)) errores.push(`${donde}: una clave exacta no lleva <, > ni *; márcala con patron: true`);
    }
    if (!ALMACENES.includes(e.almacen)) errores.push(`${donde}: almacen ${JSON.stringify(e.almacen)} no es ${ALMACENES.join(' | ')}`);
    if (!CATEGORIAS.includes(e.categoria)) errores.push(`${donde}: categoria ${JSON.stringify(e.categoria)} no es ${CATEGORIAS.join(' | ')}`);
    for (const campo of ['finalidad', 'conservacion']) {
      const texto = e[campo];
      if (typeof texto !== 'string' || texto.trim().length < LARGO_TEXTO.minimo || texto.length > LARGO_TEXTO.maximo) {
        errores.push(`${donde}: ${campo} debe ser un texto de ${LARGO_TEXTO.minimo} a ${LARGO_TEXTO.maximo} caracteres`);
      } else if (/[!¡]/.test(texto)) {
        errores.push(`${donde}: ${campo} no lleva signos de admiración (voz de diseno-marca §13)`);
      }
    }
    const superficie = e.superficie;
    if (!Array.isArray(superficie) || !superficie.length || superficie.some((s) => !SUPERFICIES.includes(s)) || new Set(superficie).size !== superficie.length) {
      errores.push(`${donde}: superficie debe ser una lista sin repetidos de ${SUPERFICIES.join(' | ')}`);
    }
    if (typeof e.valor_visible !== 'boolean') errores.push(`${donde}: valor_visible debe ser true o false`);
    const identidad = `${e.almacen}\u0000${e.clave}`;
    if (vistas.has(identidad)) errores.push(`${donde}: repite la clave en el mismo almacén`);
    vistas.add(identidad);
  });
  return errores;
}

/** Texto de un literal de cadena o de una plantilla sin sustituciones; null en otro caso. */
function textoLiteral(nodo) {
  return nodo && (ts.isStringLiteral(nodo) || ts.isNoSubstitutionTemplateLiteral(nodo)) ? nodo.text : null;
}

/** La expresión sin paréntesis, `as`, `satisfies`, `<T>` ni `!`. */
function desenvolver(nodo) {
  let actual = nodo;
  while (
    actual &&
    (ts.isParenthesizedExpression(actual) ||
      ts.isAsExpression(actual) ||
      ts.isSatisfiesExpression(actual) ||
      ts.isTypeAssertionExpression(actual) ||
      ts.isNonNullExpression(actual))
  ) {
    actual = actual.expression;
  }
  return actual;
}

/** Último nombre del receptor de una llamada: `window.indexedDB` → `indexedDB`, `this.x?.localStorage` → `localStorage`. */
function nombreReceptor(expresion) {
  const nodo = desenvolver(expresion);
  if (!nodo) return null;
  if (ts.isIdentifier(nodo)) return nodo.text;
  if (ts.isPropertyAccessExpression(nodo)) return nodo.name.text;
  return null;
}

/** Forma `qtpillo.x.<valor>` de una plantilla que arma una clave propia; null si no es una clave. */
function formaDePlantilla(plantilla) {
  if (!INICIO_CLAVE_PROPIA.test(plantilla.head.text)) return null;
  let forma = plantilla.head.text;
  for (const tramo of plantilla.templateSpans) {
    if (!TRAMO_CLAVE.test(tramo.literal.text)) return null;
    forma += MARCA_VALOR + tramo.literal.text;
  }
  return forma;
}

const esSuma = (nodo) => ts.isBinaryExpression(nodo) && nodo.operatorToken.kind === ts.SyntaxKind.PlusToken;

function operandosDeSuma(nodo) {
  const n = desenvolver(nodo);
  return esSuma(n) ? [...operandosDeSuma(n.left), ...operandosDeSuma(n.right)] : [n];
}

/**
 * Clave que arma una concatenación `'qtpillo.x.' + valor`: `{ literal }` si todos los tramos son literales, `{ forma }`
 * con `<valor>` en cada tramo variable, o null si no empieza por un tramo `qtpillo.`/`qtpillo-` o no es una clave.
 * `operandos` son los nodos que la clave consume: no cuentan además como literales sueltos.
 */
function claveDeSuma(nodo) {
  const operandos = operandosDeSuma(nodo);
  const primero = textoLiteral(operandos[0]);
  if (primero === null || !INICIO_CLAVE_PROPIA.test(primero)) return null;
  let texto = primero;
  let variable = false;
  for (const operando of operandos.slice(1)) {
    const tramo = textoLiteral(operando);
    if (tramo === null) {
      texto += MARCA_VALOR;
      variable = true;
    } else if (TRAMO_CLAVE.test(tramo)) {
      texto += tramo;
    } else {
      return null;
    }
  }
  if (variable) return { forma: texto, operandos };
  return CLAVE_PROPIA.test(texto) ? { literal: texto, operandos } : null;
}

const ASIGNACIONES = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

/** Descripción de una escritura de cookie en el lado izquierdo de una asignación, o null. */
function destinoCookie(izquierda) {
  const nodo = desenvolver(izquierda);
  if (ts.isPropertyAccessExpression(nodo) && nodo.name.text === 'cookie') return `${nodo.expression.getText()}.cookie`;
  if (ts.isElementAccessExpression(nodo) && textoLiteral(desenvolver(nodo.argumentExpression)) === 'cookie') return `${nodo.expression.getText()}['cookie']`;
  return null;
}

/** Lo que escribe un nodo: el lado izquierdo de una asignación (`=`, `+=`, `??=`…) o el operando de `++`/`--`; o null. */
function objetivoDeEscritura(nodo) {
  if (ts.isBinaryExpression(nodo)) {
    const operador = nodo.operatorToken.kind;
    return operador >= ts.SyntaxKind.FirstAssignment && operador <= ts.SyntaxKind.LastAssignment ? nodo.left : null;
  }
  if (ts.isPrefixUnaryExpression(nodo) || ts.isPostfixUnaryExpression(nodo)) {
    return nodo.operator === ts.SyntaxKind.PlusPlusToken || nodo.operator === ts.SyntaxKind.MinusMinusToken ? nodo.operand : null;
  }
  return null;
}

/**
 * Escritura en `localStorage`/`sessionStorage` por propiedad (`localStorage.x`: `{ almacen, nodo, nombre }`) o por índice
 * (`sessionStorage['x']`: `{ almacen, nodo, argumento }`, el nombre se resuelve después); null si no escribe en ellos.
 */
function destinoAlmacen(objetivo) {
  const nodo = desenvolver(objetivo);
  if (!nodo || !(ts.isPropertyAccessExpression(nodo) || ts.isElementAccessExpression(nodo))) return null;
  const almacen = nombreReceptor(nodo.expression);
  if (almacen !== 'localStorage' && almacen !== 'sessionStorage') return null;
  return ts.isPropertyAccessExpression(nodo) ? { almacen, nodo, nombre: nodo.name.text } : { almacen, nodo, argumento: nodo.argumentExpression };
}

const esExportada = (sentencia) => sentencia.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;

/**
 * Usos de almacenamiento de un archivo: literales con forma de clave, formas de claves armadas, nombres pasados a las
 * APIs de almacenamiento (se resuelven después, con las constantes de todos los archivos) y escrituras de cookies.
 */
export function analizarFuente(texto, archivo = 'fuente.ts') {
  const fuente = ts.createSourceFile(archivo, texto, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const linea = (nodo) => fuente.getLineAndCharacterOfPosition(nodo.getStart(fuente)).line + 1;
  const resultado = {
    archivo,
    literales: [],
    formas: [],
    nombres: [],
    cookies: [],
    constantes: new Map(),
    exportadas: new Map(),
    importadas: new Map(),
  };
  const aliasOpenDb = new Set(['openDB']);

  for (const sentencia of fuente.statements) {
    if (ts.isImportDeclaration(sentencia)) {
      const enlaces = sentencia.importClause?.namedBindings;
      if (!enlaces || !ts.isNamedImports(enlaces)) continue;
      const modulo = textoLiteral(sentencia.moduleSpecifier);
      for (const elemento of enlaces.elements) {
        const original = (elemento.propertyName ?? elemento.name).text;
        resultado.importadas.set(elemento.name.text, original);
        if (modulo === 'idb' && original === 'openDB') aliasOpenDb.add(elemento.name.text);
      }
    } else if (ts.isVariableStatement(sentencia) && sentencia.declarationList.flags & ts.NodeFlags.Const) {
      for (const declaracion of sentencia.declarationList.declarations) {
        const valor = ts.isIdentifier(declaracion.name) ? textoLiteral(desenvolver(declaracion.initializer)) : null;
        if (valor === null) continue;
        resultado.constantes.set(declaracion.name.text, valor);
        if (esExportada(sentencia)) resultado.exportadas.set(declaracion.name.text, valor);
      }
    }
  }

  const registrarNombre = (almacen, llamada, nodo, estricto) => {
    resultado.nombres.push({ almacen, llamada, argumento: nodo.arguments[0], linea: linea(nodo), estricto });
  };

  /** Tramos literales ya contados dentro de una clave concatenada. */
  const consumidos = new Set();

  const visitar = (nodo) => {
    const literal = textoLiteral(nodo);
    if (literal !== null && !consumidos.has(nodo) && CLAVE_PROPIA.test(literal)) resultado.literales.push({ valor: literal, linea: linea(nodo) });

    if (ts.isTemplateExpression(nodo)) {
      const forma = formaDePlantilla(nodo);
      if (forma) resultado.formas.push({ forma, linea: linea(nodo) });
    }

    // Solo la raíz de cada cadena de `+` (`a + b + c` es `(a + b) + c`); el recorrido llega a ella antes que a sus tramos.
    if (esSuma(nodo) && !(esSuma(nodo.parent) && nodo.parent.left === nodo)) {
      const clave = claveDeSuma(nodo);
      if (clave) for (const operando of clave.operandos) consumidos.add(operando);
      if (clave?.literal) resultado.literales.push({ valor: clave.literal, linea: linea(nodo) });
      if (clave?.forma) resultado.formas.push({ forma: clave.forma, linea: linea(nodo) });
    }

    if (ts.isCallExpression(nodo) && nodo.arguments.length) {
      const llamado = desenvolver(nodo.expression);
      const metodo = ts.isPropertyAccessExpression(llamado) ? llamado.name.text : null;
      const receptor = ts.isPropertyAccessExpression(llamado) ? nombreReceptor(llamado.expression) : null;
      if ((ts.isIdentifier(llamado) && aliasOpenDb.has(llamado.text)) || metodo === 'openDB') {
        registrarNombre('indexedDB', 'openDB', nodo, true);
      } else if (metodo === 'open' && receptor === 'indexedDB') {
        registrarNombre('indexedDB', 'indexedDB.open', nodo, true);
      } else if (metodo === 'open' && receptor === 'caches') {
        registrarNombre('cacheStorage', 'caches.open', nodo, false);
      } else if (metodo === 'setItem' && (receptor === 'localStorage' || receptor === 'sessionStorage')) {
        registrarNombre(receptor, `${receptor}.setItem`, nodo, false);
      }
    }

    if (ts.isCallExpression(nodo)) {
      const llamado = desenvolver(nodo.expression);
      if (ts.isPropertyAccessExpression(llamado) && ['set', 'delete'].includes(llamado.name.text) && nombreReceptor(llamado.expression) === 'cookieStore') {
        resultado.cookies.push({ linea: linea(nodo), destino: `cookieStore.${llamado.name.text}` });
      }
    }

    if (ts.isBinaryExpression(nodo) && ASIGNACIONES.has(nodo.operatorToken.kind)) {
      const destino = destinoCookie(nodo.left);
      if (destino) resultado.cookies.push({ linea: linea(nodo), destino });
    }

    // `localStorage.x = …`, `sessionStorage['x'] ??= …` o `localStorage.x++` guardan igual que `setItem`.
    const escrito = destinoAlmacen(objetivoDeEscritura(nodo));
    if (escrito) {
      resultado.nombres.push({
        almacen: escrito.almacen,
        llamada: `la escritura ${escrito.nodo.getText(fuente)}`,
        argumento: escrito.argumento,
        nombre: escrito.nombre,
        linea: linea(nodo),
        estricto: false,
      });
    }

    ts.forEachChild(nodo, visitar);
  };
  visitar(fuente);
  return resultado;
}

/** Nombre literal al que se reduce el argumento: literal, constante de módulo o constante importada; null si no se puede. */
function resolverNombre(argumento, analisis, exportadas) {
  const nodo = desenvolver(argumento);
  if (!nodo) return null;
  const literal = textoLiteral(nodo);
  if (literal !== null) return literal;
  if (!ts.isIdentifier(nodo)) return null;
  if (analisis.constantes.has(nodo.text)) return analisis.constantes.get(nodo.text);
  const original = analisis.importadas.get(nodo.text);
  const valores = original ? exportadas.get(original) : undefined;
  return valores?.size === 1 ? [...valores][0] : null;
}

/**
 * Cruza los usos de `fuentes` ([{ archivo, texto }]) con el registro. Devuelve `errores` (una línea por causa, sin
 * repetir), `usos` (cuántos usos de almacenamiento se comprobaron) y `sinUso` (entradas exactas `qtpillo*` que ningún
 * archivo usa; informativo).
 */
export function verificarFuentes(fuentes, registro) {
  const analisis = fuentes.map(({ archivo, texto }) => analizarFuente(texto, archivo));
  const exportadas = new Map();
  for (const a of analisis) {
    for (const [nombre, valor] of a.exportadas) exportadas.set(nombre, (exportadas.get(nombre) ?? new Set()).add(valor));
  }
  const errores = [];
  const usadas = new Set();
  let usos = 0;
  for (const a of analisis) {
    for (const { valor, linea } of a.literales) {
      usos += 1;
      usadas.add(valor);
      if (!claveDeclarada(registro, valor)) errores.push(`${a.archivo}:${linea} usa «${valor}» y no está declarada en ${RUTA_REGISTRO}`);
    }
    for (const { forma, linea } of a.formas) {
      usos += 1;
      if (!claveDeclarada(registro, forma)) {
        errores.push(`${a.archivo}:${linea} arma la clave «${forma}» en tiempo de ejecución y ningún patrón de ${RUTA_REGISTRO} la cubre`);
      }
    }
    for (const { almacen, llamada, argumento, nombre: nombreFijo, linea, estricto } of a.nombres) {
      const nombre = nombreFijo ?? resolverNombre(argumento, a, exportadas);
      if (nombre === null) {
        if (estricto) errores.push(`${a.archivo}:${linea} ${llamada} abre una base cuyo nombre no se reduce a un literal: usa un literal o una constante de módulo`);
        continue;
      }
      usos += 1;
      usadas.add(nombre);
      // Una clave propia que no está en ningún almacén ya la informa la regla de los literales, donde nace.
      const informada = CLAVE_PROPIA.test(nombre) && !claveDeclarada(registro, nombre);
      if (!informada && !claveDeclarada(registro, nombre, almacen)) {
        errores.push(`${a.archivo}:${linea} ${llamada} usa «${nombre}» y no está declarada en ${almacen} en ${RUTA_REGISTRO}`);
      }
    }
    for (const { linea, destino } of a.cookies) {
      errores.push(`${a.archivo}:${linea} escribe en ${destino}: QTPillo no usa cookies (web.md §10)`);
    }
  }
  const sinUso = registro.entradas
    .filter((e) => !e.patron && e.clave.startsWith('qtpillo') && !usadas.has(e.clave))
    .map((e) => `${e.clave} (${e.almacen})`);
  return { errores: [...new Set(errores)], usos, sinUso };
}

/** Archivos `.ts` de `carpeta` (recursivo) sin `.spec.ts`, ordenados. */
export function archivosFuente(carpeta) {
  const salida = [];
  const recorrer = (directorio) => {
    for (const entrada of readdirSync(directorio, { withFileTypes: true })) {
      const ruta = join(directorio, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (entrada.isFile() && entrada.name.endsWith('.ts') && !entrada.name.endsWith('.spec.ts')) salida.push(ruta);
    }
  };
  recorrer(carpeta);
  return salida.sort();
}

function leerArgumento(argumentos, nombre) {
  const indice = argumentos.indexOf(nombre);
  return indice >= 0 && argumentos[indice + 1] ? resolve(RAIZ_WEB, argumentos[indice + 1]) : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argumentos = process.argv.slice(2);
  const carpeta = leerArgumento(argumentos, '--src') ?? resolve(RAIZ_WEB, 'src');
  const rutaRegistro = leerArgumento(argumentos, '--registro') ?? resolve(RAIZ_WEB, RUTA_REGISTRO);
  if (!existsSync(rutaRegistro)) {
    console.error(`verificar-almacenamiento: no encuentro el registro ${rutaRegistro}`);
    process.exit(1);
  }
  if (!existsSync(carpeta)) {
    console.error(`verificar-almacenamiento: no encuentro la carpeta ${carpeta}`);
    process.exit(1);
  }
  let registro;
  try {
    registro = JSON.parse(readFileSync(rutaRegistro, 'utf8'));
  } catch (error) {
    console.error(`verificar-almacenamiento: ${rutaRegistro} no es JSON válido (${error.message})`);
    process.exit(1);
  }
  const erroresRegistro = validarRegistro(registro);
  if (erroresRegistro.length) {
    for (const e of erroresRegistro) console.error(`verificar-almacenamiento: ${e}`);
    process.exit(1);
  }
  const rutas = archivosFuente(carpeta);
  const fuentes = rutas.map((ruta) => ({ archivo: relative(RAIZ_WEB, ruta).split(sep).join('/'), texto: readFileSync(ruta, 'utf8') }));
  const { errores, usos, sinUso } = verificarFuentes(fuentes, registro);
  if (errores.length) {
    for (const e of errores) console.error(`verificar-almacenamiento: ${e}`);
    console.error(
      'verificar-almacenamiento: declara cada clave con su almacén, categoría, finalidad y conservación en el registro (DA-64) o quítala; nunca escribas cookies.',
    );
    process.exit(1);
  }
  console.log(
    `verificar-almacenamiento: ${rutas.length} archivos de src sin specs; ${usos} usos de almacenamiento, todos declarados en las ` +
      `${registro.entradas.length} entradas del registro; ninguna escritura de cookies.`,
  );
  if (sinUso.length) console.log(`verificar-almacenamiento: declaradas y todavía sin uso en src: ${sinUso.join(', ')}.`);
}
