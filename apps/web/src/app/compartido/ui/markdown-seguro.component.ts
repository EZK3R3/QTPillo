import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Fragmento en línea de un bloque: texto plano, negrita, enlace externo `https://` (`enlace`) o, solo si la política
 * de enlaces lo decide, ruta interna de la app (`ruta`, se pinta con el router).
 */
export type InlineMd =
  | { readonly tipo: 'texto'; readonly texto: string }
  | { readonly tipo: 'negrita'; readonly texto: string }
  | { readonly tipo: 'enlace'; readonly texto: string; readonly href: string }
  | { readonly tipo: 'ruta'; readonly texto: string; readonly ruta: string };

/** Bloque del subconjunto de Markdown admitido. Una lista numerada lleva `ordenada` y el número con que empieza. */
export type BloqueMd =
  | { readonly tipo: 'titulo'; readonly nivel: 2 | 3; readonly contenido: readonly InlineMd[] }
  | { readonly tipo: 'parrafo'; readonly contenido: readonly InlineMd[] }
  | { readonly tipo: 'lista'; readonly items: readonly (readonly InlineMd[])[]; readonly ordenada?: true; readonly inicio?: number };

/** Adónde lleva un enlace aceptado: una ruta interna (router) o una URL externa `https://`. */
export type DestinoEnlace = { readonly tipo: 'ruta'; readonly ruta: string } | { readonly tipo: 'enlace'; readonly href: string };

/**
 * Decide cada destino `[texto](destino)`: devuelve adónde lleva o `null` para dejar solo el texto. La política por
 * defecto acepta únicamente `https://` con host (`politicaHttps`).
 */
export type PoliticaEnlaces = (destino: string) => DestinoEnlace | null;

/** Opciones del parser. Sin ellas el resultado es el de siempre: enlaces solo `https://` y sin listas numeradas. */
export interface OpcionesMarkdown {
  readonly enlaces?: PoliticaEnlaces;
  /** `1.` o `1)` al empezar la línea abren una lista numerada. */
  readonly listasNumeradas?: boolean;
}

const TITULO = /^(#{1,6})\s+(.*)$/;
const ITEM = /^[-*]\s+(.*)$/;
const ITEM_NUMERADO = /^(\d{1,3})[.)]\s+(.*)$/;
/** `**negrita**` o `[texto](destino)`; todo lo demás es texto. */
const EN_LINEA = /\*\*(.+?)\*\*|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;

