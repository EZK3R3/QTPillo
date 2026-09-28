import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Deja visibles el primer y el último carácter: `ABC12D` → `A••••D`. */
export function enmascararPlaca(placa: string): string {
  const limpia = placa.trim().toUpperCase();
  if (limpia.length <= 2) return '•'.repeat(limpia.length);
  return `${limpia[0]}${'•'.repeat(limpia.length - 2)}${limpia[limpia.length - 1]}`;
}

export interface PresentacionPlaca {
  readonly texto: string;
  readonly legible: boolean;
}

/**
 * Qué se pinta: `— no disponible —` si `placa_legible = false` (nunca una placa a medias),
 * `— sin lectura —` si aún no hay placa, y la placa (enmascarada salvo que el llamante sea backoffice).
 */
export function presentarPlaca(placa: string | null | undefined, legible: boolean, enmascarar: boolean): PresentacionPlaca {
  if (!legible) return { texto: '— no disponible —', legible: false };
  if (!placa || !placa.trim()) return { texto: '— sin lectura —', legible: false };
  return { texto: enmascarar ? enmascararPlaca(placa) : placa.trim().toUpperCase(), legible: true };
}

/** `PlateTag` (§9.4): mono 14 px sobre `--qx-bg-sunken` con tracking aumentado. */
@Component({
  selector: 'qx-plate-tag',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.ilegible]': '!presentacion().legible',
    '[attr.aria-label]': 'etiquetaAccesible()',
    role: 'img',
    'data-testid': 'plate-tag',
  },
  template: `{{ presentacion().texto }}`,
  styles: `
    :host {
      display: inline-flex; align-items: center; padding: 1px var(--qx-space-2);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg-sunken); color: var(--qx-text);
      font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); letter-spacing: 0.08em; white-space: nowrap;
    }
    :host(.ilegible) { color: var(--qx-text-muted); letter-spacing: 0.02em; }
  `,
})
export class PlateTagComponent {
  readonly placa = input<string | null | undefined>(null);
  readonly legible = input(true);
  /** Por defecto enmascarada; el backoffice (V/A) pasa `false`. */
  readonly enmascarar = input(true);

  protected readonly presentacion = computed(() => presentarPlaca(this.placa(), this.legible(), this.enmascarar()));
  protected readonly etiquetaAccesible = computed(() => {
    const p = this.presentacion();
    return p.legible ? `Placa ${p.texto.split('').join(' ')}` : `Placa ${p.texto.replaceAll('—', '').trim()}`;
  });
}
