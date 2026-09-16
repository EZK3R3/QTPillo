import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Fragmento en línea de un bloque. Solo texto plano, negrita o enlace `https://`. */
export type InlineMd =
  | { readonly tipo: 'texto'; readonly texto: string }
  | { readonly tipo: 'negrita'; readonly texto: string }
  | { readonly tipo: 'enlace'; readonly texto: string; readonly href: string };

/** Bloque del subconjunto de Markdown admitido. */
export type BloqueMd =
  | { readonly tipo: 'titulo'; readonly nivel: 2 | 3; readonly contenido: readonly InlineMd[] }
  | { readonly tipo: 'parrafo'; readonly contenido: readonly InlineMd[] }
  | { readonly tipo: 'lista'; readonly items: readonly (readonly InlineMd[])[] };

const TITULO = /^(#{1,6})\s+(.*)$/;
const ITEM = /^[-*]\s+(.*)$/;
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

/** Parte una línea en fragmentos en línea. Un enlace no seguro se conserva como texto (sin destino). */
export function parsearEnLinea(linea: string): InlineMd[] {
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
      if (esEnlaceSeguro(m[3])) nodos.push({ tipo: 'enlace', texto: m[2], href: m[3] });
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
 * Nunca produce HTML: la plantilla pinta los nodos, de modo que no hay superficie de inyección.
 */
export function parsearMarkdown(md: string | null | undefined): BloqueMd[] {
  const bloques: BloqueMd[] = [];
  let parrafo: string[] = [];
  let lista: InlineMd[][] | null = null;

  const cerrarParrafo = () => {
    if (parrafo.length) bloques.push({ tipo: 'parrafo', contenido: parsearEnLinea(parrafo.join(' ')) });
    parrafo = [];
  };
  const cerrarLista = () => {
    if (lista?.length) bloques.push({ tipo: 'lista', items: lista });
    lista = null;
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
      if (texto) bloques.push({ tipo: 'titulo', nivel: (titulo[1] ?? '').length <= 2 ? 2 : 3, contenido: parsearEnLinea(texto) });
      continue;
    }
    const item = ITEM.exec(linea);
    if (item) {
      cerrarParrafo();
      lista ??= [];
      lista.push(parsearEnLinea(item[1] ?? ''));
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
 * Markdown seguro: pinta el árbol de `parsearMarkdown` con control de flujo de plantilla.
 * Sin `innerHTML` ni `bypassSecurityTrust*`; los enlaces abren en otra pestaña con
 * `rel="noopener noreferrer"`.
 */
@Component({
  selector: 'qx-markdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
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
          @default {
            {{ nodo.texto }}
          }
        }
      }
    </ng-template>
    <div class="md" data-testid="markdown">
      @for (bloque of bloques(); track $index) {
        @switch (bloque.tipo) {
          @case ('titulo') {
            @if (bloque.nivel === 2) {
              <h2><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: bloque.contenido }" /></h2>
            } @else {
              <h3><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: bloque.contenido }" /></h3>
            }
          }
          @case ('lista') {
            <ul>
              @for (item of bloque.items; track $index) {
                <li><ng-container *ngTemplateOutlet="enLinea; context: { $implicit: item }" /></li>
              }
            </ul>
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
    ul { margin: 0 0 var(--qx-space-3); padding-left: var(--qx-space-5); color: var(--qx-text-body); }
    li + li { margin-top: var(--qx-space-1); }
    strong { color: var(--qx-text); }
  `,
})
export class MarkdownSeguroComponent {
  readonly contenido = input.required<string>();

  protected readonly bloques = computed(() => parsearMarkdown(this.contenido()));
}