/** Solo `https://` con host; cualquier otro esquema (javascript:, data:, http:, relativo) se descarta. */
export function esEnlaceSeguro(destino: string): boolean {
  try {
    const url = new URL(destino);
    return url.protocol === 'https:' && url.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Política por defecto: solo `https://` con host, como enlace externo. */
export const politicaHttps: PoliticaEnlaces = (destino) => (esEnlaceSeguro(destino) ? { tipo: 'enlace', href: destino } : null);

/** Parte una línea en fragmentos en línea. Un enlace que la política no acepta se conserva como texto (sin destino). */
export function parsearEnLinea(linea: string, politica: PoliticaEnlaces = politicaHttps): InlineMd[] {
  const nodos: InlineMd[] = [];
  const agregarTexto = (texto: string) => {
    if (!texto) return;
    const ultimo = nodos.at(-1);
    if (ultimo?.tipo === 'texto') nodos[nodos.length - 1] = { tipo: 'texto', texto: ultimo.texto + texto };
    else nodos.push({ tipo: 'texto', texto });
  };
  let cursor = 0;
  for (const m of linea.matchAll(EN_LINEA)) {
    const inicio = m.index ?? 0;
    agregarTexto(linea.slice(cursor, inicio));
    if (m[1] !== undefined) {
      nodos.push({ tipo: 'negrita', texto: m[1] });
    } else if (m[2] !== undefined && m[3] !== undefined) {
      const destino = politica(m[3]);
      if (destino?.tipo === 'ruta') nodos.push({ tipo: 'ruta', texto: m[2], ruta: destino.ruta });
      else if (destino?.tipo === 'enlace') nodos.push({ tipo: 'enlace', texto: m[2], href: destino.href });
      else agregarTexto(m[2]);
    }
    cursor = inicio + m[0].length;
  }
  agregarTexto(linea.slice(cursor));
  return nodos;
}

/**
 * Convierte el subconjunto de Markdown de los textos institucionales (avisos legales, fichas de
 * infracciones) en un árbol de bloques: `#`/`##` → título nivel 2, `###`+ → nivel 3, párrafos
 * (líneas consecutivas unidas por espacio), listas `-`/`*`, `**negrita**` y enlaces solo `https://`.
 * Con `opciones`, la política de enlaces decide cada destino (rutas internas, lista blanca de externos) y
 * `listasNumeradas` reconoce `1.`. Nunca produce HTML: la plantilla pinta los nodos, de modo que no hay superficie
 * de inyección.
 */
export function parsearMarkdown(md: string | null | undefined, opciones: OpcionesMarkdown = {}): BloqueMd[] {
  const politica = opciones.enlaces ?? politicaHttps;
  const bloques: BloqueMd[] = [];
  let parrafo: string[] = [];
  let lista: InlineMd[][] | null = null;
  /** Número con que empieza la lista abierta si es numerada; `null` si es de viñetas. */
  let inicioNumerada: number | null = null;

  const cerrarParrafo = () => {
    if (parrafo.length) bloques.push({ tipo: 'parrafo', contenido: parsearEnLinea(parrafo.join(' '), politica) });
    parrafo = [];
  };
  const cerrarLista = () => {
    if (lista?.length) {
      bloques.push(
        inicioNumerada === null ? { tipo: 'lista', items: lista } : { tipo: 'lista', items: lista, ordenada: true, inicio: inicioNumerada },
      );
    }
    lista = null;
    inicioNumerada = null;
  };

  for (const cruda of (md ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const linea = cruda.trim();
    if (!linea) {
      cerrarParrafo();
      cerrarLista();
      continue;
    }
    const titulo = TITULO.exec(linea);
    if (titulo) {
      cerrarParrafo();
      cerrarLista();
      const texto = (titulo[2] ?? '').replace(/\s+#+\s*$/, '').trim();
      if (texto) bloques.push({ tipo: 'titulo', nivel: (titulo[1] ?? '').length <= 2 ? 2 : 3, contenido: parsearEnLinea(texto, politica) });
      continue;
    }
    const item = ITEM.exec(linea);
    const numerado = opciones.listasNumeradas ? ITEM_NUMERADO.exec(linea) : null;
    if (item || numerado) {
      cerrarParrafo();
      // Pasar de viñetas a números (o al revés) cierra la lista anterior.
      if (lista && (inicioNumerada === null) !== (numerado === null)) cerrarLista();
      if (!lista) {
        lista = [];
        inicioNumerada = numerado ? Number(numerado[1]) : null;
      }
      lista.push(parsearEnLinea((numerado ? numerado[2] : item?.[1]) ?? '', politica));
      continue;
    }
    cerrarLista();
    parrafo.push(linea);
  }
  cerrarParrafo();
  cerrarLista();
  return bloques;
}

/**
 * true si el elemento de lista es solo un enlace (sin texto alrededor): entonces el enlace es el objetivo táctil entero
 * del elemento y se pinta con 44 px. Un enlace en medio de una frase sigue en línea (WCAG 2.5.8 lo exceptúa).
 */
export function esSoloEnlace(nodos: readonly InlineMd[]): boolean {
  return nodos.length === 1 && (nodos[0]?.tipo === 'enlace' || nodos[0]?.tipo === 'ruta');
}

/** Texto visible de unos fragmentos en línea (sin marcas): el de un título para su ancla o para un índice. */
export function textoPlano(nodos: readonly InlineMd[]): string {
  return nodos
    .map((nodo) => nodo.texto)
    .join('')
    .trim();
}

/** Longitud máxima del segmento de un ancla derivado del texto. */
const MAX_SEGMENTO_ANCLA = 60;

/**
 * Segmento estable de un ancla: minúsculas sin tildes, solo `a-z`, `0-9` y guiones, a lo sumo 60 caracteres.
 * El mismo texto da siempre el mismo segmento; sin letras ni números, `seccion`.
 */
export function slugAncla(texto: string): string {
  const segmento = texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SEGMENTO_ANCLA)
    .replace(/-+$/, '');
  return segmento || 'seccion';
}

/**
 * Ids de los títulos de `bloques`, en su orden (`null` en lo que no es título): `<prefijo>-<texto del título>`. Un id
 * repetido recibe `-2`, `-3`… (el primero libre) para que cada uno sea único en el documento. `qx-markdown` y
 * cualquier índice que se arme del mismo texto con el mismo prefijo obtienen los mismos ids.
 */
export function anclasDeTitulos(bloques: readonly BloqueMd[], prefijo: string): (string | null)[] {
  const base = slugAncla(prefijo);
  const usados = new Set<string>();
  return bloques.map((bloque) => {
    if (bloque.tipo !== 'titulo') return null;
    const propio = `${base}-${slugAncla(textoPlano(bloque.contenido))}`;
    let id = propio;
    for (let n = 2; usados.has(id); n++) id = `${propio}-${n}`;
    usados.add(id);
    return id;
  });
}

/**
 * Markdown seguro: pinta el árbol de `parsearMarkdown` con control de flujo de plantilla.
 * Sin `innerHTML` ni `bypassSecurityTrust*`; los enlaces abren en otra pestaña con
 * `rel="noopener noreferrer"`.
 *
 * Anclas opcionales: con `prefijoAnclas`, cada `h2` y `h3` lleva el id de `anclasDeTitulos` y `tabindex="-1"` para
 * recibir el foco desde un índice. Sin él la salida no cambia: ni ids ni `tabindex`.
 *
 * Otras entradas opcionales (sin ellas la salida tampoco cambia): `politicaEnlaces` decide cada destino (una ruta
 * interna se pinta con `routerLink` y avisa con `rutaSeguida` al pulsarla), `listasNumeradas` pinta `1.` como `<ol>` y
 * `testid` fija el `data-testid` del contenedor (por defecto `markdown`).
 */
@Component({
  selector: 'qx-markdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink],
  template: `
    <ng-template #enLinea let-nodos>
      @for (nodo of $any(nodos); track $index) {
        @switch (nodo.tipo) {
          @case ('negrita') {
            <strong>{{ nodo.texto }}</strong>
          }
          @case ('enlace') {
            <a [href]="nodo.href" target="_blank" rel="noopener noreferrer">{{ nodo.texto }}</a>
          }
          @case ('ruta') {
            <a [routerLink]="nodo.ruta" (click)="rutaSeguida.emit(nodo.ruta)">{{ nodo.texto }}</a>
          }
          @default {
            <!-- En su propio contenedor: el texto no arrastra los espacios de la plantilla («**Sí**, hoy» no pinta «Sí , hoy») -->
            <ng-container>{{ nodo.texto }}</ng-container>
          }
        }
      }
    </ng-template>
    <div class="md" [attr.data-testid]="testid()">
      @for (bloque of bloques(); track $index) {
        @switch (bloque.tipo) {
          @case ('titulo') {
            @if (bloque.nivel === 2) {
              <h2 [attr.id]="anclas()?.[$index] ?? null" [attr.tabindex]="anclas() ? -1 : null">
                <ng-container *ngTemplateOutlet="enLinea; context: { $implicit: bloque.contenido }" />
              </h2>
            } @else {
              <h3 [attr.id]="anclas()?.[$index] ?? null" [attr.tabindex]="anclas() ? -1 : null">
                <ng-container *ngTemplateOutlet="enLinea; context: { $implicit: bloque.contenido }" />
              </h3>
            }
          }
          @case ('lista') {
            @if (bloque.ordenada) {
              <ol [attr.start]="bloque.inicio === 1 ? null : bloque.inicio">
                @for (item of bloque.items; track $index) {
                  <li [class.solo-enlace]="esSoloEnlace(item)"><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: item }" /></li>
                }
              </ol>
            } @else {
              <ul>
                @for (item of bloque.items; track $index) {
                  <li [class.solo-enlace]="esSoloEnlace(item)"><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: item }" /></li>
                }
              </ul>
            }
          }
          @case ('parrafo') {
            <p><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: bloque.contenido }" /></p>
          }
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .md > :first-child { margin-top: 0; }
    .md > :last-child { margin-bottom: 0; }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); margin: var(--qx-space-5) 0 var(--qx-space-2); }
    h3 { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); margin: var(--qx-space-4) 0 var(--qx-space-1); }
    p { margin: 0 0 var(--qx-space-3); }
    ul, ol { margin: 0 0 var(--qx-space-3); padding-left: var(--qx-space-5); color: var(--qx-text-body); }
    /* La base de Tailwind quita los marcadores: una lista numerada (opcional) conserva sus números. */
    ol { list-style: decimal; }
    li + li { margin-top: var(--qx-space-1); }
    /* Un elemento de lista que es solo un enlace: el enlace es el objetivo táctil (44 × 44 px). */
    li.solo-enlace > a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
    strong { color: var(--qx-text); }
    /* Un título al que se salta desde un índice no queda bajo la cabecera fija. */
    h2[id], h3[id] { scroll-margin-top: calc(var(--qx-space-8) + var(--qx-space-6)); }
  `,
})
export class MarkdownSeguroComponent {
  readonly contenido = input.required<string>();
  /** Prefijo de los ids de los títulos (p. ej. el id del documento). Sin él (o vacío) no hay anclas. */
  readonly prefijoAnclas = input<string | null>(null);
  /** Decide cada destino de enlace; sin ella, solo `https://` (`politicaHttps`). */
  readonly politicaEnlaces = input<PoliticaEnlaces | null>(null);
  /** true: `1.` al empezar una línea abre una lista numerada. */
  readonly listasNumeradas = input(false);
  /** `data-testid` del contenedor. */
  readonly testid = input('markdown');
  /** Ruta interna que la persona acaba de seguir (la navegación la hace `routerLink`). */
  readonly rutaSeguida = output<string>();

  protected readonly bloques = computed(() =>
    parsearMarkdown(this.contenido(), { enlaces: this.politicaEnlaces() ?? politicaHttps, listasNumeradas: this.listasNumeradas() }),
  );
  protected readonly esSoloEnlace = esSoloEnlace;
  protected readonly anclas = computed(() => {
    const prefijo = this.prefijoAnclas();
    return prefijo ? anclasDeTitulos(this.bloques(), prefijo) : null;
  });
}
